// "Hoje no AppBarber": números do dia por unidade, lidos da API oficial sob demanda.
// Cada chamada ao AppBarber é cobrada, por isso não há busca automática: o painel mostra
// o último resumo salvo e a gestão clica em "Atualizar" quando quiser números novos.
import { prisma } from "./db";
import { appBarber, type DaySnapshot } from "./appbarber";
import { logIntegration } from "./integrations";
import { todayStr, zonedToUtc } from "./time";

export const DAY_SUMMARY_MESSAGE = "Resumo do dia (AppBarber)";
/** Intervalo mínimo entre atualizações da mesma unidade (limite de 30 req/min e custo por requisição). */
export const DAY_SUMMARY_COOLDOWN_MS = 2 * 60 * 1000;

export async function latestDaySummaries(organizationId: string, unitIds: string[]): Promise<Map<string, DaySnapshot>> {
  const out = new Map<string, DaySnapshot>();
  if (!unitIds.length) return out;
  const since = zonedToUtc(todayStr(), 0);
  const logs = await prisma.integrationLog.findMany({
    where: { organizationId, provider: "APPBARBER", message: DAY_SUMMARY_MESSAGE, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  for (const l of logs) {
    const d = l.details as DaySnapshot | null;
    if (d?.kind === "daySnapshot" && unitIds.includes(d.unitId) && !out.has(d.unitId)) out.set(d.unitId, d);
  }
  return out;
}

/** unitIds null = todas as unidades da organização. */
export async function refreshDaySummaries(organizationId: string, unitIds: string[] | null) {
  const units = await prisma.unit.findMany({ where: { organizationId, ...(unitIds ? { id: { in: unitIds } } : {}), appbarberCode: { not: null } }, orderBy: { name: "asc" } });
  if (!units.length) throw new Error("Nenhuma unidade visível tem código do AppBarber (Unidades → Código no AppBarber).");
  const last = await latestDaySummaries(organizationId, units.map((u) => u.id));
  const parts: string[] = [];
  for (const u of units) {
    const prev = last.get(u.id);
    if (prev && Date.now() - Date.parse(prev.fetchedAt) < DAY_SUMMARY_COOLDOWN_MS) {
      parts.push(`${u.name}: atualizado há menos de 2 min`);
      continue;
    }
    const snap = await appBarber.daySnapshot(organizationId, u.id);
    const errors = [snap.cash, snap.billed, snap.openInvoices, snap.professionals, snap.products].flatMap((m) => (m.ok ? [] : [m.error]));
    const failed = errors.length;
    if (failed) console.warn(`[appbarber resumo] ${u.name}: ${failed} chamada(s) com erro`, JSON.stringify({ egressIp: snap.egressIp, diag: [snap.cash, snap.billed, snap.openInvoices, snap.professionals, snap.products].flatMap((m) => (m.ok ? [] : [m.diag ?? m.error])) }));
    await logIntegration(organizationId, "APPBARBER", failed ? "warn" : "info", DAY_SUMMARY_MESSAGE, JSON.parse(JSON.stringify(snap)));
    parts.push(`${u.name}: ${failed ? `${failed} de 5 itens com erro (${errors[0]})` : "ok"}`);
  }
  return parts.join(" · ");
}
