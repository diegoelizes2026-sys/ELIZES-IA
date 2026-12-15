import Link from "next/link";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { effectiveUnitIds, visibleUnits, shortUnit } from "@/lib/scope";
import { periodFromParams } from "@/lib/metrics";
import { REPORTS, buildReport, type ReportKind } from "@/lib/reports";
import { PageHeader, Card, Table, Td } from "@/components/ui";
import { Filters } from "@/components/filters";

type SP = Record<string, string | undefined>;

export default async function RelatoriosPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser("reports.view");
  const kind = (sp.tipo && sp.tipo in REPORTS ? sp.tipo : "geral") as ReportKind;
  const units = await visibleUnits(user);
  const unitIds = effectiveUnitIds(user, sp.unidade);
  const period = periodFromParams(sp);
  const pros = await prisma.professional.findMany({ where: { unitId: { in: unitIds ?? [] }, active: true }, orderBy: { name: "asc" } });
  const tables = await buildReport(kind, user.organizationId, { unitIds, from: period.from, to: period.to, professionalId: sp.profissional || null, organizationId: user.organizationId });
  const qs = (extra: SP) => new URLSearchParams(Object.entries({ ...sp, ...extra }).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <div className="space-y-6">
      <PageHeader title="Relatórios" subtitle={`${period.fromStr.split("-").reverse().join("/")} a ${period.toStr.split("-").reverse().join("/")} · diário, semanal ou mensal pelo filtro de período`}>
        <Filters units={units.map((u) => ({ value: u.id, label: shortUnit(u.name) }))} professionals={pros.map((p) => ({ value: p.id, label: p.name }))} />
      </PageHeader>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(REPORTS).map(([k, l]) => (
          <Link key={k} href={`/relatorios?${qs({ tipo: k })}`} className={clsx("rounded-full border px-3 py-1 text-sm", kind === k ? "border-brand-500 bg-brand-500/15 text-brand-300" : "border-ink-700 text-ink-300")}>{l}</Link>
        ))}
      </div>
      <div className="flex gap-2">
        <a href={`/api/relatorios/export?${qs({ tipo: kind, formato: "pdf" })}`} className="rounded-xl bg-brand-500 px-3.5 py-2 text-sm font-semibold text-black">Exportar PDF</a>
        <a href={`/api/relatorios/export?${qs({ tipo: kind, formato: "xlsx" })}`} className="rounded-xl border border-ink-600 bg-ink-800 px-3.5 py-2 text-sm text-white">Exportar Excel</a>
      </div>
      {tables.map((t) => (
        <Card key={t.title} title={t.title}>
          <Table head={t.columns} empty="Sem dados no período.">
            {t.rows.slice(0, 500).map((r, i) => <tr key={i}>{r.map((c, j) => <Td key={j} className={j === 0 ? "text-white" : "tabular-nums"}>{c}</Td>)}</tr>)}
          </Table>
          {t.rows.length > 500 && <p className="mt-2 text-xs text-ink-400">Mostrando 500 de {t.rows.length} linhas. A exportação contém todas.</p>}
        </Card>
      ))}
    </div>
  );
}
