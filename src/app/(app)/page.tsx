import Link from "next/link";
import { Users, UserCheck, UserX, RotateCcw, CalendarCheck, CalendarClock, CalendarX, Wallet, Sparkles, Bot, MessageSquare, Percent, Inbox, Send, Smartphone, Target } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { messagingKpis, messagesSeries, dashboardKpis, periodFromParams, revenueByUnit, appointmentsPerDay, byProfessional, monthlyRevenue, campaignPerformance } from "@/lib/metrics";
import { effectiveUnitIds, visibleUnits, shortUnit } from "@/lib/scope";
import { Card, PageHeader, Stat, brl, pct, Alert } from "@/components/ui";
import { Filters } from "@/components/filters";
import { ActiveInactiveChart, RevenueByUnitChart, AppointmentsPerDayChart, CampaignChart, ProfessionalChart, MonthlyRevenueChart, MessagesChart } from "@/components/charts";
import { INACTIVE_AFTER_DAYS } from "@/lib/crm";
import { formatDateBR } from "@/lib/time";

type SP = Promise<Record<string, string | undefined>>;

export default async function Dashboard({ searchParams }: { searchParams: SP }) {
  const user = await requireUser("dashboard.view");
  const sp = await searchParams;
  const units = await visibleUnits(user);
  const unitIds = effectiveUnitIds(user, sp.unidade);
  const period = periodFromParams(sp);
  const f = { unitIds, from: period.from, to: period.to, professionalId: sp.profissional || null, campaignId: sp.campanha || null, organizationId: user.organizationId };
  const grain = sp.grafico === "semana" ? "week" : sp.grafico === "mes" ? "month" : "day";
  const [m, msgSeries, k, revUnit, perDay, pros, monthly, camps, proOptions, campOptions, setup] = await Promise.all([
    messagingKpis(user.organizationId, f), messagesSeries(user.organizationId, f, grain),
    dashboardKpis(f), revenueByUnit(f), appointmentsPerDay(f), byProfessional(f), monthlyRevenue(unitIds), campaignPerformance(f),
    prisma.professional.findMany({ where: { active: true, unitId: { in: unitIds ?? [] } }, orderBy: { name: "asc" } }),
    prisma.campaign.findMany({ where: { organizationId: user.organizationId, OR: [{ unitId: { in: unitIds ?? [] } }, { unitId: null }] }, orderBy: { createdAt: "desc" }, take: 30 }),
    user.role === "ADMIN" ? setupChecklist(user.organizationId) : Promise.resolve(null),
  ]);
  return (
    <>
      <PageHeader title="Painel" subtitle={`${formatDateBR(period.from)} a ${period.toStr.split("-").reverse().join("/")} · dados reais do sistema`}>
        <Filters
          units={units.map((u) => ({ value: u.id, label: shortUnit(u.name) }))}
          professionals={proOptions.map((p) => ({ value: p.id, label: p.name }))}
          campaigns={campOptions.map((c) => ({ value: c.id, label: c.name }))}
        />
      </PageHeader>

      {setup && setup.pending.length > 0 && (
        <div className="mb-6">
          <Alert title="Configuração pendente para operar de verdade">
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {setup.pending.map((p) => <li key={p.text}>{p.href ? <Link className="underline underline-offset-2" href={p.href}>{p.text}</Link> : p.text}</li>)}
            </ul>
          </Alert>
        </div>
      )}

      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Atendimento e IA</h2>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Recebidas" value={m.received} icon={<Inbox size={16} />} hint="mensagens no período" />
        <Stat label="Enviadas" value={m.sent} icon={<Send size={16} />} hint={m.failed ? `${m.failed} falharam` : "com sucesso"} />
        <Stat label="Clientes atendidos" value={m.clientsServed} icon={<Users size={16} />} hint="conversas com mensagem" />
        <Stat label="Agendamentos pela IA" value={m.aiAppointments} icon={<CalendarCheck size={16} />} />
        <Stat label="Conversão" value={pct(m.conversionRate)} icon={<Target size={16} />} hint="agend. IA ÷ atendidos" accent />
        <Stat label="Transferências" value={m.handoffs} icon={<MessageSquare size={16} />} hint="IA → equipe" />
        <Stat label="Agentes ativos" value={m.activeAgents} icon={<Bot size={16} />} />
        <Stat label="Números conectados" value={`${m.connectedNumbers}/${m.totalNumbers}`} icon={<Smartphone size={16} />} />
      </div>

      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Barbearia e recuperação</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Clientes" value={k.totalClients} icon={<Users size={16} />} hint="cadastrados" />
        <Stat label="Ativos" value={k.active} icon={<UserCheck size={16} />} hint={`visita há menos de ${INACTIVE_AFTER_DAYS} dias`} />
        <Stat label="Inativos" value={k.inactive} icon={<UserX size={16} />} hint={`${INACTIVE_AFTER_DAYS}+ dias sem visita`} />
        <Stat label="Recuperados" value={k.recoveredClients} icon={<RotateCcw size={16} />} hint="voltaram após campanha" />
        <Stat label="Agendamentos hoje" value={k.apptsToday} icon={<CalendarCheck size={16} />} />
        <Stat label="Agendamentos futuros" value={k.apptsFuture} icon={<CalendarClock size={16} />} />
        <Stat label="Cancelamentos" value={k.cancels} icon={<CalendarX size={16} />} hint="no período" />
        <Stat label="Faturamento" value={brl(k.revenueCents)} icon={<Wallet size={16} />} hint={`confirmado · ${k.visits} atendimentos`} accent />
        <Stat label="Faturamento recuperado" value={brl(k.recoveredRevenueCents)} icon={<Sparkles size={16} />} hint="clientes que voltaram" accent />
        <Stat label="Taxa de retorno" value={pct(k.returnRate)} icon={<Percent size={16} />} hint="ativos ÷ clientes com visita" />
        <Stat label="Comparecimento" value={pct(k.attendanceRate)} icon={<CalendarCheck size={16} />} hint="concluídos ÷ (concluídos + faltas)" />
        <Stat label="Mensagens da IA" value={k.aiMessages} icon={<MessageSquare size={16} />} hint="enviadas no período" />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card title="Mensagens" className="lg:col-span-3" action={
          <div className="flex gap-1 text-xs">
            {[["dia", "Diário"], ["semana", "Semanal"], ["mes", "Mensal"]].map(([g, l]) => (
              <Link key={g} href={`/?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v) as [string, string][]), grafico: g })}`}
                className={`rounded-full border px-2.5 py-0.5 ${(sp.grafico ?? "dia") === g ? "border-brand-500 text-brand-300" : "border-ink-700 text-ink-400"}`}>{l}</Link>
            ))}
          </div>
        }><MessagesChart data={msgSeries} /></Card>
        <Card title="Clientes ativos x inativos"><ActiveInactiveChart active={k.active} inactive={k.inactive} never={k.neverVisited} /></Card>
        <Card title="Faturamento por unidade" subtitle="Confirmado = atendimentos concluídos. Estimado = agendamentos ainda não realizados." className="lg:col-span-2">
          <RevenueByUnitChart data={revUnit.map((r) => ({ ...r, unit: shortUnit(r.unit) }))} />
        </Card>
        <Card title="Agendamentos por dia" className="lg:col-span-2"><AppointmentsPerDayChart data={perDay} /></Card>
        <Card title="Recuperação por campanha"><CampaignChart data={camps} /></Card>
        <Card title="Resultado por profissional" className="lg:col-span-2"><ProfessionalChart data={pros.slice(0, 15)} /></Card>
        <Card title="Evolução mensal do faturamento"><MonthlyRevenueChart data={monthly} /></Card>
      </div>
    </>
  );
}

async function setupChecklist(organizationId: string) {
  const [units, integrations, numbers, agents] = await Promise.all([
    prisma.unit.findMany({ where: { organizationId }, include: { _count: { select: { services: { where: { active: true } }, professionals: { where: { active: true } } } }, professionals: { where: { active: true }, include: { _count: { select: { schedules: true } } } } } }),
    prisma.integration.findMany({ where: { organizationId } }),
    prisma.whatsAppNumber.count({ where: { organizationId, status: "CONECTADO" } }),
    prisma.agent.count({ where: { organizationId, active: true } }),
  ]);
  const pending: { text: string; href?: string }[] = [];
  const pilot = units.find((u) => u.isPilot);
  for (const u of units.filter((x) => x.isPilot)) {
    if (!u._count.services) pending.push({ text: `${shortUnit(u.name)}: cadastre os serviços e preços reais`, href: "/servicos" });
    const noSched = u.professionals.filter((p) => !p._count.schedules).map((p) => p.name);
    if (noSched.length) pending.push({ text: `${shortUnit(u.name)}: defina jornada, folgas e almoço de ${noSched.join(", ")}`, href: "/profissionais" });
  }
  const wa = integrations.find((i) => i.provider === "WHATSAPP");
  if (wa?.status !== "OK") pending.push({ text: "Configurar o app da Meta (token, App Secret, token do webhook)", href: "/integracoes" });
  if (!numbers) pending.push({ text: "Conectar ao menos um número do WhatsApp oficial", href: "/whatsapp" });
  const cl = integrations.find((i) => i.provider === "CLAUDE");
  if (!cl?.secretsEnc && !process.env.ANTHROPIC_API_KEY) pending.push({ text: "Informar a chave da API do Claude para os agentes de IA", href: "/integracoes" });
  pending.push(...(integrations.find((i) => i.provider === "APPBARBER")?.status === "OK" ? [] : [{ text: "AppBarber: obter documentação oficial da API e credenciais (integração preparada, operações pendentes)", href: "/integracoes" }]));
  if (!agents) pending.push({ text: "Revisar e ativar um agente de IA", href: "/agentes" });
  if (pilot && !pilot.enabled) pending.push({ text: `Habilitar a unidade piloto (${shortUnit(pilot.name)}) para IA e automações após a configuração`, href: "/unidades" });
  return { pending };
}
