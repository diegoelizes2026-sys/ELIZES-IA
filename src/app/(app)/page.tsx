import Link from "next/link";
import { Users, UserCheck, UserX, RotateCcw, CalendarCheck, CalendarClock, CalendarX, Wallet, Sparkles, Bot, MessageSquare, Percent, Inbox, Send, Smartphone, Target, Check } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { messagingKpis, messagesSeries, dashboardKpis, periodFromParams, revenueByUnit, appointmentsPerDay, byProfessional, monthlyRevenue, campaignPerformance } from "@/lib/metrics";
import { effectiveUnitIds, visibleUnits, shortUnit } from "@/lib/scope";
import { Card, PageHeader, Stat, brl, pct } from "@/components/ui";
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

      {setup && setup.steps.some((s) => !s.done) && <SetupSteps steps={setup.steps} />}

      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Atendimento e IA</h2>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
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

type Step = { title: string; hint: string; href: string; cta: string; done: boolean };

/** Passo a passo da configuração, na ordem em que deve ser feita. Cada item reflete o estado real. */
async function setupChecklist(organizationId: string): Promise<{ steps: Step[] }> {
  const [units, integrations, numbers, agents] = await Promise.all([
    prisma.unit.findMany({ where: { organizationId }, include: { _count: { select: { services: { where: { active: true } }, professionals: { where: { active: true } } } }, professionals: { where: { active: true }, include: { _count: { select: { schedules: true } } } } } }),
    prisma.integration.findMany({ where: { organizationId } }),
    prisma.whatsAppNumber.count({ where: { organizationId, status: "CONECTADO" } }),
    prisma.agent.count({ where: { organizationId, active: true } }),
  ]);
  const pilot = units.find((u) => u.isPilot) ?? units[0];
  const pn = pilot ? shortUnit(pilot.name) : "unidade piloto";
  const st = (p: string) => integrations.find((i) => i.provider === p);
  const usesAppBarber = pilot?.agendaSource === "APPBARBER";
  const noSched = (pilot?.professionals ?? []).filter((p) => !p._count.schedules).map((p) => p.name);
  const steps: Step[] = [
    { title: "Conectar o AppBarber", hint: "Chave da API + ponte com IP fixo. O teste de conexão precisa dar OK.", href: "/integracoes", cta: "Abrir Integrações", done: st("APPBARBER")?.status === "OK" },
    { title: `Ligar a agenda do ${pn} ao AppBarber`, hint: "Em Unidades: código do estabelecimento + Agenda oficial = AppBarber.", href: "/unidades", cta: "Abrir Unidades", done: !!pilot?.appbarberCode && usesAppBarber },
    { title: `Serviços e profissionais do ${pn}`, hint: usesAppBarber ? "Clique em Sincronizar agora (Integrações → AppBarber) para importar." : "Cadastre os serviços e preços reais.", href: usesAppBarber ? "/integracoes" : "/servicos", cta: usesAppBarber ? "Sincronizar" : "Abrir Serviços", done: !!pilot?._count.services && !!pilot?._count.professionals },
    ...(usesAppBarber ? [] : [{ title: "Jornada dos profissionais", hint: noSched.length ? `Falta horário de: ${noSched.join(", ")}.` : "Horários, folgas e almoço.", href: "/profissionais", cta: "Abrir Profissionais", done: !noSched.length }]),
    { title: "Chave da IA (Claude)", hint: "Sem a chave, a IA não responde ninguém.", href: "/integracoes", cta: "Abrir Integrações", done: !!st("CLAUDE")?.secretsEnc || !!process.env.ANTHROPIC_API_KEY },
    { title: "Revisar e ativar o agente de IA", hint: "Confira o tom, as regras e ative.", href: "/agentes", cta: "Abrir Agentes", done: agents > 0 },
    { title: "Configurar o app da Meta", hint: "App ID, App Secret, ID da configuração e token do webhook.", href: "/integracoes", cta: "Abrir Integrações", done: st("WHATSAPP")?.status === "OK" },
    { title: "Conectar o WhatsApp oficial", hint: "Botão Conectar WhatsApp Oficial (pode manter o app no celular).", href: "/whatsapp/conectar", cta: "Conectar", done: numbers > 0 },
    { title: `Ligar a IA no ${pn}`, hint: "Por último, quando tudo acima estiver pronto.", href: "/unidades", cta: "Abrir Unidades", done: !!pilot?.enabled },
  ];
  return { steps };
}

function SetupSteps({ steps }: { steps: Step[] }) {
  const done = steps.filter((s) => s.done).length;
  const next = steps.findIndex((s) => !s.done);
  return (
    <Card className="mb-6" title="Primeiros passos" subtitle={`${done} de ${steps.length} concluídos · faça na ordem, um de cada vez`}>
      <div className="mb-4 h-2 overflow-hidden rounded-full bg-ink-800"><div className="h-full rounded-full bg-brand-500" style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.title} className={`grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2.5 sm:flex ${i === next ? "border-brand-500/60 bg-brand-500/10" : "border-ink-700"}`}>
            <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${s.done ? "bg-green-500/20 text-green-300" : i === next ? "bg-brand-500 text-black" : "bg-ink-800 text-ink-300"}`}>{s.done ? <Check size={14} /> : i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className={`text-sm font-medium ${s.done ? "text-ink-400 line-through" : "text-white"}`}>{s.title}</div>
              {!s.done && <div className="text-xs text-ink-400">{s.hint}</div>}
            </div>
            {!s.done && <Link href={s.href} className={`col-span-2 rounded-lg px-3 py-2 text-center text-xs font-semibold sm:col-auto sm:py-1.5 ${i === next ? "bg-brand-500 text-black hover:bg-brand-400" : "border border-ink-600 text-ink-200 hover:border-brand-500/60"}`}>{i === next ? "Fazer agora →" : s.cta}</Link>}
          </li>
        ))}
      </ol>
    </Card>
  );
}
