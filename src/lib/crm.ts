import { Prisma } from "@prisma/client";
import { prisma } from "./db";

/** Faixas da OPERAÇÃO CLIENTE DE VOLTA (dias desde a última visita concluída). */
export const SEGMENTS = [
  { key: "15", label: "15 dias", min: 15, max: 29 },
  { key: "30", label: "30 dias", min: 30, max: 44 },
  { key: "45", label: "45 dias", min: 45, max: 59 },
  { key: "60", label: "60 dias", min: 60, max: 89 },
  { key: "90", label: "90 dias", min: 90, max: 149 },
  { key: "150", label: "Mais de 150 dias", min: 150, max: null },
] as const;

/** Cliente é considerado INATIVO a partir deste número de dias sem visita. */
export const INACTIVE_AFTER_DAYS = 30;

export function segmentOf(days: number) {
  return SEGMENTS.find((s) => days >= s.min && (s.max === null || days <= s.max)) ?? null;
}

export type InactiveClient = {
  id: string;
  name: string;
  phone: string;
  unitId: string;
  unitName: string;
  vip: boolean;
  isTest: boolean;
  consentWhatsapp: boolean;
  optedOut: boolean;
  visits: number;
  totalCents: number;
  lastVisitAt: Date;
  daysInactive: number;
  lastService: string | null;
  lastProfessional: string | null;
  recoveryStatus: string | null;
  lastCampaignAt: Date | null;
  potential: number;
};

/**
 * Potencial de retorno (0–100): frequência histórica, valor gasto, recência e consentimento.
 * Clientes frequentes e de maior consumo, ausentes há pouco tempo, têm maior chance de voltar.
 */
export function returnPotential(c: { visits: number; totalCents: number; daysInactive: number; vip: boolean; consent: boolean }) {
  let s = Math.min(c.visits, 10) * 4; // até 40
  s += Math.min(c.totalCents / 100 / 20, 25); // até 25 (R$ 500+)
  s += c.daysInactive <= 60 ? 20 : c.daysInactive <= 150 ? 12 : 5;
  if (c.vip) s += 10;
  if (c.consent) s += 5;
  return Math.round(Math.min(s, 100));
}

export async function findInactiveClients(params: {
  unitIds?: string[] | null; // null = todas
  minDays?: number;
  maxDays?: number | null;
  now?: Date;
  search?: string;
  includeOptedOut?: boolean;
}): Promise<InactiveClient[]> {
  const now = params.now ?? new Date();
  const minDays = params.minDays ?? 15;
  const unitFilter = params.unitIds ? Prisma.sql`AND c."unitId" = ANY(${params.unitIds}::uuid[])` : Prisma.empty;
  const search = params.search?.trim()
    ? params.search.replace(/\D/g, "").length >= 4
      ? Prisma.sql`AND (c.name ILIKE ${"%" + params.search.trim() + "%"} OR c.phone LIKE ${"%" + params.search.replace(/\D/g, "") + "%"})`
      : Prisma.sql`AND c.name ILIKE ${"%" + params.search.trim() + "%"}`
    : Prisma.empty;
  const optOut = params.includeOptedOut ? Prisma.empty : Prisma.sql`AND c."optOutAt" IS NULL`;

  const rows = await prisma.$queryRaw<{
    id: string; name: string; phone: string; unitId: string; unitName: string; vip: boolean; isTest: boolean;
    consentWhatsapp: boolean; optOutAt: Date | null; visits: bigint; total: bigint | null; last: Date;
    lastService: string | null; lastProfessional: string | null; recoveryStatus: string | null; lastCampaignAt: Date | null;
  }[]>`
    WITH agg AS (
      SELECT v."clientId", COUNT(*) AS visits, SUM(v."amountCents") AS total, MAX(v."performedAt") AS last
      FROM "Visit" v GROUP BY v."clientId"
    )
    SELECT c.id, c.name, c.phone, c."unitId", u.name AS "unitName", c.vip, c."isTest", c."consentWhatsapp", c."optOutAt",
           a.visits, a.total, a.last,
           lv."serviceName" AS "lastService", p.name AS "lastProfessional",
           rc.status::text AS "recoveryStatus", rc."sentAt" AS "lastCampaignAt"
    FROM "Client" c
    JOIN agg a ON a."clientId" = c.id
    JOIN "Unit" u ON u.id = c."unitId"
    LEFT JOIN LATERAL (
      SELECT v."serviceName", v."professionalId" FROM "Visit" v WHERE v."clientId" = c.id ORDER BY v."performedAt" DESC LIMIT 1
    ) lv ON true
    LEFT JOIN "Professional" p ON p.id = lv."professionalId"
    LEFT JOIN LATERAL (
      SELECT r.status, r."sentAt" FROM "CampaignRecipient" r WHERE r."clientId" = c.id ORDER BY r."createdAt" DESC LIMIT 1
    ) rc ON true
    WHERE a.last <= ${new Date(now.getTime() - minDays * 86400000)}
      ${params.maxDays != null ? Prisma.sql`AND a.last > ${new Date(now.getTime() - (params.maxDays + 1) * 86400000)}` : Prisma.empty}
      AND NOT EXISTS (
        SELECT 1 FROM "Appointment" ap WHERE ap."clientId" = c.id AND ap.status IN ('AGENDADO','CONFIRMADO') AND ap."startsAt" > ${now}
      )
      ${unitFilter} ${search} ${optOut}
    ORDER BY u.name, a.last ASC
  `;
  return rows.map((r) => {
    const daysInactive = Math.floor((now.getTime() - r.last.getTime()) / 86400000);
    const visits = Number(r.visits), totalCents = Number(r.total ?? 0);
    return {
      id: r.id, name: r.name, phone: r.phone, unitId: r.unitId, unitName: r.unitName, vip: r.vip, isTest: r.isTest,
      consentWhatsapp: r.consentWhatsapp, optedOut: !!r.optOutAt, visits, totalCents, lastVisitAt: r.last, daysInactive,
      lastService: r.lastService, lastProfessional: r.lastProfessional, recoveryStatus: r.recoveryStatus, lastCampaignAt: r.lastCampaignAt,
      potential: returnPotential({ visits, totalCents, daysInactive, vip: r.vip, consent: r.consentWhatsapp }),
    };
  });
}

export async function segmentCounts(unitIds: string[] | null, now = new Date()) {
  const all = await findInactiveClients({ unitIds, minDays: 15, now });
  return SEGMENTS.map((s) => ({ ...s, count: all.filter((c) => segmentOf(c.daysInactive)?.key === s.key).length }));
}
