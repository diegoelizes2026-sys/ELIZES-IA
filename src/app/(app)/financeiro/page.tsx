import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { effectiveUnitIds, visibleUnits, shortUnit } from "@/lib/scope";
import { periodFromParams, financeSummary, revenueByUnit, byProfessional, monthlyRevenue } from "@/lib/metrics";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Stat, Table, Td, Alert, brl } from "@/components/ui";
import { Filters } from "@/components/filters";
import { RevenueByUnitChart, MonthlyRevenueChart } from "@/components/charts";

export default async function FinanceiroPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requireUser("finance.view");
  const units = await visibleUnits(user);
  const unitIds = effectiveUnitIds(user, sp.unidade);
  const period = periodFromParams(sp);
  const f = { unitIds, from: period.from, to: period.to, professionalId: sp.profissional || null };
  const [fin, byUnit, pros, monthly, visits, proOptions] = await Promise.all([
    financeSummary(f), revenueByUnit(f), byProfessional(f), monthlyRevenue(unitIds),
    prisma.visit.findMany({ where: { unitId: { in: unitIds ?? [] }, performedAt: { gte: f.from, lt: f.to }, ...(f.professionalId ? { professionalId: f.professionalId } : {}) }, include: { client: true, professional: true, unit: true }, orderBy: { performedAt: "desc" }, take: 200 }),
    prisma.professional.findMany({ where: { unitId: { in: unitIds ?? [] }, active: true }, orderBy: { name: "asc" } }),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title="Financeiro" subtitle="Faturamento confirmado vem apenas de atendimentos concluídos com valor recebido. Agendamentos aparecem como estimativa e nunca contam como receita.">
        <Filters units={units.map((u) => ({ value: u.id, label: shortUnit(u.name) }))} professionals={proOptions.map((p) => ({ value: p.id, label: p.name }))} />
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Faturamento confirmado" value={brl(fin.confirmedCents)} hint={`${fin.visits} atendimentos`} accent />
        <Stat label="Ticket médio" value={brl(fin.avgTicketCents)} />
        <Stat label="Recuperado (campanhas)" value={brl(fin.byCampaign.reduce((s, c) => s + c.cents, 0))} />
        <Stat label="Estimado" value={brl(fin.estimatedCents)} hint={`${fin.estimatedCount} agendamentos a realizar — não é receita`} />
        <Stat label="Concluídos vindos da IA" value={fin.aiConverted} />
      </div>
      <Alert color="blue">Para registrar receita, conclua o atendimento na Agenda informando o valor recebido e a forma de pagamento.</Alert>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Por unidade"><RevenueByUnitChart data={byUnit.map((r) => ({ ...r, unit: shortUnit(r.unit) }))} /></Card>
        <Card title="Evolução mensal"><MonthlyRevenueChart data={monthly} /></Card>
      </div>
      <Card title="Por profissional">
        <Table head={["Profissional", "Unidade", "Atendimentos", "Faturamento", "Ticket médio", "Faltas"]}>
          {pros.map((p) => <tr key={p.name + p.unit}><Td className="text-white">{p.name}</Td><Td>{shortUnit(p.unit)}</Td><Td>{p.visits}</Td><Td>{brl(p.revenue * 100)}</Td><Td>{brl(Math.round(p.avgTicket * 100))}</Td><Td>{p.noShows}</Td></tr>)}
        </Table>
      </Card>
      <Card title="Atendimentos concluídos (receita registrada)">
        <Table head={["Data", "Unidade", "Cliente", "Serviço", "Profissional", "Pagamento", "Valor", "Origem"]} empty="Nenhum atendimento concluído no período.">
          {visits.map((v) => <tr key={v.id}><Td>{formatDateTimeBR(v.performedAt)}</Td><Td>{shortUnit(v.unit.name)}</Td><Td className="text-white">{v.client.name}</Td><Td>{v.serviceName}</Td><Td>{v.professional?.name ?? "—"}</Td><Td>{v.paymentMethod ?? "—"}</Td><Td className="tabular-nums">{brl(v.amountCents)}</Td><Td>{v.recoveredCampaignId ? "Recuperado" : v.source}</Td></tr>)}
        </Table>
      </Card>
    </div>
  );
}
