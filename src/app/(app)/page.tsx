import Link from "next/link";
import { Store, TrendingUp, Scissors, Receipt, ClipboardList, Package, Users, UserCheck, UserX, RotateCcw, CalendarCheck, CalendarClock, CalendarX, Wallet, Sparkles, Bot, MessageSquare, Percent, Inbox, Send, Smartphone, Target, Check } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { messagingKpis, messagesSeries, dashboardKpis, periodFromParams, revenueByUnit, appointmentsPerDay, byProfessional, monthlyRevenue, campaignPerformance } from "@/lib/metrics";
import { effectiveUnitIds, visibleUnits, shortUnit } from "@/lib/scope";
import { Card, PageHeader, Stat, brl, pct } from "@/components/ui";
import { Filters } from "@/components/filters";
import { TodayProfessionalsChart, TodayProfessionalValueChart, TodayMoneyChart, ActiveInactiveChart, RevenueByUnitChart, AppointmentsPerDayChart, CampaignChart, ProfessionalChart, MonthlyRevenueChart, MessagesChart } from "@/components/charts";
import { INACTIVE_AFTER_DAYS } from "@/lib/crm";
import { formatDateBR, todayStr } from "@/lib/time";
import { latestDaySummaries } from "@/lib/day-summary";
import type { DaySnapshot } from "@/lib/appbarber";
import { ActionForm } from "@/components/action-form";
import { refreshDaySummaryAction } from "./painel-actions";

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
  const abUnits = units.filter((u) => u.appbarberCode && (!unitIds || unitIds.includes(u.id)));
  const daySummaries = await latestDaySummaries(user.organizationId, abUnits.map((u) => u.id));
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

      {abUnits.length > 0 && <TodayByUnit units={abUnits.map((u) => ({ id: u.id, name: shortUnit(u.name) }))} summaries={daySummaries} unidade={sp.unidade ?? ""} />}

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
    { title: "Chave da IA (OpenAI)", hint: "Sem a chave, a IA não responde ninguém.", href: "/integracoes", cta: "Abrir Integrações", done: !!st("OPENAI")?.secretsEnc || !!process.env.OPENAI_API_KEY },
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

const hhmm = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

type M<T> = { ok: true; value: T } | { ok: false; error: string } | undefined;
const blocked = (e: string) => /\b403\b/.test(e) && !/Ponte \(VPS\)/.test(e);
const bridgeBlocked = (e: string) => /Ponte \(VPS\)/.test(e);

const TONES = {
  green: { stripe: "bg-emerald-500", icon: "bg-emerald-500 text-[#ffffff] shadow-emerald-500/30", bg: "from-emerald-50", value: "text-emerald-700", pill: "bg-emerald-100 text-emerald-800" },
  orange: { stripe: "bg-orange-500", icon: "bg-orange-500 text-[#ffffff] shadow-orange-500/30", bg: "from-orange-50", value: "text-orange-600", pill: "bg-orange-100 text-orange-800" },
  blue: { stripe: "bg-blue-500", icon: "bg-blue-500 text-[#ffffff] shadow-blue-500/30", bg: "from-blue-50", value: "text-blue-700", pill: "bg-blue-100 text-blue-800" },
  violet: { stripe: "bg-violet-500", icon: "bg-violet-500 text-[#ffffff] shadow-violet-500/30", bg: "from-violet-50", value: "text-violet-700", pill: "bg-violet-100 text-violet-800" },
  pink: { stripe: "bg-pink-500", icon: "bg-pink-500 text-[#ffffff] shadow-pink-500/30", bg: "from-pink-50", value: "text-pink-600", pill: "bg-pink-100 text-pink-800" },
  amber: { stripe: "bg-amber-500", icon: "bg-amber-500 text-[#ffffff] shadow-amber-500/30", bg: "from-amber-50", value: "text-amber-700", pill: "bg-amber-100 text-amber-800" },
  cyan: { stripe: "bg-cyan-500", icon: "bg-cyan-500 text-[#ffffff] shadow-cyan-500/30", bg: "from-cyan-50", value: "text-cyan-700", pill: "bg-cyan-100 text-cyan-800" },
  slate: { stripe: "bg-slate-500", icon: "bg-slate-600 text-[#ffffff] shadow-slate-500/30", bg: "from-slate-50", value: "text-slate-800", pill: "bg-slate-100 text-slate-700" },
} as const;

/** Indicador colorido com ícone e explicação curta. Valor indisponível nunca vira zero. */
function Tile<T>({ title, explain, m, value, sub, tone, icon }: { title: string; explain: string; m: M<T>; value: (v: T) => React.ReactNode; sub?: (v: T) => React.ReactNode; tone: keyof typeof TONES; icon: React.ReactNode }) {
  const t = TONES[tone];
  return (
    <div className={`relative overflow-hidden rounded-2xl border border-slate-200 bg-gradient-to-br ${t.bg} to-[#ffffff] p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md`}>
      <div className={`absolute inset-x-0 top-0 h-1 ${t.stripe}`} />
      <div className="flex items-center gap-2.5">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl shadow-md ${t.icon}`}>{icon}</span>
        <span className="text-[13px] font-semibold leading-tight text-slate-700">{title}</span>
      </div>
      <div className="mt-3 min-h-[3.25rem]">
        {!m ? <span className="text-3xl font-bold text-slate-300">—</span>
          : m.ok ? <>
              <div className={`text-[28px] font-bold leading-none tracking-tight tabular-nums ${t.value}`}>{value(m.value)}</div>
              {sub && <span className={`mt-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${t.pill}`}>{sub(m.value)}</span>}
            </>
          : bridgeBlocked(m.error) ? <span className="inline-block rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800" title={m.error}>Bloqueado na ponte (VPS)</span>
          : blocked(m.error) ? <span className="inline-block rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800" title={m.error}>Aguardando liberação</span>
          : <div className="text-[11px] leading-snug text-red-600" title={m.error}>{m.error.length > 90 ? `${m.error.slice(0, 90)}…` : m.error}</div>}
      </div>
      <p className="mt-2 border-t border-slate-200/70 pt-2 text-[11px] leading-snug text-slate-500">{explain}</p>
    </div>
  );
}

/** Números do dia por unidade, direto da API do AppBarber (sob demanda: cada chamada é cobrada). */
function TodayByUnit({ units, summaries, unidade }: { units: { id: string; name: string }[]; summaries: Map<string, DaySnapshot>; unidade: string }) {
  const last = [...summaries.values()].map((s) => s.fetchedAt).sort().pop();
  const anyBlocked = [...summaries.values()].some((s) => [s.cash, s.billed, s.openInvoices, s.products].some((m) => !m.ok && blocked(m.error)));
  const bridgePaths = [...new Set([...summaries.values()].flatMap((s) => [s.cash, s.billed, s.openInvoices, s.professionals, s.products]).flatMap((m) => (!m.ok && bridgeBlocked(m.error) && "diag" in m && m.diag ? [m.diag.path] : []))) ];
  const allOk = [...summaries.values()].every((s) => [s.cash, s.billed, s.openInvoices, s.professionals, s.products].every((m) => m.ok));
  const reais = (c: number | null | undefined) => (c === null || c === undefined ? null : c / 100);
  const moneyData = units.map((u) => {
    const s = summaries.get(u.id);
    return {
      unit: u.name,
      caixa: s?.cash.ok && s.cash.value.registers ? reais(s.cash.value.balanceCents) : null,
      faturado: s?.billed.ok ? reais(s.billed.value.grossCents) : null,
      servicos: s?.professionals.ok ? reais(s.professionals.value.doneValueCents) : null,
      abertas: s?.openInvoices.ok ? reais(s.openInvoices.value.totalCents) : null,
    };
  });
  return (
    <Card className="mb-6"
      title={<span className="flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 text-[#ffffff] shadow-md shadow-orange-500/30"><Store size={18} /></span>
        <span><span className="block text-base font-bold text-slate-900">Hoje no AppBarber</span><span className="block text-xs font-medium text-slate-500">{todayStr().split("-").reverse().join("/")} · números reais do dia</span></span>
      </span>}
      subtitle={<span className="mt-2 flex flex-wrap items-center gap-2">
        {last
          ? <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">Atualizado às {hhmm(last)}</span>
          : <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">Ainda não atualizado hoje</span>}
        {last && (allOk
          ? <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">● Tudo certo</span>
          : <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">● Com pendências</span>)}
        <span className="text-[11px] text-slate-400">Atualização manual: cada consulta à API do AppBarber é cobrada.</span>
      </span>}
      action={<ActionForm action={refreshDaySummaryAction} submitLabel="↻ Atualizar agora" variant="primary" inline><input type="hidden" name="unidade" value={unidade} /></ActionForm>}>
      {bridgePaths.length > 0 && (
        <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700">
          A <b>ponte (VPS)</b> recusou estes caminhos com &quot;Endpoint not allowed&quot;; as chamadas não chegaram ao AppBarber. Libere na lista da ponte: <b>{bridgePaths.join(", ")}</b> e reinicie o serviço da ponte. Depois, clique em Atualizar agora.
        </div>
      )}
      {anyBlocked && (
        <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700">
          Caixa, faturado, comandas e produtos estão <b>aguardando o AppBarber liberar</b> esses acessos para a chave da API (pedido feito ao suporte). Assim que liberarem, é só clicar em Atualizar agora; nada precisa ser alterado aqui.
        </div>
      )}
      {units.map((u) => {
        const s = summaries.get(u.id);
        const pros = s?.professionals.ok ? s.professionals.value.perProfessional ?? [] : [];
        return (
          <div key={u.id} className="mb-6 last:mb-0">
            {units.length > 1 && <h3 className="mb-2 text-sm font-semibold text-white">{u.name}</h3>}
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
              <Tile tone="green" icon={<Wallet size={18} />} title="Caixa do dia" explain="Saldo do caixa agora (abertura + entradas − saídas)." m={s?.cash}
                value={(v) => (v.registers ? brl(v.balanceCents) : "Fechado")} sub={(v) => (v.registers ? `${v.open ? "Caixa aberto" : "Caixa fechado"} · abertura ${brl(v.initialCents)}` : "Nenhum caixa aberto hoje")} />
              <Tile tone="orange" icon={<TrendingUp size={18} />} title="Faturado hoje" explain="Total de entradas lançadas hoje no financeiro." m={s?.billed}
                value={(v) => brl(v.grossCents)} sub={(v) => (v.netCents !== null && v.netCents !== v.grossCents ? `Líquido ${brl(v.netCents)}` : "Valor bruto")} />
              <Tile tone="blue" icon={<Scissors size={18} />} title="Serviços realizados" explain="Soma dos serviços concluídos na agenda (não é o caixa)." m={s?.professionals}
                value={(v) => (v.doneValueCents === undefined ? "—" : brl(v.doneValueCents))} sub={(v) => `${v.done} atendimentos`} />
              <Tile tone="violet" icon={<Users size={18} />} title="Clientes atendidos" explain="Clientes diferentes hoje (corte + barba do mesmo cliente = 1)." m={s?.professionals}
                value={(v) => (v.clients === undefined ? "—" : v.clients)} sub={(v) => `${v.done} serviços realizados`} />
              <Tile tone="pink" icon={<Receipt size={18} />} title="Ticket médio" explain="Quanto cada cliente gastou em média hoje." m={s?.professionals}
                value={(v) => (v.clients ? brl(Math.round((v.doneValueCents ?? 0) / v.clients)) : "—")} sub={(v) => (v.clients ? `${brl(v.doneValueCents ?? 0)} ÷ ${v.clients} clientes` : "Sem atendimentos ainda")} />
              <Tile tone="amber" icon={<ClipboardList size={18} />} title="Comandas abertas" explain="Comandas de hoje ainda não fechadas." m={s?.openInvoices}
                value={(v) => v.count} sub={(v) => (v.count ? `${brl(v.totalCents)} em aberto` : "Nenhuma em aberto")} />
              <Tile tone="cyan" icon={<UserCheck size={18} />} title="Profissionais trabalhando" explain="Com atendimento realizado ou agendado hoje." m={s?.professionals}
                value={(v) => v.names.length} sub={(v) => `${v.done} feitos · ${v.scheduled} na fila`} />
              <Tile tone="slate" icon={<Package size={18} />} title="Produtos" explain="Cadastrados no AppBarber. A API não informa o estoque." m={s?.products}
                value={(v) => v.count} sub={() => "Estoque: indisponível na API"} />
            </div>
            {s && <SupportDiag s={s} />}
            {pros.length > 0 && (
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div>
                  <div className="mb-1 text-xs font-medium text-ink-300">Atendimentos por profissional hoje</div>
                  <div className="mb-2 text-[11px] text-ink-500">Laranja = já realizados · cinza = ainda agendados para hoje.</div>
                  <TodayProfessionalsChart data={pros.filter((p) => p.name !== "Sem profissional").map((p) => ({ name: p.name, realizados: p.done, agendados: p.scheduled }))} />
                </div>
                <div>
                  <div className="mb-1 text-xs font-medium text-ink-300">Clientes atendidos por barbeiro hoje</div>
                  <div className="mb-2 text-[11px] text-ink-500">Clientes diferentes com atendimento realizado.</div>
                  <TodayProfessionalValueChart label="Clientes atendidos" currency={false} data={pros.filter((p) => p.name !== "Sem profissional").map((p) => ({ name: p.name, valor: p.clients ?? 0 }))} />
                </div>
                <div>
                  <div className="mb-1 text-xs font-medium text-ink-300">Ticket médio por barbeiro hoje</div>
                  <div className="mb-2 text-[11px] text-ink-500">Valor realizado ÷ clientes atendidos pelo barbeiro.</div>
                  <TodayProfessionalValueChart label="Ticket médio" data={pros.filter((p) => p.name !== "Sem profissional" && p.clients).map((p) => ({ name: p.name, valor: Math.round(p.valueCents / (p.clients || 1)) / 100 }))} />
                </div>
                <div>
                  <div className="mb-1 text-xs font-medium text-ink-300">Valor dos serviços realizados por profissional</div>
                  <div className="mb-2 text-[11px] text-ink-500">Soma do preço dos serviços realizados hoje, pela agenda do AppBarber.</div>
                  <TodayProfessionalValueChart data={pros.filter((p) => p.name !== "Sem profissional").map((p) => ({ name: p.name, valor: p.valueCents / 100 }))} />
                </div>
              </div>
            )}
            {pros.length > 0 && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead><tr className="text-left text-xs text-ink-400"><th className="py-1.5 pr-3 font-medium">Profissional</th><th className="py-1.5 pr-3 font-medium">Realizados</th><th className="py-1.5 pr-3 font-medium">Agendados</th><th className="py-1.5 pr-3 font-medium">Clientes</th><th className="py-1.5 pr-3 font-medium">Valor</th><th className="py-1.5 pr-3 font-medium">Ticket médio</th></tr></thead>
                  <tbody className="divide-y divide-ink-800">
                    {pros.map((p) => (
                      <tr key={p.name}><td className="py-1.5 pr-3 text-white">{p.name}</td><td className="py-1.5 pr-3">{p.done}</td><td className="py-1.5 pr-3">{p.scheduled}</td><td className="py-1.5 pr-3">{p.clients ?? "—"}</td><td className="py-1.5 pr-3">{brl(p.valueCents)}</td><td className="py-1.5 pr-3 font-medium text-white">{p.clients ? brl(Math.round(p.valueCents / p.clients)) : "—"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
      <div className="mt-6">
        <div className="mb-1 text-xs font-medium text-ink-300">Dinheiro do dia {units.length > 1 ? "por unidade" : ""}</div>
        <div className="mb-2 text-[11px] text-ink-500">Itens ainda não liberados pelo AppBarber ficam sem barra (não aparecem como zero).</div>
        <TodayMoneyChart data={moneyData} />
      </div>
      <p className="mt-3 text-[11px] text-ink-500">Fontes (API oficial do AppBarber): caixa = /v1/establishment/cash · faturado = relatório financeiro · comandas = /v1/invoice · profissionais e serviços realizados = histórico de agendamentos de hoje · produtos = /v1/products. Unidades sem código do AppBarber (ex.: atendidas pela Lifty) não aparecem aqui.</p>
    </Card>
  );
}

/** Dados das chamadas com erro, prontos para copiar e mandar ao suporte do AppBarber (sem a chave da API). */
function SupportDiag({ s }: { s: DaySnapshot }) {
  const items = ([["Caixa do dia", s.cash], ["Faturado", s.billed], ["Comandas abertas", s.openInvoices], ["Profissionais", s.professionals], ["Produtos", s.products]] as const)
    .flatMap(([label, m]) => (m.ok ? [] : [{ label, error: m.error, diag: "diag" in m ? m.diag : undefined }]));
  if (!items.length) return null;
  const when = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", dateStyle: "short", timeStyle: "medium" }).format(new Date(iso));
  const text = [
    `Estabelecimento: ${s.unitName}`,
    `IP de saída na consulta: ${s.egressIp ?? "não identificado"}`,
    "",
    ...items.map((i) => i.diag
      ? [`• ${i.label}: GET ${i.diag.path}`, `  Horário: ${when(i.diag.at)} (Fortaleza) · ${i.diag.at} (UTC)`, `  HTTP ${i.diag.status}`,
          `  RayID: ${i.diag.rayId ?? "não enviado pelo AppBarber"}`, `  correlationId: ${i.diag.correlationId ?? "não enviado pelo AppBarber"}`,
          ...(i.diag.requestId ? [`  requestId: ${i.diag.requestId}`] : []), ...(i.diag.errorCode ? [`  Código do erro: ${i.diag.errorCode}`] : []),
          `  Resposta: ${i.diag.body ?? "(vazia)"}`].join("\n")
      : `• ${i.label}: ${i.error} (consulta feita antes desta versão: clique em Atualizar agora para registrar os IDs)`),
  ].join("\n");
  return (
    <details className="mt-3 rounded-xl border border-ink-700 px-3 py-2">
      <summary className="cursor-pointer text-xs font-medium text-ink-300">Dados para o suporte do AppBarber ({items.length} {items.length === 1 ? "chamada" : "chamadas"} com erro)</summary>
      <p className="mt-2 text-[11px] text-ink-500">Selecione e copie o texto abaixo para enviar ao suporte. A chave da API não aparece aqui.</p>
      <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-900/60 p-3 text-[11px] leading-relaxed text-ink-200">{text}</pre>
    </details>
  );
}
