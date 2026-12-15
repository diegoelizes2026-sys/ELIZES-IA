// Fluxos de automação: gatilho → ações (construtor visual em /automacoes).
import { Prisma, type Flow, type FlowTrigger } from "@prisma/client";
import { prisma } from "./db";
import { renderTemplate, sendWhatsApp, type SendKind } from "./whatsapp";
import { enqueueJob } from "./jobs";
import { audit } from "./audit";

export const TRIGGERS: Record<FlowTrigger, { label: string; help: string; config?: { key: string; label: string; type: "number" | "text" }[] }> = {
  NOVA_MENSAGEM: { label: "Nova mensagem", help: "Quando o cliente envia uma mensagem.", config: [{ key: "contem", label: "Só se a mensagem contiver (opcional)", type: "text" }] },
  NOVO_CLIENTE: { label: "Novo cliente", help: "Quando um cliente é cadastrado (painel ou IA)." },
  CLIENTE_SEM_RETORNO: { label: "Cliente sem retornar", help: "Quando o cliente completa N dias sem visita.", config: [{ key: "dias", label: "Dias sem visita", type: "number" }] },
  AGENDAMENTO_CONFIRMADO: { label: "Agendamento confirmado", help: "Quando o cliente ou a equipe confirma presença." },
  AGENDAMENTO_CANCELADO: { label: "Agendamento cancelado", help: "Quando um agendamento é cancelado." },
  CLIENTE_SEM_RESPOSTA: { label: "Cliente sem resposta", help: "Quando enviamos mensagem e o cliente não responde em N horas.", config: [{ key: "horas", label: "Horas sem resposta", type: "number" }] },
};

export type FlowAction =
  | { type: "ENVIAR_MENSAGEM"; body: string; template?: string; templateLang?: string }
  | { type: "ACIONAR_AGENTE"; agentId: string }
  | { type: "ADICIONAR_ETIQUETA"; tagId: string }
  | { type: "TRANSFERIR"; userId?: string | null; motivo?: string }
  | { type: "REGISTRAR_CLIENTE"; unitId?: string | null }
  | { type: "INICIAR_RECUPERACAO"; agentId?: string | null };

export const ACTIONS: Record<FlowAction["type"], string> = {
  ENVIAR_MENSAGEM: "Enviar mensagem",
  ACIONAR_AGENTE: "Acionar agente IA",
  ADICIONAR_ETIQUETA: "Adicionar etiqueta",
  TRANSFERIR: "Transferir atendimento",
  REGISTRAR_CLIENTE: "Registrar cliente",
  INICIAR_RECUPERACAO: "Iniciar fluxo de recuperação",
};

export type FlowEvent = {
  trigger: FlowTrigger;
  organizationId: string;
  unitId?: string | null;
  clientId?: string | null;
  conversationId?: string | null;
  phone?: string | null;
  text?: string | null;
  profileName?: string | null;
  appointmentId?: string | null;
  eventKey: string;
};

export type FlowOutcome = { agentTriggered: boolean; transferred: boolean; executed: number };

function matches(flow: Flow, ev: FlowEvent) {
  if (flow.unitId && ev.unitId && flow.unitId !== ev.unitId) return false;
  const cfg = (flow.triggerConfig ?? {}) as { contem?: string };
  if (flow.trigger === "NOVA_MENSAGEM" && cfg.contem?.trim()) {
    const words = cfg.contem.toLowerCase().split(",").map((w) => w.trim()).filter(Boolean);
    if (!words.some((w) => (ev.text ?? "").toLowerCase().includes(w))) return false;
  }
  return true;
}

const KIND_BY_TRIGGER: Record<FlowTrigger, SendKind> = {
  NOVA_MENSAGEM: "REPLY", NOVO_CLIENTE: "TRANSACTIONAL", CLIENTE_SEM_RETORNO: "MARKETING",
  AGENDAMENTO_CONFIRMADO: "TRANSACTIONAL", AGENDAMENTO_CANCELADO: "TRANSACTIONAL", CLIENTE_SEM_RESPOSTA: "TRANSACTIONAL",
};

/** Executa os fluxos ativos do gatilho. Cada fluxo roda no máximo 1 vez por eventKey. */
export async function runFlows(ev: FlowEvent, now = new Date()): Promise<FlowOutcome> {
  const flows = await prisma.flow.findMany({ where: { organizationId: ev.organizationId, trigger: ev.trigger, active: true }, orderBy: { createdAt: "asc" } });
  const out: FlowOutcome = { agentTriggered: false, transferred: false, executed: 0 };
  for (const flow of flows.filter((f) => matches(f, ev))) {
    let run;
    try {
      run = await prisma.flowRun.create({ data: { flowId: flow.id, eventKey: ev.eventKey, clientId: ev.clientId ?? null, conversationId: ev.conversationId ?? null } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue; // já executado
      throw e;
    }
    const log: { action: string; result: string }[] = [];
    let failed = 0;
    const client = ev.clientId ? await prisma.client.findUnique({ where: { id: ev.clientId } }) : null;
    let conversationId = ev.conversationId ?? null;
    for (const action of (flow.actions ?? []) as FlowAction[]) {
      try {
        switch (action.type) {
          case "ENVIAR_MENSAGEM": {
            const phone = client?.phone ?? ev.phone;
            if (!phone) throw new Error("sem telefone");
            const body = renderTemplate(action.body, { nome: (client?.name ?? ev.profileName ?? "").split(" ")[0] });
            const r = await sendWhatsApp({
              organizationId: ev.organizationId, phone, body, kind: KIND_BY_TRIGGER[ev.trigger], author: "SISTEMA", clientId: client?.id,
              conversationId, unitId: ev.unitId, dedupeKey: `flow:${flow.id}:${ev.eventKey}:${log.length}`,
              template: action.template ? { name: action.template, lang: action.templateLang || "pt_BR", params: [(client?.name ?? ev.profileName ?? "").split(" ")[0]] } : null,
            }, now);
            if (r.status !== "enviada") failed++;
            log.push({ action: action.type, result: r.status + ("reason" in r ? `: ${r.reason}` : "") });
            break;
          }
          case "ACIONAR_AGENTE":
          case "INICIAR_RECUPERACAO": {
            const agentId = action.agentId ?? (await prisma.agent.findFirst({ where: { organizationId: ev.organizationId, kind: "RECUPERACAO", active: true } }))?.id;
            if (!conversationId && (client?.phone ?? ev.phone)) {
              conversationId = (await prisma.conversation.findFirst({ where: { organizationId: ev.organizationId, phone: client?.phone ?? ev.phone! }, orderBy: { updatedAt: "desc" } }))?.id ?? null;
            }
            if (!agentId) throw new Error("nenhum agente ativo definido");
            if (conversationId) {
              await prisma.conversation.update({ where: { id: conversationId }, data: { agentId, humanControl: false } });
              if (ev.trigger === "NOVA_MENSAGEM") {
                await enqueueJob("ai.reply", { conversationId }, { uniqueKey: `ai:flow:${ev.eventKey}` });
                out.agentTriggered = true;
              }
            }
            if (action.type === "INICIAR_RECUPERACAO" && conversationId) await addTagByName(ev.organizationId, conversationId, "Recuperação", "Recuperação");
            log.push({ action: action.type, result: conversationId ? "agente atribuído à conversa" : "sem conversa: o agente assume quando o cliente responder" });
            break;
          }
          case "ADICIONAR_ETIQUETA": {
            if (!conversationId) throw new Error("sem conversa");
            await prisma.conversationTag.upsert({ where: { conversationId_tagId: { conversationId, tagId: action.tagId } }, create: { conversationId, tagId: action.tagId }, update: {} });
            log.push({ action: action.type, result: "ok" });
            break;
          }
          case "TRANSFERIR": {
            if (!conversationId) throw new Error("sem conversa");
            await prisma.conversation.update({
              where: { id: conversationId },
              data: { humanControl: true, status: action.userId ? "EM_ATENDIMENTO" : "AGUARDANDO_HUMANO", assignedUserId: action.userId ?? null, handoffReason: action.motivo || `Fluxo: ${flow.name}` },
            });
            out.transferred = true;
            log.push({ action: action.type, result: "ok" });
            break;
          }
          case "REGISTRAR_CLIENTE": {
            if (client) { log.push({ action: action.type, result: "já cadastrado" }); break; }
            const phone = ev.phone;
            const unitId = action.unitId ?? ev.unitId;
            if (!phone || !unitId) throw new Error("sem telefone ou unidade");
            const c = await prisma.client.create({ data: { organizationId: ev.organizationId, unitId, phone, name: ev.profileName?.trim() || "Cliente WhatsApp", consentSource: "whatsapp-fluxo" } });
            if (conversationId) await prisma.conversation.update({ where: { id: conversationId }, data: { clientId: c.id, unitId } });
            await audit({ type: "SISTEMA" }, "cliente.cadastrar", "Client", c.id, { via: `fluxo ${flow.name}` }, unitId);
            log.push({ action: action.type, result: "cliente criado" });
            break;
          }
        }
      } catch (e) {
        failed++;
        log.push({ action: action.type, result: `erro: ${(e as Error).message}` });
      }
    }
    out.executed++;
    await prisma.flowRun.update({ where: { id: run.id }, data: { log, status: failed === 0 ? "ok" : failed === log.length ? "erro" : "parcial" } });
  }
  return out;
}

export async function addTagByName(organizationId: string, conversationId: string, name: string, category = "Geral") {
  const tag = await prisma.tag.upsert({ where: { organizationId_name: { organizationId, name } }, create: { organizationId, name, category }, update: {} });
  await prisma.conversationTag.upsert({ where: { conversationId_tagId: { conversationId, tagId: tag.id } }, create: { conversationId, tagId: tag.id }, update: {} });
}

/** Gatilhos por tempo: cliente sem retornar / cliente sem resposta. */
export async function runScheduledFlows(now = new Date()) {
  const flows = await prisma.flow.findMany({ where: { active: true, trigger: { in: ["CLIENTE_SEM_RETORNO", "CLIENTE_SEM_RESPOSTA"] } } });
  let fired = 0;
  for (const flow of flows) {
    const cfg = (flow.triggerConfig ?? {}) as { dias?: number; horas?: number };
    if (flow.trigger === "CLIENTE_SEM_RETORNO") {
      const dias = Math.max(1, Number(cfg.dias) || 30);
      const rows = await prisma.$queryRaw<{ id: string; unitId: string; phone: string; last: Date }[]>`
        SELECT c.id, c."unitId", c.phone, MAX(v."performedAt") AS last
        FROM "Client" c JOIN "Visit" v ON v."clientId" = c.id
        WHERE c."organizationId" = ${flow.organizationId}::uuid ${flow.unitId ? Prisma.sql`AND c."unitId" = ${flow.unitId}::uuid` : Prisma.empty}
          AND NOT EXISTS (SELECT 1 FROM "Appointment" a WHERE a."clientId" = c.id AND a.status IN ('AGENDADO','CONFIRMADO') AND a."startsAt" > ${now})
        GROUP BY c.id HAVING MAX(v."performedAt") <= ${new Date(now.getTime() - dias * 86400000)} AND MAX(v."performedAt") > ${new Date(now.getTime() - (dias + 2) * 86400000)}`;
      for (const r of rows) {
        const o = await runFlows({ trigger: flow.trigger, organizationId: flow.organizationId, unitId: r.unitId, clientId: r.id, phone: r.phone, eventKey: `${r.id}:${r.last.toISOString().slice(0, 10)}` }, now);
        fired += o.executed;
      }
    } else {
      const horas = Math.max(1, Number(cfg.horas) || 24);
      const convs = await prisma.$queryRaw<{ id: string; unitId: string | null; clientId: string | null; phone: string; lastOutId: string }[]>`
        SELECT cv.id, cv."unitId", cv."clientId", cv.phone, m.id AS "lastOutId"
        FROM "Conversation" cv
        JOIN LATERAL (SELECT id, direction, "createdAt" FROM "Message" WHERE "conversationId" = cv.id AND status <> 'falhou' ORDER BY "createdAt" DESC LIMIT 1) m ON true
        WHERE cv."organizationId" = ${flow.organizationId}::uuid AND cv.status <> 'FINALIZADA' AND m.direction = 'OUT'
          ${flow.unitId ? Prisma.sql`AND cv."unitId" = ${flow.unitId}::uuid` : Prisma.empty}
          AND m."createdAt" <= ${new Date(now.getTime() - horas * 3600000)} AND m."createdAt" > ${new Date(now.getTime() - (horas + 24) * 3600000)}`;
      for (const c of convs) {
        const o = await runFlows({ trigger: flow.trigger, organizationId: flow.organizationId, unitId: c.unitId, clientId: c.clientId, conversationId: c.id, phone: c.phone, eventKey: `${c.id}:${c.lastOutId}` }, now);
        fired += o.executed;
      }
    }
  }
  return fired;
}

/** Disparo assíncrono (usado por módulos que não devem depender do motor de fluxos). */
export async function emitFlowEvent(ev: FlowEvent) {
  await enqueueJob("flow.event", ev as unknown as Prisma.InputJsonValue, { uniqueKey: `flow:${ev.trigger}:${ev.eventKey}` });
}
