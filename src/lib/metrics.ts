import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { INACTIVE_AFTER_DAYS } from "./crm";
import { zonedToUtc, addDaysStr, todayStr, DEFAULT_TZ, zonedParts } from "./time";

export type Filters = {
  unitIds: string[] | null; // escopo efetivo
  from: Date;
  to: Date; // exclusivo
  professionalId?: string | null;
  campaignId?: string | null;
  organizationId?: string;
};

export function periodFromParams(sp: { de?: string; ate?: string; periodo?: string }, tz = DEFAULT_TZ, now = new Date()) {
  const today = todayStr(tz, now);
  let fromStr: string, toStr: string;
  if (sp.de && sp.ate) { fromStr = sp.de; toStr = sp.ate; }
  else if (sp.periodo === "hoje") { fromStr = toStr = today; }
  else if (sp.periodo === "7d") { fromStr = addDaysStr(today, -6); toStr = today; }
  else if (sp.periodo === "30d") { fromStr = addDaysStr(today, -29); toStr = today; }
  else if (sp.periodo === "ano") { fromStr = `${today.slice(0, 4)}-01-01`; toStr = today; }
  else { fromStr = `${today.slice(0, 7)}-01`; toStr = today; } // mês atual
  return { fromStr, toStr, from: zonedToUtc(fromStr, 0, tz), to: zonedToUtc(addDaysStr(toStr, 1), 0, tz) };
}

const unitSql = (ids: string[] | null, col = Prisma.sql`"unitId"`) => (ids ? Prisma.sql`AND ${col} = ANY(${ids}::uuid[])` : Prisma.empty);

export async function dashboardKpis(f: Filters, now = new Date()) {
  const unitWhere = f.unitIds ? { unitId: { in: f.unitIds } } : {};
  const proWhere = f.professionalId ? { professionalId: f.professionalId } : {};
  const today = todayStr(DEFAULT_TZ, now);
  const todayStart = zonedToUtc(today, 0), todayEnd = zonedToUtc(addDaysStr(today, 1), 0);
  const inactiveCut = new Date(now.getTime() - INACTIVE_AFTER_DAYS * 86400000);

  const [totalClients, activeRows, apptsToday, apptsFuture, cancels, revenue, recovered, recoveredClients, aiMsgs, aiAppts, periodAppts, noShows] = await Promise.all([
    prisma.client.count({ where: unitWhere }),
    prisma.$queryRaw<{ active: bigint; inactive: bigint }[]>`
      SELECT COUNT(*) FILTER (WHERE last > ${inactiveCut}) AS active, COUNT(*) FILTER (WHERE last <= ${inactiveCut}) AS inactive
      FROM (SELECT c.id, MAX(v."performedAt") AS last FROM "Client" c JOIN "Visit" v ON v."clientId" = c.id
            WHERE true ${unitSql(f.unitIds, Prisma.sql`c."unitId"`)} GROUP BY c.id) t`,
    prisma.appointment.count({ where: { ...unitWhere, ...proWhere, startsAt: { gte: todayStart, lt: todayEnd }, status: { not: "CANCELADO" } } }),
    prisma.appointment.count({ where: { ...unitWhere, ...proWhere, startsAt: { gte: now }, status: { in: ["AGENDADO", "CONFIRMADO"] } } }),
    prisma.appointment.count({ where: { ...unitWhere, ...proWhere, status: "CANCELADO", cancelledAt: { gte: f.from, lt: f.to } } }),
    prisma.visit.aggregate({ where: { ...unitWhere, ...proWhere, performedAt: { gte: f.from, lt: f.to } }, _sum: { amountCents: true }, _count: true }),
    prisma.visit.aggregate({ where: { ...unitWhere, ...proWhere, performedAt: { gte: f.from, lt: f.to }, recoveredCampaignId: f.campaignId ? f.campaignId : { not: null } }, _sum: { amountCents: true } }),
    prisma.campaignRecipient.count({ where: { status: "RETORNOU", ...(f.campaignId ? { campaignId: f.campaignId } : {}), client: unitWhere, createdAt: { lt: f.to } } }),
    prisma.message.count({ where: { author: "IA", direction: "OUT", status: { in: ["enviada", "entregue", "lida"] }, createdAt: { gte: f.from, lt: f.to }, ...(f.unitIds ? { conversation: { unitId: { in: f.unitIds } } } : {}) } }),
    prisma.appointment.count({ where: { ...unitWhere, ...proWhere, source: "IA", createdAt: { gte: f.from, lt: f.to } } }),
    prisma.appointment.count({ where: { ...unitWhere, ...proWhere, startsAt: { gte: f.from, lt: f.to, lte: now }, status: { in: ["CONCLUIDO", "NAO_COMPARECEU"] } } }),
    prisma.appointment.count({ where: { ...unitWhere, ...proWhere, startsAt: { gte: f.from, lt: f.to }, status: "NAO_COMPARECEU" } }),
  ]);
  const active = Number(activeRows[0]?.active ?? 0), inactive = Number(activeRows[0]?.inactive ?? 0);
  return {
    totalClients, active, inactive, neverVisited: totalClients - active - inactive,
    recoveredClients, apptsToday, apptsFuture, cancels,
    revenueCents: revenue._sum.amountCents ?? 0, visits: revenue._count,
    recoveredRevenueCents: recovered._sum.amountCents ?? 0,
    returnRate: active + inactive ? active / (active + inactive) : 0,
    aiMessages: aiMsgs, aiAppointments: aiAppts,
    attendanceRate: periodAppts ? (periodAppts - noShows) / periodAppts : null,
  };
}

export async function revenueByUnit(f: Filters) {
  const rows = await prisma.$queryRaw<{ unit: string; confirmed: bigint; estimated: bigint }[]>`
    SELECT u.name AS unit,
      COALESCE((SELECT SUM(v."amountCents") FROM "Visit" v WHERE v."unitId" = u.id AND v."performedAt" >= ${f.from} AND v."performedAt" < ${f.to}
        ${f.professionalId ? Prisma.sql`AND v."professionalId" = ${f.professionalId}::uuid` : Prisma.empty}), 0) AS confirmed,
      COALESCE((SELECT SUM(a."estimatedCents") FROM "Appointment" a WHERE a."unitId" = u.id AND a.status IN ('AGENDADO','CONFIRMADO') AND a."startsAt" >= ${f.from} AND a."startsAt" < ${f.to}
        ${f.professionalId ? Prisma.sql`AND a."professionalId" = ${f.professionalId}::uuid` : Prisma.empty}), 0) AS estimated
    FROM "Unit" u WHERE true ${unitSql(f.unitIds, Prisma.sql`u.id`)} ORDER BY u.name`;
  return rows.map((r) => ({ unit: r.unit, confirmed: Number(r.confirmed) / 100, estimated: Number(r.estimated) / 100 }));
}

export async function appointmentsPerDay(f: Filters, tz = DEFAULT_TZ) {
  const rows = await prisma.$queryRaw<{ day: string; total: bigint; ia: bigint; cancelados: bigint }[]>`
    SELECT to_char(("startsAt" AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS day, COUNT(*) AS total,
      COUNT(*) FILTER (WHERE source = 'IA') AS ia, COUNT(*) FILTER (WHERE status = 'CANCELADO') AS cancelados
    FROM "Appointment" WHERE "startsAt" >= ${f.from} AND "startsAt" < ${f.to} ${unitSql(f.unitIds)}
      ${f.professionalId ? Prisma.sql`AND "professionalId" = ${f.professionalId}::uuid` : Prisma.empty}
    GROUP BY 1 ORDER BY 1`;
  return rows.map((r) => ({ day: r.day.slice(5).split("-").reverse().join("/"), total: Number(r.total), ia: Number(r.ia), cancelados: Number(r.cancelados) }));
}

export async function byProfessional(f: Filters) {
  const rows = await prisma.$queryRaw<{ name: string; unit: string; visits: bigint; revenue: bigint; noshow: bigint; appts: bigint }[]>`
    SELECT p.name, u.name AS unit,
      (SELECT COUNT(*) FROM "Visit" v WHERE v."professionalId" = p.id AND v."performedAt" >= ${f.from} AND v."performedAt" < ${f.to}) AS visits,
      (SELECT COALESCE(SUM(v."amountCents"),0) FROM "Visit" v WHERE v."professionalId" = p.id AND v."performedAt" >= ${f.from} AND v."performedAt" < ${f.to}) AS revenue,
      (SELECT COUNT(*) FROM "Appointment" a WHERE a."professionalId" = p.id AND a.status = 'NAO_COMPARECEU' AND a."startsAt" >= ${f.from} AND a."startsAt" < ${f.to}) AS noshow,
      (SELECT COUNT(*) FROM "Appointment" a WHERE a."professionalId" = p.id AND a."startsAt" >= ${f.from} AND a."startsAt" < ${f.to}) AS appts
    FROM "Professional" p JOIN "Unit" u ON u.id = p."unitId"
    WHERE true ${unitSql(f.unitIds, Prisma.sql`p."unitId"`)} ${f.professionalId ? Prisma.sql`AND p.id = ${f.professionalId}::uuid` : Prisma.empty}
    ORDER BY revenue DESC, p.name`;
  return rows.map((r) => {
    const visits = Number(r.visits), revenue = Number(r.revenue) / 100;
    return { name: r.name, unit: r.unit, visits, revenue, avgTicket: visits ? revenue / visits : 0, noShows: Number(r.noshow), appointments: Number(r.appts) };
  });
}

export async function monthlyRevenue(unitIds: string[] | null, months = 12, tz = DEFAULT_TZ, now = new Date()) {
  const z = zonedParts(now, tz);
  const startMonth = new Date(Date.UTC(z.year, z.month - 1 - (months - 1), 1));
  const from = zonedToUtc(startMonth.toISOString().slice(0, 10), 0, tz);
  const rows = await prisma.$queryRaw<{ m: string; confirmed: bigint; recovered: bigint }[]>`
    SELECT to_char(("performedAt" AT TIME ZONE ${tz}), 'YYYY-MM') AS m, SUM("amountCents") AS confirmed,
      COALESCE(SUM("amountCents") FILTER (WHERE "recoveredCampaignId" IS NOT NULL), 0) AS recovered
    FROM "Visit" WHERE "performedAt" >= ${from} ${unitSql(unitIds)} GROUP BY 1 ORDER BY 1`;
  const map = new Map(rows.map((r) => [r.m, r]));
  const out = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(Date.UTC(startMonth.getUTCFullYear(), startMonth.getUTCMonth() + i, 1));
    const key = d.toISOString().slice(0, 7);
    const r = map.get(key);
    out.push({ month: `${key.slice(5)}/${key.slice(2, 4)}`, faturamento: Number(r?.confirmed ?? 0) / 100, recuperado: Number(r?.recovered ?? 0) / 100 });
  }
  return out;
}

export async function campaignPerformance(f: Filters) {
  const camps = await prisma.campaign.findMany({
    where: { ...(f.organizationId ? { organizationId: f.organizationId } : {}), ...(f.unitIds ? { OR: [{ unitId: { in: f.unitIds } }, { unitId: null }] } : {}), ...(f.campaignId ? { id: f.campaignId } : {}), status: { in: ["ENVIANDO", "CONCLUIDA", "APROVADA"] } },
    include: { recipients: { select: { status: true, recoveredCents: true } } },
    orderBy: { createdAt: "desc" }, take: 12,
  });
  return camps.map((c) => ({
    name: c.name,
    contatados: c.recipients.filter((r) => ["ENVIADA", "RESPONDEU", "AGENDOU", "RETORNOU"].includes(r.status)).length,
    responderam: c.recipients.filter((r) => ["RESPONDEU", "AGENDOU", "RETORNOU"].includes(r.status)).length,
    retornaram: c.recipients.filter((r) => r.status === "RETORNOU").length,
    receita: c.recipients.reduce((a, r) => a + r.recoveredCents, 0) / 100,
  }));
}

export async function financeSummary(f: Filters) {
  const unitWhere = f.unitIds ? { unitId: { in: f.unitIds } } : {};
  const proWhere = f.professionalId ? { professionalId: f.professionalId } : {};
  const [visits, estimated, aiConverted, campaignRevenue] = await Promise.all([
    prisma.visit.aggregate({ where: { ...unitWhere, ...proWhere, performedAt: { gte: f.from, lt: f.to } }, _sum: { amountCents: true }, _count: true }),
    prisma.appointment.aggregate({ where: { ...unitWhere, ...proWhere, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gte: f.from, lt: f.to } }, _sum: { estimatedCents: true }, _count: true }),
    prisma.appointment.count({ where: { ...unitWhere, ...proWhere, source: "IA", status: "CONCLUIDO", startsAt: { gte: f.from, lt: f.to } } }),
    prisma.$queryRaw<{ name: string; total: bigint }[]>`
      SELECT c.name, SUM(v."amountCents") AS total FROM "Visit" v JOIN "Campaign" c ON c.id = v."recoveredCampaignId"
      WHERE v."performedAt" >= ${f.from} AND v."performedAt" < ${f.to} ${unitSql(f.unitIds, Prisma.sql`v."unitId"`)} GROUP BY c.name ORDER BY total DESC`,
  ]);
  const confirmed = visits._sum.amountCents ?? 0;
  return {
    confirmedCents: confirmed, visits: visits._count, avgTicketCents: visits._count ? Math.round(confirmed / visits._count) : 0,
    estimatedCents: estimated._sum.estimatedCents ?? 0, estimatedCount: estimated._count, aiConverted,
    byCampaign: campaignRevenue.map((r) => ({ name: r.name, cents: Number(r.total) })),
  };
}

export async function attendanceReport(f: Filters) {
  const convWhere = f.unitIds ? { conversation: { unitId: { in: f.unitIds } } } : {};
  const [inbound, conversations, aiAppts, handoffs, firstResponses] = await Promise.all([
    prisma.message.count({ where: { direction: "IN", createdAt: { gte: f.from, lt: f.to }, ...convWhere } }),
    prisma.conversation.count({ where: { lastInboundAt: { gte: f.from, lt: f.to }, ...(f.unitIds ? { unitId: { in: f.unitIds } } : {}) } }),
    prisma.appointment.count({ where: { source: "IA", createdAt: { gte: f.from, lt: f.to }, ...(f.unitIds ? { unitId: { in: f.unitIds } } : {}) } }),
    prisma.auditLog.count({ where: { action: "conversa.transferir_humano", createdAt: { gte: f.from, lt: f.to } } }),
    // Tempo de resposta: para cada mensagem recebida, a primeira resposta enviada depois dela.
    prisma.$queryRaw<{ avg_sec: number | null }[]>`
      SELECT AVG(EXTRACT(EPOCH FROM (r."createdAt" - m."createdAt"))) AS avg_sec
      FROM "Message" m
      JOIN "Conversation" cv ON cv.id = m."conversationId"
      JOIN LATERAL (SELECT o."createdAt" FROM "Message" o WHERE o."conversationId" = m."conversationId" AND o.direction = 'OUT' AND o."createdAt" >= m."createdAt" ORDER BY o."createdAt" LIMIT 1) r ON true
      WHERE m.direction = 'IN' AND m."createdAt" >= ${f.from} AND m."createdAt" < ${f.to} ${unitSql(f.unitIds, Prisma.sql`cv."unitId"`)}`,
  ]);
  return { inbound, conversations, aiAppointments: aiAppts, handoffs, avgResponseSec: firstResponses[0]?.avg_sec != null ? Number(firstResponses[0].avg_sec) : null };
}

export async function recoveryReport(f: Filters) {
  const where = {
    createdAt: { gte: f.from, lt: f.to },
    ...(f.campaignId ? { campaignId: f.campaignId } : {}),
    ...(f.unitIds ? { client: { unitId: { in: f.unitIds } } } : {}),
  };
  const groups = await prisma.campaignRecipient.groupBy({ by: ["status"], where, _count: true, _sum: { recoveredCents: true } });
  const n = (s: string[]) => groups.filter((g) => s.includes(g.status)).reduce((a, g) => a + g._count, 0);
  return {
    identified: groups.reduce((a, g) => a + g._count, 0),
    contacted: n(["ENVIADA", "RESPONDEU", "AGENDOU", "RETORNOU"]),
    responded: n(["RESPONDEU", "AGENDOU", "RETORNOU"]),
    scheduled: n(["AGENDOU", "RETORNOU"]),
    returned: n(["RETORNOU"]),
    recoveredCents: groups.reduce((a, g) => a + (g._sum.recoveredCents ?? 0), 0),
  };
}

// ---------------------------------------------------------------------------
// Atendimento (WhatsApp + IA)
// ---------------------------------------------------------------------------
const convUnit = (ids: string[] | null) => (ids ? { OR: [{ unitId: { in: ids } }, { unitId: null }] } : {});

export async function messagingKpis(organizationId: string, f: Filters) {
  const conv = { organizationId, ...convUnit(f.unitIds) };
  const period = { gte: f.from, lt: f.to };
  const [received, sent, failed, served, aiAppts, handoffs, activeAgents, numbers] = await Promise.all([
    prisma.message.count({ where: { direction: "IN", createdAt: period, conversation: conv } }),
    prisma.message.count({ where: { direction: "OUT", status: { in: ["enviada", "entregue", "lida"] }, createdAt: period, conversation: conv } }),
    prisma.message.count({ where: { direction: "OUT", status: "falhou", createdAt: period, conversation: conv } }),
    prisma.conversation.count({ where: { ...conv, messages: { some: { direction: "IN", createdAt: period } } } }),
    prisma.appointment.count({ where: { source: "IA", createdAt: period, ...(f.unitIds ? { unitId: { in: f.unitIds } } : {}), unit: { organizationId } } }),
    prisma.auditLog.count({ where: { organizationId, action: "conversa.transferir_humano", createdAt: period } }),
    prisma.agent.count({ where: { organizationId, active: true } }),
    prisma.whatsAppNumber.groupBy({ by: ["status"], where: { organizationId, active: true }, _count: true }),
  ]);
  return {
    received, sent, failed, clientsServed: served, aiAppointments: aiAppts, handoffs,
    conversionRate: served ? aiAppts / served : null,
    activeAgents,
    connectedNumbers: numbers.find((n) => n.status === "CONECTADO")?._count ?? 0,
    totalNumbers: numbers.reduce((s, n) => s + n._count, 0),
  };
}

/** Mensagens por dia/semana/mês (recebidas, enviadas, enviadas pela IA). */
export async function messagesSeries(organizationId: string, f: Filters, grain: "day" | "week" | "month" = "day", tz = DEFAULT_TZ) {
  const unitFilter = f.unitIds ? Prisma.sql`AND (cv."unitId" = ANY(${f.unitIds}::uuid[]) OR cv."unitId" IS NULL)` : Prisma.empty;
  const g = Prisma.raw(`'${grain}'`);
  const rows = await prisma.$queryRaw<{ bucket: Date; inbound: bigint; outbound: bigint; ia: bigint }[]>`
    SELECT date_trunc(${g}, m."createdAt" AT TIME ZONE ${tz}) AS bucket,
      COUNT(*) FILTER (WHERE m.direction = 'IN') AS inbound,
      COUNT(*) FILTER (WHERE m.direction = 'OUT' AND m.status <> 'falhou') AS outbound,
      COUNT(*) FILTER (WHERE m.direction = 'OUT' AND m.author = 'IA' AND m.status <> 'falhou') AS ia
    FROM "Message" m JOIN "Conversation" cv ON cv.id = m."conversationId"
    WHERE cv."organizationId" = ${organizationId}::uuid AND m."createdAt" >= ${f.from} AND m."createdAt" < ${f.to} ${unitFilter}
    GROUP BY 1 ORDER BY 1`;
  const fmt = (d: Date) => {
    const iso = d.toISOString();
    return grain === "month" ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  };
  return rows.map((r) => ({ label: fmt(r.bucket), recebidas: Number(r.inbound), enviadas: Number(r.outbound), ia: Number(r.ia) }));
}

/** Desempenho por agente de IA. */
export async function agentReport(organizationId: string, f: Filters) {
  const agents = await prisma.agent.findMany({ where: { organizationId }, select: { id: true, name: true, active: true } });
  const [runs, msgs, appts] = await Promise.all([
    prisma.agentRun.groupBy({ by: ["agentId", "outcome"], where: { agentId: { in: agents.map((a) => a.id) }, startedAt: { gte: f.from, lt: f.to } }, _count: true, _sum: { inputTokens: true, outputTokens: true } }),
    prisma.message.groupBy({ by: ["agentId"], where: { agentId: { in: agents.map((a) => a.id) }, direction: "OUT", status: { not: "falhou" }, createdAt: { gte: f.from, lt: f.to } }, _count: true }),
    prisma.appointment.groupBy({ by: ["agentId"], where: { agentId: { in: agents.map((a) => a.id) }, createdAt: { gte: f.from, lt: f.to }, ...(f.unitIds ? { unitId: { in: f.unitIds } } : {}) }, _count: true }),
  ]);
  return agents.map((a) => {
    const r = runs.filter((x) => x.agentId === a.id);
    const n = (o: string) => r.filter((x) => x.outcome === o).reduce((s, x) => s + x._count, 0);
    return {
      name: a.name, active: a.active,
      runs: r.reduce((s, x) => s + x._count, 0), replied: n("respondeu"), handoffs: n("transferiu"), errors: n("erro"),
      messages: msgs.find((m) => m.agentId === a.id)?._count ?? 0,
      appointments: appts.find((m) => m.agentId === a.id)?._count ?? 0,
      tokens: r.reduce((s, x) => s + (x._sum.inputTokens ?? 0) + (x._sum.outputTokens ?? 0), 0),
    };
  });
}

/** Desempenho por atendente (humano). */
export async function attendantReport(organizationId: string, f: Filters) {
  const users = await prisma.user.findMany({ where: { organizationId, role: { not: "BARBEIRO" } }, select: { id: true, name: true } });
  const [msgs, assumed, appts] = await Promise.all([
    prisma.message.groupBy({ by: ["userId"], where: { author: "USUARIO", userId: { in: users.map((u) => u.id) }, createdAt: { gte: f.from, lt: f.to } }, _count: true }),
    prisma.auditLog.groupBy({ by: ["userId"], where: { organizationId, action: "conversa.assumir", createdAt: { gte: f.from, lt: f.to } }, _count: true }),
    prisma.appointment.groupBy({ by: ["createdById"], where: { createdById: { in: users.map((u) => u.id) }, createdAt: { gte: f.from, lt: f.to }, ...(f.unitIds ? { unitId: { in: f.unitIds } } : {}) }, _count: true }),
  ]);
  return users
    .map((u) => ({
      name: u.name,
      messages: msgs.find((m) => m.userId === u.id)?._count ?? 0,
      conversations: assumed.find((m) => m.userId === u.id)?._count ?? 0,
      appointments: appts.find((m) => m.createdById === u.id)?._count ?? 0,
    }))
    .filter((u) => u.messages || u.conversations || u.appointments);
}
