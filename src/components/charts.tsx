"use client";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend, PieChart, Pie, Cell, LineChart, Line, AreaChart, Area,
} from "recharts";

const AXIS = { stroke: "#8a8a93", fontSize: 11, tickLine: false, axisLine: false } as const;
const GRID = <CartesianGrid stroke="#e6e6ea" vertical={false} />;
const TIP = { contentStyle: { background: "#ffffff", border: "1px solid #e6e6ea", color: "#17171a", borderRadius: 12, fontSize: 12 }, labelStyle: { color: "#17171a" }, cursor: { fill: "rgba(243,107,0,0.06)" } };
const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const ORANGE = "#f36b00", ORANGE_SOFT = "#ffb57a", WHITE = "#3f3f48", GRAY = "#c4c4cc";

function Empty({ h }: { h: number }) {
  return <div style={{ height: Math.min(h, 120) }} className="grid place-items-center rounded-xl border border-dashed border-ink-700 text-sm text-ink-400">Sem dados no período.</div>;
}

export function ActiveInactiveChart({ active, inactive, never }: { active: number; inactive: number; never: number }) {
  const data = [{ name: "Ativos", value: active, c: ORANGE }, { name: "Inativos", value: inactive, c: GRAY }, { name: "Sem visita registrada", value: never, c: "#2e2e33" }].filter((d) => d.value > 0);
  if (!data.length) return <Empty h={220} />;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2} stroke="none">
          {data.map((d) => <Cell key={d.name} fill={d.c} />)}
        </Pie>
        <Tooltip {...TIP} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function RevenueByUnitChart({ data }: { data: { unit: string; confirmed: number; estimated: number }[] }) {
  if (!data.some((d) => d.confirmed || d.estimated)) return <Empty h={240} />;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data}>
        {GRID}
        <XAxis dataKey="unit" {...AXIS} />
        <YAxis {...AXIS} tickFormatter={money} width={70} />
        <Tooltip {...TIP} formatter={(v) => money(Number(v))} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="confirmed" name="Faturamento confirmado" fill={ORANGE} radius={[6, 6, 0, 0]} />
        <Bar dataKey="estimated" name="Estimado (agendado)" fill={GRAY} radius={[6, 6, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function AppointmentsPerDayChart({ data }: { data: { day: string; total: number; ia: number; cancelados: number }[] }) {
  if (!data.length) return <Empty h={240} />;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={data}>
        {GRID}
        <XAxis dataKey="day" {...AXIS} />
        <YAxis {...AXIS} allowDecimals={false} width={30} />
        <Tooltip {...TIP} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Area type="monotone" dataKey="total" name="Agendamentos" stroke={ORANGE} fill="rgba(249,115,22,0.2)" strokeWidth={2} />
        <Area type="monotone" dataKey="ia" name="Pela IA" stroke={WHITE} fill="rgba(229,229,229,0.08)" strokeWidth={1.5} />
        <Area type="monotone" dataKey="cancelados" name="Cancelados" stroke={GRAY} fill="transparent" strokeDasharray="4 3" />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function CampaignChart({ data }: { data: { name: string; contatados: number; responderam: number; retornaram: number }[] }) {
  if (!data.length) return <Empty h={240} />;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} layout="vertical" margin={{ left: 10 }}>
        <CartesianGrid stroke="#e6e6ea" horizontal={false} />
        <XAxis type="number" {...AXIS} allowDecimals={false} />
        <YAxis type="category" dataKey="name" {...AXIS} width={120} />
        <Tooltip {...TIP} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="contatados" name="Contatados" fill={GRAY} radius={[0, 4, 4, 0]} />
        <Bar dataKey="responderam" name="Responderam" fill={ORANGE_SOFT} radius={[0, 4, 4, 0]} />
        <Bar dataKey="retornaram" name="Retornaram" fill={ORANGE} radius={[0, 4, 4, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function ProfessionalChart({ data }: { data: { name: string; revenue: number; visits: number }[] }) {
  if (!data.some((d) => d.revenue || d.visits)) return <Empty h={260} />;
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data}>
        {GRID}
        <XAxis dataKey="name" {...AXIS} interval={0} angle={-20} textAnchor="end" height={50} />
        <YAxis {...AXIS} tickFormatter={money} width={70} />
        <Tooltip {...TIP} formatter={(v, n) => (n === "Faturamento" ? money(Number(v)) : v)} />
        <Bar dataKey="revenue" name="Faturamento" fill={ORANGE} radius={[6, 6, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function MonthlyRevenueChart({ data }: { data: { month: string; faturamento: number; recuperado: number }[] }) {
  if (!data.some((d) => d.faturamento)) return <Empty h={260} />;
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data}>
        {GRID}
        <XAxis dataKey="month" {...AXIS} />
        <YAxis {...AXIS} tickFormatter={money} width={70} />
        <Tooltip {...TIP} formatter={(v) => money(Number(v))} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line type="monotone" dataKey="faturamento" name="Faturamento confirmado" stroke={ORANGE} strokeWidth={2.5} dot={{ r: 3 }} />
        <Line type="monotone" dataKey="recuperado" name="Recuperado por campanhas" stroke={WHITE} strokeWidth={1.5} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function MessagesChart({ data }: { data: { label: string; recebidas: number; enviadas: number; ia: number }[] }) {
  if (!data.length) return <Empty h={260} />;
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data}>
        {GRID}
        <XAxis dataKey="label" {...AXIS} />
        <YAxis {...AXIS} allowDecimals={false} />
        <Tooltip {...TIP} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line type="monotone" dataKey="recebidas" stroke={WHITE} strokeWidth={2} dot={false} />
        <Line type="monotone" dataKey="enviadas" stroke={ORANGE_SOFT} strokeWidth={2} dot={false} />
        <Line type="monotone" dataKey="ia" name="pela IA" stroke={ORANGE} strokeWidth={2} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Hoje no AppBarber: atendimentos por profissional (realizados x agendados). */
export function TodayProfessionalsChart({ data }: { data: { name: string; realizados: number; agendados: number }[] }) {
  if (!data.length) return <Empty h={240} />;
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data}>
        {GRID}
        <XAxis dataKey="name" {...AXIS} interval={0} angle={data.length > 5 ? -20 : 0} textAnchor={data.length > 5 ? "end" : "middle"} height={data.length > 5 ? 50 : 30} />
        <YAxis {...AXIS} allowDecimals={false} width={30} />
        <Tooltip {...TIP} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="realizados" name="Realizados" fill={ORANGE} radius={[6, 6, 0, 0]} />
        <Bar dataKey="agendados" name="Ainda agendados" fill={GRAY} radius={[6, 6, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Hoje no AppBarber: valor dos serviços realizados por profissional. */
export function TodayProfessionalValueChart({ data, label = "Serviços realizados", currency = true }: { data: { name: string; valor: number }[]; label?: string; currency?: boolean }) {
  if (!data.some((d) => d.valor)) return <Empty h={240} />;
  const fmt = (v: number) => (currency ? money(v) : String(v));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data}>
        {GRID}
        <XAxis dataKey="name" {...AXIS} interval={0} angle={data.length > 5 ? -20 : 0} textAnchor={data.length > 5 ? "end" : "middle"} height={data.length > 5 ? 50 : 30} />
        <YAxis {...AXIS} tickFormatter={fmt} width={currency ? 70 : 30} allowDecimals={!currency ? false : true} />
        <Tooltip {...TIP} formatter={(v) => (currency ? Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : v)} />
        <Bar dataKey="valor" name={label} fill={currency ? ORANGE : ORANGE_SOFT} radius={[6, 6, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Hoje no AppBarber: dinheiro do dia por unidade. Valor ausente (não liberado na API) fica sem barra, nunca zero. */
export function TodayMoneyChart({ data }: { data: { unit: string; caixa: number | null; faturado: number | null; servicos: number | null; abertas: number | null }[] }) {
  if (!data.some((d) => d.caixa !== null || d.faturado !== null || d.servicos !== null || d.abertas !== null)) return <Empty h={240} />;
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data}>
        {GRID}
        <XAxis dataKey="unit" {...AXIS} />
        <YAxis {...AXIS} tickFormatter={money} width={70} />
        <Tooltip {...TIP} formatter={(v) => money(Number(v))} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="caixa" name="Caixa (saldo)" fill={WHITE} radius={[6, 6, 0, 0]} maxBarSize={70} />
        <Bar dataKey="faturado" name="Faturado" fill={ORANGE} radius={[6, 6, 0, 0]} maxBarSize={70} />
        <Bar dataKey="servicos" name="Serviços realizados (agenda)" fill={ORANGE_SOFT} radius={[6, 6, 0, 0]} maxBarSize={70} />
        <Bar dataKey="abertas" name="Em comandas abertas" fill={GRAY} radius={[6, 6, 0, 0]} maxBarSize={70} />
      </BarChart>
    </ResponsiveContainer>
  );
}
