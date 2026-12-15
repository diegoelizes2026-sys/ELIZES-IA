import type { Automation, AutomationKind, Unit } from "@prisma/client";
import { prisma } from "./db";
import { renderTemplate, sendWhatsApp, type SendKind } from "./whatsapp";
import { formatDateBR, formatTimeBR, hhmmToMin, zonedParts, DEFAULT_TZ } from "./time";

export const AUTOMATION_KINDS: Record<AutomationKind, { label: string; kind: SendKind; defaultBody: string; defaultFrequency: string; help: string }> = {
  LEMBRETE_AGENDAMENTO: {
    label: "Lembrete de agendamento", kind: "TRANSACTIONAL", defaultFrequency: "A_CADA_HORA",
    defaultBody: "Olá, {{nome}}! Lembrete do seu horário na Barbearia Seu Elizes 💈\n📅 {{data}} ⏰ {{horario}}\n💈 {{profissional}} — 📍 {{unidade}}\nResponda CONFIRMAR para confirmar ou me diga se precisa remarcar.",
    help: "Envia X horas antes do horário (parâmetro horasAntes, padrão 24).",
  },
  CONFIRMACAO_AGENDAMENTO: {
    label: "Confirmação de agendamento", kind: "TRANSACTIONAL", defaultFrequency: "A_CADA_HORA",
    defaultBody: "Agendamento confirmado! 💈\nOlá, {{nome}}! Seu horário na Barbearia Seu Elizes está reservado.\n📅 Data: {{data}}\n⏰ Horário: {{horario}}\n💈 Profissional: {{profissional}}\n📍 Unidade: {{unidade}}\n✂️ Serviço: {{servico}}\nAguardamos você!",
    help: "Para agendamentos feitos no painel (os feitos pela IA já são confirmados na conversa).",
  },
  POS_ATENDIMENTO: {
    label: "Pós-atendimento", kind: "TRANSACTIONAL", defaultFrequency: "A_CADA_HORA",
    defaultBody: "Oi, {{nome}}! Obrigado pela visita à Seu Elizes hoje 💈 Ficou tudo certo com o seu {{servico}}?",
    help: "Algumas horas depois do atendimento concluído.",
  },
  AVALIACAO_GOOGLE: {
    label: "Solicitação de avaliação no Google", kind: "TRANSACTIONAL", defaultFrequency: "DIARIA",
    defaultBody: "{{nome}}, sua opinião ajuda muito a Seu Elizes! Se puder, deixe sua avaliação: {{link}} ⭐",
    help: "No dia seguinte ao atendimento; no máximo 1 vez por mês por cliente. Requer link de avaliação na unidade.",
  },
  ANIVERSARIO: {
    label: "Aniversário do cliente", kind: "MARKETING", defaultFrequency: "DIARIA",
    defaultBody: "Feliz aniversário, {{nome}}! 🎉 A equipe Seu Elizes deseja um ótimo dia pra você!",
    help: "Clientes com data de nascimento no dia.",
  },
  CLIENTE_AUSENTE: {
    label: "Cliente ausente (não compareceu)", kind: "MARKETING", defaultFrequency: "DIARIA",
    defaultBody: "Oi, {{nome}}! Sentimos sua falta no horário de ontem. Quer que eu veja um novo horário pra você?",
    help: "Clientes marcados como 'não compareceu' no dia anterior.",
  },
  CLIENTE_INATIVO: {
    label: "Cliente inativo", kind: "MARKETING", defaultFrequency: "DIARIA",
    defaultBody: "Fala, {{nome}}! Faz {{dias}} dias desde sua última visita na Seu Elizes 💈 Bora marcar? É só responder aqui.",
    help: "Clientes que completam exatamente N dias sem visita (parâmetro dias, padrão 30).",
  },
  CAMPANHA_RETORNO: {
    label: "Campanha de retorno", kind: "MARKETING", defaultFrequency: "DIARIA",
    defaultBody: "Oi, {{nome}}! Já faz um tempo desde sua última visita. Quer que eu veja um horário com {{profissional}}?",
    help: "Igual à de inativo, em outro marco de dias (parâmetro dias, padrão 45).",
  },
  CLIENTE_VIP: {
    label: "Clientes VIP", kind: "MARKETING", defaultFrequency: "SEMANAL",
    defaultBody: "{{nome}}, você é cliente VIP da Seu Elizes ⭐ Quer garantir seu horário desta semana?",
    help: "Clientes VIP sem visita há N dias (parâmetro dias, padrão 21).",
  },
  PROMOCAO: {
    label: "Divulgação de promoção autorizada", kind: "MARKETING", defaultFrequency: "SEMANAL",
    defaultBody: "{{nome}}, promoção na Seu Elizes: {{oferta}}. Responda para agendar!",
    help: "Só executa depois de aprovada pela gestão. Envia uma única vez por cliente.",
  },
};

type Params = { horasAntes?: number; dias?: number; templateVars?: string[]; oferta?: string; approvedById?: string; approvedAt?: string };

/** A automação deve rodar agora? */
export function isDue(a: Pick<Automation, "active" | "runAtTime" | "frequency" | "lastRunAt">, tz: string, now = new Date()) {
  if (!a.active) return false;
  if (a.frequency === "A_CADA_HORA") return !a.lastRunAt || now.getTime() - a.lastRunAt.getTime() >= 55 * 60000;
  const local = zonedParts(now, tz);
  if (local.minutes < hhmmToMin(a.runAtTime)) return false;
  if (!a.lastRunAt) return true;
  const last = zonedParts(a.lastRunAt, tz);
  if (a.frequency === "SEMANAL") return now.getTime() - a.lastRunAt.getTime() >= 6.5 * 86400000;
  return last.dateStr !== local.dateStr;
}

type Target = { clientId: string; phone: string; name: string; unit: Unit | null; dedupeKey: string; vars: Record<string, string> };

async function targets(a: Automation, now: Date): Promise<Target[]> {
  const p = (a.params ?? {}) as Params;
  // Sempre restrito à organização da automação (e à unidade, se definida).
  const unitWhere = a.unitId ? { unitId: a.unitId } : { unit: { organizationId: a.organizationId } };
  const first = (n: string) => n.split(" ")[0];
  const H = 3600000, D = 86400000;

  switch (a.kind) {
    case "LEMBRETE_AGENDAMENTO": {
      const hours = p.horasAntes ?? 24;
      const list = await prisma.appointment.findMany({
        where: { ...unitWhere, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gt: now, lte: new Date(now.getTime() + hours * H) } },
        include: { client: true, professional: true, service: true, unit: true },
      });
      return list.map((x) => ({
        clientId: x.clientId, phone: x.client.phone, name: x.client.name, unit: x.unit, dedupeKey: `reminder:${x.id}:${x.startsAt.toISOString()}`,
        vars: { nome: first(x.client.name), data: formatDateBR(x.startsAt, x.unit.timezone), horario: formatTimeBR(x.startsAt, x.unit.timezone), profissional: x.professional.name, unidade: x.unit.name, servico: x.service.name },
      }));
    }
    case "CONFIRMACAO_AGENDAMENTO": {
      const list = await prisma.appointment.findMany({
        where: { ...unitWhere, source: "PAINEL", status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gt: now }, createdAt: { gte: new Date(now.getTime() - 6 * H) } },
        include: { client: true, professional: true, service: true, unit: true },
      });
      return list.map((x) => ({
        clientId: x.clientId, phone: x.client.phone, name: x.client.name, unit: x.unit, dedupeKey: `confirm:${x.id}:${x.startsAt.toISOString()}`,
        vars: { nome: first(x.client.name), data: formatDateBR(x.startsAt, x.unit.timezone), horario: formatTimeBR(x.startsAt, x.unit.timezone), profissional: x.professional.name, unidade: x.unit.name, servico: x.service.name },
      }));
    }
    case "POS_ATENDIMENTO": {
      const list = await prisma.visit.findMany({
        where: { ...unitWhere, source: "PAINEL", performedAt: { gte: new Date(now.getTime() - 26 * H), lte: new Date(now.getTime() - 2 * H) } },
        include: { client: true, unit: true },
      });
      return list.map((v) => ({ clientId: v.clientId, phone: v.client.phone, name: v.client.name, unit: v.unit, dedupeKey: `pos:${v.id}`, vars: { nome: first(v.client.name), servico: v.serviceName, unidade: v.unit.name } }));
    }
    case "AVALIACAO_GOOGLE": {
      const list = await prisma.visit.findMany({
        where: { ...unitWhere, source: "PAINEL", performedAt: { gte: new Date(now.getTime() - 2 * D), lte: new Date(now.getTime() - 20 * H) } },
        include: { client: true, unit: true },
      });
      const ym = now.toISOString().slice(0, 7);
      return list.filter((v) => v.unit.googleReviewUrl).map((v) => ({
        clientId: v.clientId, phone: v.client.phone, name: v.client.name, unit: v.unit, dedupeKey: `review:${v.clientId}:${ym}`,
        vars: { nome: first(v.client.name), link: v.unit.googleReviewUrl!, unidade: v.unit.name },
      }));
    }
    case "ANIVERSARIO": {
      const local = zonedParts(now, DEFAULT_TZ);
      const list = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Client" WHERE "birthDate" IS NOT NULL
          AND EXTRACT(MONTH FROM "birthDate") = ${local.month} AND EXTRACT(DAY FROM "birthDate") = ${local.day}`;
      const clients = await prisma.client.findMany({ where: { id: { in: list.map((x) => x.id) }, ...unitWhere }, include: { unit: true } });
      return clients.map((c) => ({ clientId: c.id, phone: c.phone, name: c.name, unit: c.unit, dedupeKey: `bday:${c.id}:${local.year}`, vars: { nome: first(c.name) } }));
    }
    case "CLIENTE_AUSENTE": {
      const list = await prisma.appointment.findMany({
        where: { ...unitWhere, status: "NAO_COMPARECEU", startsAt: { gte: new Date(now.getTime() - 2 * D), lte: now } },
        include: { client: true, unit: true },
      });
      return list.map((x) => ({ clientId: x.clientId, phone: x.client.phone, name: x.client.name, unit: x.unit, dedupeKey: `noshow:${x.id}`, vars: { nome: first(x.client.name) } }));
    }
    case "CLIENTE_INATIVO":
    case "CAMPANHA_RETORNO":
    case "CLIENTE_VIP": {
      const days = p.dias ?? (a.kind === "CLIENTE_INATIVO" ? 30 : a.kind === "CAMPANHA_RETORNO" ? 45 : 21);
      const vipOnly = a.kind === "CLIENTE_VIP";
      const rows = await prisma.$queryRaw<{ id: string; last: Date; prof: string | null }[]>`
        SELECT c.id, MAX(v."performedAt") AS last,
          (SELECT p.name FROM "Visit" v2 LEFT JOIN "Professional" p ON p.id = v2."professionalId" WHERE v2."clientId" = c.id ORDER BY v2."performedAt" DESC LIMIT 1) AS prof
        FROM "Client" c JOIN "Visit" v ON v."clientId" = c.id
        WHERE ${vipOnly} = false OR c.vip = true
        GROUP BY c.id
        HAVING MAX(v."performedAt") <= ${new Date(now.getTime() - days * D)} AND MAX(v."performedAt") > ${new Date(now.getTime() - (days + (vipOnly ? 7 : 1)) * D)}`;
      const clients = await prisma.client.findMany({ where: { id: { in: rows.map((r) => r.id) }, ...unitWhere }, include: { unit: true } });
      const byId = new Map(rows.map((r) => [r.id, r]));
      const futureAppts = new Set((await prisma.appointment.findMany({
        where: { clientId: { in: clients.map((c) => c.id) }, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gt: now } }, select: { clientId: true },
      })).map((x) => x.clientId));
      return clients.filter((c) => !futureAppts.has(c.id)).map((c) => {
        const r = byId.get(c.id)!;
        return {
          clientId: c.id, phone: c.phone, name: c.name, unit: c.unit, dedupeKey: `${a.kind.toLowerCase()}:${a.id}:${c.id}:${r.last.toISOString().slice(0, 10)}`,
          vars: { nome: first(c.name), dias: String(Math.floor((now.getTime() - r.last.getTime()) / D)), profissional: r.prof ?? "nossa equipe", unidade: c.unit.name },
        };
      });
    }
    case "PROMOCAO": {
      if (!p.approvedById) return []; // sem aprovação da gestão, não divulga
      const clients = await prisma.client.findMany({ where: { ...unitWhere, consentWhatsapp: true, optOutAt: null }, include: { unit: true } });
      return clients.map((c) => ({ clientId: c.id, phone: c.phone, name: c.name, unit: c.unit, dedupeKey: `promo:${a.id}:${c.id}`, vars: { nome: first(c.name), oferta: p.oferta ?? "", unidade: c.unit.name } }));
    }
  }
}

export async function runAutomation(a: Automation, now = new Date()) {
  const meta = AUTOMATION_KINDS[a.kind];
  const p = (a.params ?? {}) as Params;
  const run = await prisma.automationRun.create({ data: { automationId: a.id } });
  const list = await targets(a, now);
  let sent = 0, skipped = 0, failed = 0;
  const log: string[] = [];
  for (const t of list) {
    if (t.unit && !t.unit.enabled) { skipped++; continue; } // unidade ainda não habilitada
    const body = renderTemplate(a.messageBody, t.vars);
    const r = await sendWhatsApp({
      organizationId: a.organizationId, phone: t.phone, clientId: t.clientId, unitId: t.unit?.id, body, kind: meta.kind, author: "SISTEMA",
      dedupeKey: t.dedupeKey,
      template: a.waTemplateName ? { name: a.waTemplateName, lang: a.waTemplateLang, params: (p.templateVars ?? ["nome"]).map((k) => t.vars[k] ?? "") } : null,
    }, now);
    if (r.status === "enviada") sent++;
    else if (r.status === "falhou") { failed++; log.push(`${t.name}: ${r.reason}`); }
    else { skipped++; if (r.status === "bloqueada") log.push(`${t.name}: ${r.reason}`); }
  }
  await prisma.automationRun.update({
    where: { id: run.id },
    data: { finishedAt: new Date(), eligible: list.length, sent, skipped, failed, log: log.slice(0, 200).join("\n") || null },
  });
  await prisma.automation.update({ where: { id: a.id }, data: { lastRunAt: now } });
  return { eligible: list.length, sent, skipped, failed };
}

export async function runDueAutomations(now = new Date()) {
  const autos = await prisma.automation.findMany({ where: { active: true }, include: { unit: true } });
  const out = [];
  for (const a of autos) {
    if (isDue(a, a.unit?.timezone ?? DEFAULT_TZ, now)) out.push({ id: a.id, ...(await runAutomation(a, now)) });
  }
  return out;
}
