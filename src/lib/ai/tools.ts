import { prisma } from "../db";
import {
  BookingError, cancelAppointment, createAppointment, listAvailableSlots, listAppBarberSlots, professionalsForService, rescheduleAppointment,
} from "../booking";
import { AppBarberUnavailableError } from "../appbarber";
import { handoffToHuman } from "../conversations";
import { logIntegration } from "../integrations";
import { formatDateBR, formatTimeBR, isValidDateStr, weekdayNamePt, zonedParts } from "../time";
import { audit } from "../audit";
import { sendWhatsApp, renderTemplate } from "../whatsapp";
import { AUTOMATION_KINDS } from "../automations";
import { enqueueJob } from "../jobs";
import { addTagByName } from "../flows";
import { confirmationTemplate } from "./unit-params";

export type ToolContext = { organizationId: string; agentId?: string | null; conversationId: string; phone: string; clientId: string | null; now?: Date };
export type ToolResult = { ok: boolean; data: unknown; handoff?: boolean };
export type AgentToolDefinition = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  strict: true;
};

const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: "object" as const, properties, required, additionalProperties: false,
});
const str = (description: string) => ({ type: "string", description });
const nullableStr = (description: string) => ({ type: ["string", "null"], description });

export const TOOLS: AgentToolDefinition[] = [
  { name: "listar_unidades", description: "Lista as unidades da Barbearia Seu Elizes habilitadas para atendimento automático, com id e endereço.", input_schema: obj({}), strict: true },
  { name: "listar_servicos", description: "Lista serviços ativos de uma unidade com preço e duração reais.", input_schema: obj({ unidade_id: str("id da unidade") }), strict: true },
  {
    name: "listar_profissionais", description: "Lista profissionais ativos da unidade que realizam o serviço.",
    input_schema: obj({ unidade_id: str("id da unidade"), servico_id: str("id do serviço") }), strict: true,
  },
  {
    name: "consultar_horarios",
    description: "Consulta a agenda ATUALIZADA e retorna horários realmente livres (considera folgas, almoço, duração do serviço e agendamentos existentes). Obrigatório antes de oferecer qualquer horário.",
    input_schema: obj({
      unidade_id: str("id da unidade"), servico_id: str("id do serviço"), data: str("data AAAA-MM-DD"),
      profissional_id: nullableStr("id do profissional, ou null para todos os disponíveis"),
    }), strict: true,
  },
  {
    name: "enviar_foto_profissional",
    description: "Envia ao cliente, pelo WhatsApp, a foto do profissional cadastrada no AppBarber. Use quando o cliente pedir para ver o barbeiro (ou todos). A foto já chega ao cliente; depois só comente em texto curto.",
    input_schema: obj({ unidade_id: str("id da unidade"), profissional: str("nome (ou parte do nome) do profissional, ou \"todos\"") }), strict: true,
  },
  { name: "meu_cadastro", description: "Dados do cliente desta conversa (nome, últimas visitas). Só do próprio cliente.", input_schema: obj({}), strict: true },
  { name: "salvar_nome", description: "Cadastra ou corrige o nome do cliente desta conversa.", input_schema: obj({ nome: str("nome completo informado pelo cliente"), unidade_id: nullableStr("unidade de preferência, se souber") }), strict: true },
  {
    name: "criar_agendamento",
    description: "Registra o agendamento no sistema. Use SOMENTE depois de recapitular os dados e o cliente confirmar. O inicio deve ser um startsAt retornado por consultar_horarios.",
    input_schema: obj({
      unidade_id: str("id da unidade"), servico_id: str("id do serviço"), profissional_id: str("id do profissional"),
      inicio: str("startsAt exato (ISO) retornado por consultar_horarios"), cliente_confirmou: { type: "boolean", description: "true somente se o cliente confirmou explicitamente" },
    }), strict: true,
  },
  { name: "meus_agendamentos", description: "Lista os agendamentos futuros ativos do cliente desta conversa.", input_schema: obj({}), strict: true },
  {
    name: "cancelar_agendamento", description: "Cancela um agendamento do próprio cliente, após confirmação explícita.",
    input_schema: obj({ agendamento_id: str("id do agendamento"), motivo: str("motivo informado"), cliente_confirmou: { type: "boolean" } }), strict: true,
  },
  {
    name: "remarcar_agendamento", description: "Remarca um agendamento do próprio cliente para um horário livre (consultado antes), após confirmação.",
    input_schema: obj({
      agendamento_id: str("id do agendamento"), novo_inicio: str("startsAt ISO retornado por consultar_horarios"),
      profissional_id: nullableStr("novo profissional (só com autorização do cliente) ou null para manter"), cliente_confirmou: { type: "boolean" },
    }), strict: true,
  },
  {
    name: "registrar_consentimento", description: "Registra se o cliente aceita receber novidades e promoções pelo WhatsApp.",
    input_schema: obj({ aceita: { type: "boolean" } }), strict: true,
  },
  {
    name: "registrar_interesse_retorno", description: "Registra que o cliente (recuperação) demonstrou interesse em voltar, para a equipe acompanhar.",
    input_schema: obj({ observacao: str("o que o cliente disse") }), strict: true,
  },
  { name: "transferir_para_atendente", description: "Transfere a conversa para um funcionário humano.", input_schema: obj({ motivo: str("motivo da transferência") }), strict: true },
];

/** Grupos de ferramentas exibidos no construtor de agentes. */
export const TOOL_GROUPS: { label: string; tools: { name: string; label: string }[] }[] = [
  { label: "Agenda (AppBarber / agenda própria)", tools: [
    { name: "listar_unidades", label: "Listar unidades" }, { name: "listar_servicos", label: "Serviços e preços" },
    { name: "listar_profissionais", label: "Profissionais" }, { name: "enviar_foto_profissional", label: "Enviar foto do profissional" }, { name: "consultar_horarios", label: "Consultar horários livres" },
    { name: "criar_agendamento", label: "Criar agendamento" }, { name: "meus_agendamentos", label: "Consultar agendamentos do cliente" },
    { name: "cancelar_agendamento", label: "Cancelar agendamento" }, { name: "remarcar_agendamento", label: "Remarcar agendamento" },
  ] },
  { label: "Cliente", tools: [
    { name: "meu_cadastro", label: "Cadastro e histórico do cliente" }, { name: "salvar_nome", label: "Cadastrar/corrigir nome" },
    { name: "registrar_consentimento", label: "Registrar consentimento" }, { name: "registrar_interesse_retorno", label: "Registrar interesse em retornar" },
  ] },
];
export const ALL_TOOL_NAMES = TOOL_GROUPS.flatMap((g) => g.tools.map((t) => t.name));

export function toolsFor(enabled: string[]) {
  const set = new Set([...enabled, "transferir_para_atendente"]);
  // Quem já pode listar profissionais também pode mostrar a foto deles (agentes criados antes desta ferramenta).
  if (set.has("listar_profissionais")) set.add("enviar_foto_profissional");
  return TOOLS.filter((t) => set.has(t.name));
}

const UUID = /^[0-9a-f-]{36}$/i;
const fail = (msg: string, handoff = false): ToolResult => ({ ok: false, data: { erro: msg }, handoff });

async function enabledUnit(ctx: ToolContext, unitId: string) {
  if (!UUID.test(unitId)) return null;
  return prisma.unit.findFirst({ where: { id: unitId, enabled: true, organizationId: ctx.organizationId } });
}

export async function executeTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolResult> {
  const input = (rawInput ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  const now = ctx.now ?? new Date();
  try {
    switch (name) {
      case "listar_unidades": {
        const units = await prisma.unit.findMany({ where: { enabled: true, organizationId: ctx.organizationId }, orderBy: { name: "asc" } });
        return { ok: true, data: units.map((u) => ({ id: u.id, nome: u.name, endereco: u.address })) };
      }
      case "listar_servicos": {
        const unit = await enabledUnit(ctx, s("unidade_id"));
        if (!unit) return fail("Unidade inválida ou não habilitada para atendimento automático.");
        const list = await prisma.service.findMany({ where: { unitId: unit.id, active: true }, orderBy: { name: "asc" } });
        return { ok: true, data: list.map((x) => ({ id: x.id, nome: x.name, duracao_min: x.durationMin, preco: `R$ ${(x.priceCents / 100).toFixed(2).replace(".", ",")}` })) };
      }
      case "listar_profissionais": {
        const unit = await enabledUnit(ctx, s("unidade_id"));
        if (!unit || !UUID.test(s("servico_id"))) return fail("Unidade ou serviço inválido.");
        const pros = await professionalsForService(unit.id, s("servico_id"));
        return { ok: true, data: pros.map((p) => ({ id: p.id, nome: p.name })) };
      }
      case "enviar_foto_profissional": {
        const unit = await enabledUnit(ctx, s("unidade_id"));
        if (!unit) return fail("Unidade inválida ou não habilitada para atendimento automático.");
        const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
        const q = norm(s("profissional"));
        const all = await prisma.professional.findMany({ where: { unitId: unit.id, active: true }, orderBy: { name: "asc" }, select: { name: true, photoUrl: true } });
        const picked = !q || q === "todos" || q === "todas" ? all : all.filter((p) => norm(p.name).includes(q) || q.includes(norm(p.name).split(" ")[0]));
        if (!picked.length) return fail(`Nenhum profissional ativo com esse nome nesta unidade. Profissionais: ${all.map((p) => p.name).join(", ")}.`);
        const withPhoto = picked.filter((p) => p.photoUrl).slice(0, 6);
        const semFoto = picked.filter((p) => !p.photoUrl).map((p) => p.name);
        const enviados: string[] = [];
        for (const p of withPhoto) {
          const r = await sendWhatsApp({ organizationId: ctx.organizationId, conversationId: ctx.conversationId, phone: ctx.phone, body: `💈 ${p.name}`, imageUrl: p.photoUrl, kind: "REPLY", author: "IA", agentId: ctx.agentId ?? null }, now);
          if (r.status === "enviada") enviados.push(p.name);
        }
        return {
          ok: enviados.length > 0,
          data: { fotos_enviadas: enviados, sem_foto_no_appbarber: semFoto, falharam: withPhoto.map((p) => p.name).filter((n) => !enviados.includes(n)),
            instrucao: enviados.length ? "As fotos já foram entregues. Responda curto, sem descrever a aparência da pessoa." : "Não foi possível enviar foto; diga isso com gentileza, sem inventar." },
        };
      }
      case "consultar_horarios": {
        const unit = await enabledUnit(ctx, s("unidade_id"));
        if (!unit || !UUID.test(s("servico_id"))) return fail("Unidade ou serviço inválido.");
        if (!isValidDateStr(s("data"))) return fail("Data inválida. Use AAAA-MM-DD.");
        const pid = input.profissional_id;
        const slotParams = { unitId: unit.id, serviceId: s("servico_id"), dateStr: s("data"), professionalId: typeof pid === "string" && pid ? pid : null, now };
        // Unidade com agenda no AppBarber: horários reais consultados na API do AppBarber.
        const res = unit.agendaSource === "APPBARBER" ? await listAppBarberSlots(slotParams) : await listAvailableSlots(slotParams);
        return {
          ok: true,
          data: {
            data: s("data"), dia_da_semana: weekdayNamePt(s("data")),
            profissionais: res.map((r) => ({
              profissional_id: r.professionalId, nome: r.professionalName,
              situacao: r.status === "FOLGA" ? "de folga / não trabalha neste dia" : r.status === "SEM_HORARIOS" ? "sem horários livres" : "disponível",
              horarios: r.slots.map((x) => ({ hora: x.time, startsAt: x.startsAt })),
            })),
          },
        };
      }
      case "meu_cadastro": {
        if (!ctx.clientId) return { ok: true, data: { cadastrado: false } };
        const c = await prisma.client.findUnique({
          where: { id: ctx.clientId },
          include: { unit: true, visits: { orderBy: { performedAt: "desc" }, take: 3, include: { professional: true } } },
        });
        if (!c) return { ok: true, data: { cadastrado: false } };
        return {
          ok: true,
          data: {
            cadastrado: true, nome: c.name, unidade_preferida: c.unit.name, unidade_preferida_id: c.unitId,
            ultimas_visitas: c.visits.map((v) => ({ data: formatDateBR(v.performedAt), servico: v.serviceName, profissional: v.professional?.name ?? null })),
          },
        };
      }
      case "salvar_nome": {
        const nome = s("nome").trim().slice(0, 120);
        if (nome.length < 2) return fail("Nome inválido.");
        if (ctx.clientId) {
          await prisma.client.update({ where: { id: ctx.clientId }, data: { name: nome } });
          await audit({ type: "IA" }, "cliente.atualizar_nome", "Client", ctx.clientId, { nome });
          return { ok: true, data: { salvo: true } };
        }
        const unitId = s("unidade_id") && (await enabledUnit(ctx, s("unidade_id")))?.id;
        const conv = await prisma.conversation.findUnique({ where: { id: ctx.conversationId } });
        const fallbackUnit = unitId ? null : (conv?.unitId ? { id: conv.unitId } : await prisma.unit.findFirst({ where: { enabled: true, organizationId: ctx.organizationId }, orderBy: { isPilot: "desc" } }));
        const targetUnit = unitId || fallbackUnit?.id;
        if (!targetUnit) return fail("Nenhuma unidade habilitada.", true);
        const c = await prisma.client.create({ data: { organizationId: ctx.organizationId, name: nome, phone: ctx.phone, unitId: targetUnit, consentSource: "whatsapp" } });
        await enqueueJob("flow.event", { trigger: "NOVO_CLIENTE", organizationId: ctx.organizationId, unitId: targetUnit, clientId: c.id, conversationId: ctx.conversationId, phone: ctx.phone, eventKey: c.id }, { uniqueKey: `flow:novo:${c.id}` });
        await prisma.conversation.update({ where: { id: ctx.conversationId }, data: { clientId: c.id, unitId: targetUnit } });
        await audit({ type: "IA" }, "cliente.cadastrar", "Client", c.id, { nome, origem: "WhatsApp" }, targetUnit);
        return { ok: true, data: { salvo: true, cadastrado_agora: true } };
      }
      case "criar_agendamento": {
        if (input.cliente_confirmou !== true) return fail("Recapitule os dados e obtenha a confirmação explícita do cliente antes de agendar.");
        if (!ctx.clientId) return fail("Cliente sem cadastro. Pergunte o nome e use salvar_nome antes.");
        const unit = await enabledUnit(ctx, s("unidade_id"));
        if (!unit) return fail("Unidade inválida ou não habilitada.");
        const startsAt = new Date(s("inicio"));
        if (isNaN(startsAt.getTime())) return fail("Horário inválido. Use o startsAt retornado por consultar_horarios.");
        if (!UUID.test(s("servico_id")) || !UUID.test(s("profissional_id"))) return fail("Serviço ou profissional inválido.");
        const appt = await createAppointment({
          unitId: unit.id, clientId: ctx.clientId, professionalId: s("profissional_id"), serviceId: s("servico_id"),
          startsAt, source: "IA", actor: { type: "IA" }, now, agentId: ctx.agentId ?? null,
        });
        // Mensagem oficial de confirmação — enviada somente após o sucesso no sistema.
        const body = renderTemplate(confirmationTemplate(unit.settings) ?? AUTOMATION_KINDS.CONFIRMACAO_AGENDAMENTO.defaultBody, {
          nome: appt.client.name.split(" ")[0], data: `${formatDateBR(appt.startsAt, unit.timezone)} (${weekdayNamePt(zonedParts(appt.startsAt, unit.timezone).dateStr)})`,
          horario: formatTimeBR(appt.startsAt, unit.timezone), profissional: appt.professional.name, unidade: unit.name, servico: appt.service.name,
        });
        const sent = await sendWhatsApp({ organizationId: ctx.organizationId, conversationId: ctx.conversationId, phone: ctx.phone, body, kind: "REPLY", author: "IA", agentId: ctx.agentId, dedupeKey: `confirm:${appt.id}:${appt.startsAt.toISOString()}`, clientId: ctx.clientId });
        await prisma.conversation.update({ where: { id: ctx.conversationId }, data: { unitId: unit.id } });
        return {
          ok: true,
          data: {
            sucesso: true, agendamento_id: appt.id,
            confirmacao_enviada: sent.status === "enviada",
            instrucao: sent.status === "enviada"
              ? "A confirmação com todos os dados já foi enviada ao cliente. Não repita os dados."
              : "Agendamento gravado, mas a mensagem de confirmação não pôde ser enviada; informe os dados ao cliente.",
          },
        };
      }
      case "meus_agendamentos": {
        if (!ctx.clientId) return { ok: true, data: { agendamentos: [] } };
        const list = await prisma.appointment.findMany({
          where: { clientId: ctx.clientId, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gt: now } },
          include: { professional: true, service: true, unit: true }, orderBy: { startsAt: "asc" },
        });
        return {
          ok: true,
          data: {
            agendamentos: list.map((a) => ({
              id: a.id, data: formatDateBR(a.startsAt, a.unit.timezone), hora: formatTimeBR(a.startsAt, a.unit.timezone),
              servico: a.service.name, servico_id: a.serviceId, profissional: a.professional.name, profissional_id: a.professionalId,
              unidade: a.unit.name, unidade_id: a.unitId, status: a.status,
            })),
          },
        };
      }
      case "cancelar_agendamento": {
        if (input.cliente_confirmou !== true) return fail("Confirme com o cliente antes de cancelar.");
        const appt = await ownAppointment(ctx, s("agendamento_id"));
        if (!appt) return fail("Agendamento não encontrado para este cliente.");
        await cancelAppointment(appt.id, `Cliente pelo WhatsApp: ${s("motivo")}`.slice(0, 300), { type: "IA" });
        return { ok: true, data: { cancelado: true } };
      }
      case "remarcar_agendamento": {
        if (input.cliente_confirmou !== true) return fail("Confirme com o cliente antes de remarcar.");
        const appt = await ownAppointment(ctx, s("agendamento_id"));
        if (!appt) return fail("Agendamento não encontrado para este cliente.");
        const startsAt = new Date(s("novo_inicio"));
        if (isNaN(startsAt.getTime())) return fail("Horário inválido.");
        const pid = typeof input.profissional_id === "string" && input.profissional_id ? input.profissional_id : undefined;
        const upd = await rescheduleAppointment(appt.id, startsAt, { type: "IA" }, pid, now);
        return {
          ok: true,
          data: { remarcado: true, data: formatDateBR(upd.startsAt, upd.unit.timezone), hora: formatTimeBR(upd.startsAt, upd.unit.timezone), profissional: upd.professional.name, unidade: upd.unit.name, servico: upd.service.name },
        };
      }
      case "registrar_consentimento": {
        if (!ctx.clientId) return fail("Cliente sem cadastro.");
        const aceita = input.aceita === true;
        await prisma.client.update({
          where: { id: ctx.clientId },
          data: aceita ? { consentWhatsapp: true, consentAt: now, consentSource: "whatsapp-ia", optOutAt: null } : { consentWhatsapp: false },
        });
        await audit({ type: "IA" }, aceita ? "cliente.consentimento_aceito" : "cliente.consentimento_recusado", "Client", ctx.clientId);
        return { ok: true, data: { registrado: true } };
      }
      case "registrar_interesse_retorno": {
        if (ctx.clientId) {
          await prisma.campaignRecipient.updateMany({ where: { clientId: ctx.clientId, status: "ENVIADA" }, data: { status: "RESPONDEU", respondedAt: now } });
          await audit({ type: "IA" }, "recuperacao.interesse", "Client", ctx.clientId, { observacao: s("observacao").slice(0, 300) });
        }
        await addTagByName(ctx.organizationId, ctx.conversationId, "Quer retornar", "Recuperação");
        return { ok: true, data: { registrado: true, proximo_passo: "Ofereça horários com consultar_horarios para concluir o agendamento." } };
      }
      case "transferir_para_atendente": {
        await handoffToHuman(ctx.conversationId, s("motivo") || "Solicitado pela IA");
        return { ok: true, data: { transferido: true, instrucao: "Avise o cliente que um atendente vai continuar a conversa." }, handoff: true };
      }
      default:
        return fail(`Ferramenta desconhecida: ${name}`);
    }
  } catch (e) {
    if (e instanceof BookingError) {
      if (e.code.startsWith("APPBARBER")) { await handoffToHuman(ctx.conversationId, e.message); return fail(e.message, true); }
      return fail(e.message);
    }
    if (e instanceof AppBarberUnavailableError) {
      await handoffToHuman(ctx.conversationId, e.message);
      return fail(e.message, true);
    }
    await logIntegration(ctx.organizationId, "OPENAI", "error", `Erro na ferramenta ${name}`, { error: (e as Error).message });
    return fail(`Erro interno ao executar ${name}. Transfira para um atendente.`);
  }
}

async function ownAppointment(ctx: ToolContext, id: string) {
  if (!ctx.clientId || !UUID.test(id)) return null;
  return prisma.appointment.findFirst({ where: { id, clientId: ctx.clientId, status: { in: ["AGENDADO", "CONFIRMADO"] } } });
}
