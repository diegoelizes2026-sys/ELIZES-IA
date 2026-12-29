"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CalendarCheck, Scissors, CreditCard, Pointer, MapPin, Clock, ArrowLeft, Smartphone, Trash2, Delete, ChevronRight, Lock, type LucideIcon } from "lucide-react";
import {
  pairAction, lookupAction, checkInAction, cancelRequestAction, startPaymentAction, paymentStatusAction, cancelPaymentAction,
  catalogAction, slotsAction, bookAction, type KioskResult,
} from "./actions";

type Lookup = Extract<Awaited<ReturnType<typeof lookupAction>>, { ok: true }>["data"];
type Appt = Lookup["appointments"][number];
type Invoice = Lookup["invoices"][number];
type Catalog = Extract<Awaited<ReturnType<typeof catalogAction>>, { ok: true }>["data"];
type Pro = Catalog["professionals"][number];
type ProSlots = { professionalId: string; professionalName: string; slots: { startsAt: string; time: string }[] };
type PayView = { status: string; invoiceStatus: string; amountCents: number; method: string; message: string };
type Method = "PIX" | "CREDITO" | "DEBITO";
type Intent = "appts" | "book" | "pay";

type Screen =
  | { s: "pair" } | { s: "home" } | { s: "phone"; intent: Intent }
  | { s: "appts" } | { s: "invoices" } | { s: "method"; invoice: Invoice } | { s: "paying"; paymentId: string; view: PayView }
  | { s: "pro" } | { s: "services" } | { s: "datetime" }
  | { s: "done"; title: string; text: string; tone: "ok" | "warn" };

const brl = (c: number | null | undefined) => (c == null ? "—" : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const WEEK = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const MONTH = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
const dayParts = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  return { week: WEEK[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()], date: `${String(dd).padStart(2, "0")}/${MONTH[m - 1]}` };
};
const dayLong = (d: string) => { const p = dayParts(d); return `${p.week.charAt(0)}${p.week.slice(1).toLowerCase()} ${p.date.toLowerCase()}`; };
const fmtPhone = (p: string) => {
  const d = p.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : "";
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};
const initials = (n: string) => n.replace(/[^\p{L}\s]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
const PERIODS = [
  { id: "manha", label: "Manhã", test: (t: string) => t < "12:00" },
  { id: "tarde", label: "Tarde", test: (t: string) => t >= "12:00" && t < "18:00" },
  { id: "noite", label: "Noite", test: (t: string) => t >= "18:00" },
] as const;
const METHODS: { id: Method; label: string; hint: string; color: string }[] = [
  { id: "PIX", label: "Pix", hint: "QR Code na tela da maquininha", color: "from-emerald-500 to-teal-600" },
  { id: "CREDITO", label: "Cartão de crédito", hint: "Aproxime ou insira na maquininha", color: "from-blue-500 to-indigo-600" },
  { id: "DEBITO", label: "Cartão de débito", hint: "Aproxime ou insira na maquininha", color: "from-violet-500 to-fuchsia-600" },
];
const IDLE_MS = 90_000;
const ACCENT = "text-orange-400";

function Big({ children, onClick, className = "", disabled }: { children: React.ReactNode; onClick?: () => void; className?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`rounded-3xl px-6 py-5 ${className.includes("text-center") ? "" : "text-left"} text-[#ffffff] shadow-lg transition active:scale-[0.98] disabled:opacity-40 ${className}`}>
      {children}
    </button>
  );
}

/** Título em duas cores, como "Selecionar Profissional". */
function Title({ a, b }: { a: string; b: string }) {
  return <h1 className="text-4xl font-black italic leading-tight tracking-tight">{a} <span className="bg-gradient-to-r from-orange-400 to-amber-400 bg-clip-text text-transparent">{b}</span></h1>;
}

function Back({ onClick }: { onClick: () => void }) {
  return <button onClick={onClick} className="mb-2 self-start text-lg text-[#ffffffaa] active:scale-95">← Voltar</button>;
}

/** Barra fixa de confirmação no rodapé. */
function BottomBar({ label, extra, onClick, disabled }: { label: string; extra?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <div className="sticky bottom-0 -mx-8 mt-auto bg-gradient-to-t from-[#0b0b0d] via-[#0b0b0dee] to-transparent px-8 pb-6 pt-6">
      <button type="button" onClick={onClick} disabled={disabled}
        className="flex w-full items-center justify-center gap-6 rounded-[28px] bg-gradient-to-b from-orange-400 to-orange-600 px-6 py-5 text-2xl font-black italic tracking-wide text-[#ffffff] shadow-[0_0_36px_rgba(249,115,22,0.5)] ring-1 ring-orange-300/60 active:scale-[0.99] disabled:opacity-40 disabled:shadow-none">
        <span>{label}</span>{extra && <span className="rounded-2xl bg-[#00000033] px-4 py-1">{extra}</span>}
      </button>
    </div>
  );
}

export function Kiosk({ paired, unitName, hours }: { paired: boolean; unitName: string | null; hours: string | null }) {
  const [screen, setScreen] = useState<Screen>(paired ? { s: "home" } : { s: "pair" });
  const [unit, setUnit] = useState(unitName);
  const [phone, setPhone] = useState("");
  const [client, setClient] = useState<Lookup | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Agendamento
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [pro, setPro] = useState<Pro | null | undefined>(undefined); // null = sem preferência
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [slots, setSlots] = useState<ProSlots[] | null>(null);
  const [period, setPeriod] = useState<string>("manha");
  const [pick, setPick] = useState<{ startsAt: string; time: string; professionalId: string; professionalName: string } | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reset = useCallback(() => {
    setScreen((cur) => (cur.s === "pair" ? cur : { s: "home" }));
    setPhone(""); setClient(null); setName(""); setError(null);
    setPro(undefined); setServiceIds([]); setDay(null); setSlots(null); setPick(null);
  }, []);

  // Volta ao início depois de 90 s sem toque (menos durante um pagamento em andamento).
  useEffect(() => {
    const arm = () => {
      if (idle.current) clearTimeout(idle.current);
      if (screen.s === "paying" || screen.s === "pair" || screen.s === "home") return;
      idle.current = setTimeout(reset, screen.s === "done" ? 15_000 : IDLE_MS);
    };
    arm();
    window.addEventListener("pointerdown", arm);
    return () => { window.removeEventListener("pointerdown", arm); if (idle.current) clearTimeout(idle.current); };
  }, [screen, reset]);

  function handle<T>(r: KioskResult<T>, ok: (d: T) => void) {
    if (r.ok) { setError(null); ok(r.data); return; }
    if (r.unpaired) setScreen({ s: "pair" });
    setError(r.message);
  }
  const go = (sc: Screen) => { setError(null); setScreen(sc); };

  const openBooking = () => start(async () => handle(await catalogAction(), (c) => { setCatalog(c); setPro(undefined); setServiceIds([]); go({ s: "pro" }); }));
  const afterLookup = (intent: Intent) => intent === "book" ? openBooking() : go({ s: intent === "pay" ? "invoices" : "appts" });
  const lookup = (intent: Intent) => start(async () => handle(await lookupAction(phone), (d) => { setClient(d); afterLookup(intent); }));
  const refreshClient = async () => { const r = await lookupAction(phone); if (r.ok) setClient(r.data); };
  const choose = (intent: Intent) => (client ? afterLookup(intent) : go({ s: "phone", intent }));

  const loadDay = (d: string) => {
    setDay(d); setSlots(null); setPick(null);
    start(async () => handle(await slotsAction(serviceIds, d, pro?.id ?? null), (rows) => {
      setSlots(rows);
      const times = rows.flatMap((r) => r.slots.map((x) => x.time));
      setPeriod(PERIODS.find((p) => times.some(p.test))?.id ?? "manha");
    }));
  };

  // Acompanha o pagamento: o servidor consulta o Mercado Pago a cada 3 s.
  useEffect(() => {
    if (screen.s !== "paying") return;
    const { view, paymentId } = screen;
    if (!(["CRIADO", "AGUARDANDO"].includes(view.status) || view.invoiceStatus === "FECHANDO")) return;
    const t = setTimeout(async () => {
      const r = await paymentStatusAction(paymentId);
      if (r.ok) setScreen((cur) => (cur.s === "paying" && cur.paymentId === paymentId ? { ...cur, view: r.data } : cur));
    }, 3000);
    return () => clearTimeout(t);
  }, [screen]);

  const services = useMemo(() => {
    const all = catalog?.services ?? [];
    return pro && pro.serviceIds.length ? all.filter((s) => pro.serviceIds.includes(s.id)) : all;
  }, [catalog, pro]);
  const chosen = (catalog?.services ?? []).filter((s) => serviceIds.includes(s.id));
  const totalCents = chosen.reduce((a, s) => a + s.priceCents, 0);
  const totalMin = chosen.reduce((a, s) => a + s.durationMin, 0);

  // Horários do dia: com "sem preferência", cada horário fica com o primeiro profissional livre.
  const times = useMemo(() => {
    const m = new Map<string, { startsAt: string; time: string; professionalId: string; professionalName: string }>();
    for (const r of slots ?? []) for (const x of r.slots) if (!m.has(x.time)) m.set(x.time, { ...x, professionalId: r.professionalId, professionalName: r.professionalName });
    return [...m.values()].sort((a, b) => a.time.localeCompare(b.time));
  }, [slots]);
  const periodTimes = times.filter((t) => PERIODS.find((p) => p.id === period)!.test(t.time));

  const first = client?.firstName;

  const book = () => {
    if (!pick || !client) return;
    start(async () => handle(await bookAction({ phone, name, serviceIds, professionalId: pick.professionalId, startsAt: pick.startsAt }), (d) => {
      void refreshClient();
      go({ s: "done", title: "Agendado!", text: `${chosen.map((s) => s.name).join(" + ")} com ${d.professional}, ${dayLong(day!)} às ${pick.time}. Confirmado no sistema da barbearia.`, tone: "ok" });
    }));
  };

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-[#0b0b0d] bg-[radial-gradient(ellipse_at_top,#3a1a06_0%,#0b0b0d_60%)] text-[#ffffff] select-none">
      {(screen.s === "home" || screen.s === "phone") && <Corners />}
      {screen.s !== "home" && screen.s !== "pair" && screen.s !== "phone" && <header className="relative z-10 flex items-center justify-between border-b border-[#f9731640] px-8 py-3">
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Seu Elizes" className="h-14 w-14 rounded-2xl object-cover" />
          <div>
            {first ? <div className="text-xl font-bold">Olá, <span className={ACCENT}>{first}</span></div> : <div className="text-2xl font-bold tracking-tight">Seu Elizes</div>}
            <div className="text-sm text-[#ffffff99]">{unit ?? "Autoatendimento"}</div>
          </div>
        </div>
        {screen.s !== "paying" && (
          <button onClick={reset} className="rounded-2xl border border-[#f9731666] px-6 py-3 text-lg">Sair ⎋</button>
        )}
      </header>}

      <main className="relative z-10 mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-8 pt-6">
        {error && <div className="rounded-2xl border border-[#f8717166] bg-[#ef444426] px-5 py-4 text-lg text-[#fecaca]">{error}</div>}

        {screen.s === "pair" && <div className="my-auto"><Pair onDone={(u) => { setUnit(u); setError(null); setScreen({ s: "home" }); }} setError={setError} /></div>}

        {screen.s === "home" && (
          <div className="my-auto flex flex-col items-center gap-7 pb-2 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Seu Elizes Barbershop Prime" className="h-44 w-auto drop-shadow-[0_0_30px_rgba(249,115,22,0.35)]" />
            <h1 className="text-6xl font-black italic leading-[1.05] tracking-tight drop-shadow-[0_4px_16px_rgba(0,0,0,0.6)]">
              Seja muito<br /><span className="bg-gradient-to-r from-orange-400 to-amber-400 bg-clip-text pr-2 text-transparent">bem-vindo</span>
            </h1>
            <div className="flex items-center gap-2 text-xl text-[#ffffffcc]"><Pointer className="h-7 w-7 text-orange-400" /> Toque para começar</div>
            <div className="grid w-full max-w-xl gap-5">
              <HomeButton icon={CalendarCheck} a="Já tenho" b="agendamento" onClick={() => choose("appts")} />
              <HomeButton icon={Scissors} a="Agendar" b="horário" primary disabled={pending} onClick={() => choose("book")} />
              <HomeButton icon={CreditCard} a="Pagar" b="comanda" onClick={() => choose("pay")} />
            </div>
          </div>
        )}

        {screen.s === "phone" && (
          <div className="my-auto flex flex-col items-center gap-6 pb-4 text-center">
            <div className="relative flex w-full items-start justify-center">
              <button onClick={() => go({ s: "home" })} aria-label="Voltar"
                className="absolute left-0 top-2 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#00000080] ring-2 ring-orange-500 shadow-[0_0_18px_rgba(249,115,22,0.35)] active:scale-95">
                <ArrowLeft className="h-8 w-8" />
              </button>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="Seu Elizes" className="h-32 w-auto drop-shadow-[0_0_24px_rgba(249,115,22,0.35)]" />
            </div>
            <div className="flex items-center gap-5">
              <Smartphone className="h-20 w-20 text-orange-500" strokeWidth={1.6} />
              <h1 className="text-left text-5xl font-black italic leading-[1.05]">Digite seu<br /><span className="bg-gradient-to-r from-orange-400 to-amber-400 bg-clip-text pr-2 text-transparent">celular</span></h1>
            </div>
            <div className="w-full max-w-lg rounded-[28px] bg-[#00000080] py-4 text-5xl font-bold tracking-wide ring-2 ring-orange-500 shadow-[0_0_28px_rgba(249,115,22,0.35)]">
              {fmtPhone(phone) || <span className="text-[#ffffff40]">(DDD) 9____-____</span>}
            </div>
            <Keypad value={phone} onChange={setPhone} max={11} />
            <button type="button" onClick={() => lookup(screen.intent)} disabled={pending || phone.length < 10}
              className="flex w-full max-w-lg items-center justify-center gap-3 rounded-[28px] bg-gradient-to-b from-orange-400 to-orange-600 py-5 text-3xl font-black tracking-wide shadow-[0_0_40px_rgba(249,115,22,0.5)] ring-1 ring-orange-300/60 active:scale-[0.99] disabled:opacity-40 disabled:shadow-none">
              {pending ? "CONSULTANDO…" : <>CONTINUAR <ChevronRight className="h-9 w-9" strokeWidth={3} /></>}
            </button>
            <p className="flex items-center gap-3 text-left text-base text-[#ffffffcc]"><Lock className="h-7 w-7 shrink-0" /> Seus dados são protegidos e usados<br />apenas para o seu atendimento.</p>
          </div>
        )}

        {screen.s === "appts" && client && (
          <div className="space-y-4 pb-8">
            <Back onClick={() => go({ s: "home" })} />
            <Title a="Meus" b="horários" />
            {!client.appointments.length && <p className="text-lg text-[#ffffff99]">Não encontramos agendamentos nos próximos 30 dias para este celular.</p>}
            {client.appointments.map((a: Appt) => (
              <div key={a.code} className={`rounded-3xl p-5 ${a.today ? "bg-orange-500/10 ring-1 ring-orange-400/40" : "bg-gradient-to-b from-[#1f1f24] to-[#121215] ring-1 ring-[#f9731640]"}`}>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-2xl font-bold">{a.today ? "Hoje" : dayLong(a.date)} às {a.time}</div>
                    <div className="text-lg text-[#ffffffcc]">{a.service || "Serviço"}{a.professional ? ` · ${a.professional}` : ""}</div>
                    {a.valueCents != null && <div className="text-[#ffffff99]">{brl(a.valueCents)}</div>}
                  </div>
                  {a.checkedIn && <span className="rounded-full bg-emerald-500/20 px-4 py-2 text-emerald-300">Check-in feito</span>}
                </div>
                <div className="mt-4 flex flex-wrap gap-3">
                  {a.today && !a.checkedIn && (
                    <Big disabled={pending} onClick={() => start(async () => handle(await checkInAction(phone, a.code), (d) => { void refreshClient(); go({ s: "done", title: "Check-in feito!", text: d.message, tone: "ok" }); }))} className="bg-emerald-600 text-xl font-bold">
                      Fazer check-in
                    </Big>
                  )}
                  {a.cancelRequested ? (
                    <span className="self-center text-[#ffffff99]">Cancelamento pedido à recepção</span>
                  ) : (
                    <Big disabled={pending} onClick={() => { if (confirm("Pedir à recepção o cancelamento deste horário?")) start(async () => handle(await cancelRequestAction(phone, a.code, client.firstName), (msg) => { void refreshClient(); go({ s: "done", title: "Pedido enviado", text: msg, tone: "ok" }); })); }} className="border border-[#ffffff33] bg-transparent text-lg">
                      Pedir cancelamento
                    </Big>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {screen.s === "pro" && catalog && (
          <>
            <Back onClick={() => go({ s: "home" })} />
            <Title a="Selecionar" b="Profissional" />
            <div className="grid grid-cols-2 gap-4 pb-4 sm:grid-cols-3">
              <ProCard selected={pro === null} name="Sem preferência" onClick={() => setPro(null)} />
              {catalog.professionals.map((p) => <ProCard key={p.id} selected={pro?.id === p.id} name={p.name} photo={p.photoUrl} onClick={() => setPro(p)} />)}
            </div>
            {!catalog.professionals.length && <p className="text-lg text-[#ffffff99]">Nenhum profissional sincronizado com o AppBarber. Fale com a recepção.</p>}
            <BottomBar label="CONFIRMAR" disabled={pro === undefined} onClick={() => { setServiceIds((ids) => ids.filter((id) => !pro || !pro.serviceIds.length || pro.serviceIds.includes(id))); go({ s: "services" }); }} />
          </>
        )}

        {screen.s === "services" && (
          <>
            <Back onClick={() => go({ s: "pro" })} />
            <Title a="Selecionar" b="serviços" />
            <p className="-mt-3 text-lg text-[#ffffff99]">{pro ? `com ${pro.name}` : "Sem preferência de profissional"} · pode marcar mais de um</p>
            <div className="space-y-3 pb-4">
              {services.map((s) => {
                const on = serviceIds.includes(s.id);
                return (
                  <button key={s.id} type="button" onClick={() => setServiceIds((ids) => on ? ids.filter((x) => x !== s.id) : ids.length >= 5 ? ids : [...ids, s.id])}
                    className={`flex w-full items-center justify-between gap-4 rounded-3xl px-6 py-4 text-left active:scale-[0.99] ${on ? "bg-orange-500/15 ring-2 ring-orange-400" : "bg-gradient-to-b from-[#1f1f24] to-[#121215] ring-1 ring-[#f9731640]"}`}>
                    <div>
                      <div className="text-xl font-semibold">{s.name}</div>
                      <div className="text-[#ffffff99]">{s.durationMin} min{s.priceCents > 0 ? ` · ${brl(s.priceCents)}` : ""}</div>
                    </div>
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border-2 text-xl font-bold ${on ? "border-orange-400 bg-orange-500 text-[#ffffff]" : "border-[#ffffff55]"}`}>{on ? "✓" : ""}</span>
                  </button>
                );
              })}
              {!services.length && <p className="text-lg text-[#ffffff99]">Nenhum serviço disponível para agendar no tablet. Fale com a recepção.</p>}
            </div>
            <BottomBar label="CONFIRMAR" extra={brl(totalCents)} disabled={!serviceIds.length} onClick={() => { go({ s: "datetime" }); loadDay(catalog!.days[0]!); }} />
          </>
        )}

        {screen.s === "datetime" && catalog && client && (
          <>
            <Back onClick={() => go({ s: "services" })} />
            <Title a="Selecionar" b="data e hora" />
            <p className="-mt-3 text-lg text-[#ffffff99]">{chosen.map((s) => s.name).join(" + ")} · {totalMin} min{pro ? ` · ${pro.name}` : ""}</p>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {catalog.days.map((d) => {
                const p = dayParts(d);
                return (
                  <button key={d} type="button" onClick={() => loadDay(d)} disabled={pending}
                    className={`min-w-24 shrink-0 rounded-2xl px-4 py-3 text-center active:scale-95 ${day === d ? "bg-gradient-to-b from-orange-500 to-amber-500 font-bold" : "border border-[#ffffff26] bg-[#ffffff0a]"}`}>
                    <div className="text-sm">{p.week}</div><div className="text-lg">{p.date}</div>
                  </button>
                );
              })}
            </div>
            <div className="flex gap-3">
              {PERIODS.map((p) => {
                const n = times.filter((t) => p.test(t.time)).length;
                return (
                  <button key={p.id} type="button" onClick={() => { setPeriod(p.id); setPick(null); }}
                    className={`rounded-full px-6 py-2 text-lg ${period === p.id ? "bg-[#ffffff] font-semibold text-[#0d0d10]" : "text-[#ffffffaa]"} ${n ? "" : "opacity-40"}`}>
                    {p.label}{slots ? ` (${n})` : ""}
                  </button>
                );
              })}
            </div>
            {slots === null && <p className="text-xl text-[#ffffff99]">Consultando horários livres…</p>}
            {slots && !periodTimes.length && <p className="text-xl text-[#ffffff99]">{times.length ? "Sem horários neste período. Veja os outros períodos." : "Sem horários livres neste dia. Escolha outro dia."}</p>}
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {periodTimes.map((t) => (
                <button key={t.time} type="button" onClick={() => setPick(t)}
                  className={`rounded-2xl py-4 text-2xl font-semibold active:scale-95 ${pick?.time === t.time ? "bg-orange-500 text-[#ffffff]" : "bg-[#ffffff12]"}`}>{t.time}</button>
              ))}
            </div>
            {pick && (
              <div className="rounded-3xl bg-gradient-to-b from-[#1f1f24] to-[#121215] ring-1 ring-[#f9731640] p-5 text-xl">
                <div>{dayLong(day!)} às <b>{pick.time}</b> com <b>{pick.professionalName}</b></div>
                <div className="text-[#ffffff99]">{chosen.map((s) => s.name).join(" + ")}{totalCents ? ` · ${brl(totalCents)}` : ""}</div>
                {!client.known && (
                  <label className="mt-4 block space-y-2">
                    <span className="text-lg">Seu nome</span>
                    <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="w-full rounded-2xl bg-[#ffffff14] px-5 py-4 text-2xl outline-none focus:ring-2 focus:ring-orange-400" />
                  </label>
                )}
              </div>
            )}
            <BottomBar label={pending && pick ? "AGENDANDO…" : "AGENDAR AGORA"} disabled={!pick || pending || (!client.known && name.trim().length < 2)} onClick={book} />
          </>
        )}

        {screen.s === "invoices" && client && (
          <div className="space-y-4 pb-8">
            <Back onClick={() => go({ s: "home" })} />
            <Title a="Realizar" b="pagamento" />
            {!client.invoices.length && <p className="text-lg text-[#ffffff99]">Nenhuma comanda aberta para este celular. Se acabou de ser atendido, aguarde a recepção lançar e tente de novo.</p>}
            {client.invoices.map((inv) => (
              <div key={inv.code} className="rounded-3xl bg-gradient-to-b from-[#1f1f24] to-[#121215] ring-1 ring-[#f9731640] p-5">
                <div className="flex items-baseline justify-between"><span className="text-lg text-[#ffffff99]">Comanda {inv.code}</span><span className="text-3xl font-bold text-emerald-300">{brl(inv.totalCents)}</span></div>
                <ul className="mt-3 space-y-1 text-lg text-[#ffffffcc]">
                  {inv.items.map((i, k) => <li key={k} className="flex justify-between gap-4"><span>{i.quantity > 1 ? `${i.quantity}× ` : ""}{i.description}</span><span>{brl(i.valueCents)}</span></li>)}
                </ul>
                <Big onClick={() => go({ s: "method", invoice: inv })} className="mt-4 w-full bg-gradient-to-r from-emerald-600 to-teal-600 text-center text-2xl font-bold">Pagar {brl(inv.totalCents)}</Big>
              </div>
            ))}
          </div>
        )}

        {screen.s === "method" && (
          <div className="space-y-4 pb-8">
            <Back onClick={() => go({ s: "invoices" })} />
            <Title a="Forma de" b="pagamento" />
            <p className="text-xl text-[#ffffffcc]">Total: <b className="text-emerald-300">{brl(screen.invoice.totalCents)}</b></p>
            <div className="grid gap-4">
              {METHODS.map((m) => (
                <Big key={m.id} disabled={pending} className={`bg-gradient-to-r ${m.color}`}
                  onClick={() => start(async () => handle(await startPaymentAction(phone, screen.invoice.code, m.id), (d) => go({ s: "paying", paymentId: d.paymentId, view: { status: "AGUARDANDO", invoiceStatus: "PENDENTE", amountCents: d.amountCents, method: d.method, message: m.id === "PIX" ? "Leia o QR Code Pix na tela da maquininha." : "Siga as instruções na maquininha." } })))}>
                  <div className="text-2xl font-bold">{m.label}</div>
                  <div className="text-[#ffffffcc]">{m.hint}</div>
                </Big>
              ))}
            </div>
            {pending && <p className="text-lg text-[#ffffff99]">Enviando para a maquininha…</p>}
          </div>
        )}

        {screen.s === "paying" && <div className="my-auto"><Paying screen={screen} onCancel={() => start(async () => handle(await cancelPaymentAction(screen.paymentId), (v) => setScreen({ ...screen, view: v })))} onFinish={() => { void refreshClient(); go({ s: "invoices" }); }} onHome={reset} pending={pending} /></div>}

        {screen.s === "done" && (
          <div className="my-auto space-y-6 text-center">
            <div className={`mx-auto flex h-24 w-24 items-center justify-center rounded-full text-5xl ${screen.tone === "ok" ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"}`}>{screen.tone === "ok" ? "✓" : "!"}</div>
            <h1 className="text-4xl font-bold">{screen.title}</h1>
            <p className="text-xl text-[#ffffffcc]">{screen.text}</p>
            <div className="flex justify-center gap-4">
              <Big onClick={() => go({ s: "home" })} className="bg-[#ffffff14] text-xl">Fazer outra coisa</Big>
              <Big onClick={reset} className="bg-gradient-to-r from-orange-500 to-amber-500 text-xl font-bold">Concluir</Big>
            </div>
          </div>
        )}
      </main>
      {screen.s === "home" && <Footer unit={unit} hours={hours} />}
    </div>
  );
}

function HomeButton({ icon: Icon, a, b, primary, onClick, disabled }: { icon: LucideIcon; a: string; b: string; primary?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`flex items-center gap-5 rounded-[28px] px-6 py-5 text-left text-[#ffffff] transition active:scale-[0.98] disabled:opacity-60 ${primary
        ? "bg-gradient-to-b from-orange-400 to-orange-600 shadow-[0_0_44px_rgba(249,115,22,0.55)] ring-1 ring-orange-300/70"
        : "bg-gradient-to-b from-[#27272c] to-[#111114] shadow-[0_0_26px_rgba(249,115,22,0.18)] ring-1 ring-orange-500/50"}`}>
      <span className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl ${primary ? "" : "bg-[#00000059] ring-1 ring-orange-500/40"}`}>
        <Icon className={`h-11 w-11 ${primary ? "text-[#ffffff]" : "text-orange-400"}`} strokeWidth={1.8} />
      </span>
      <span className="h-16 w-px bg-[#ffffff4d]" />
      <span className="text-[2rem] font-extrabold leading-[1.1]">{a}<br />{b}</span>
    </button>
  );
}

/** Faixas laranja diagonais nos cantos de cima. */
function Corners() {
  return (
    <>
      <div className="pointer-events-none absolute left-0 top-0 h-32 w-32 bg-gradient-to-br from-orange-500 to-transparent opacity-80 [clip-path:polygon(0_0,55%_0,0_55%)]" />
      <div className="pointer-events-none absolute left-0 top-0 h-32 w-32 bg-orange-500/60 [clip-path:polygon(68%_0,78%_0,0_78%,0_68%)]" />
      <div className="pointer-events-none absolute right-0 top-0 h-32 w-32 bg-gradient-to-bl from-orange-500 to-transparent opacity-80 [clip-path:polygon(45%_0,100%_0,100%_55%)]" />
      <div className="pointer-events-none absolute right-0 top-0 h-32 w-32 bg-orange-500/60 [clip-path:polygon(22%_0,32%_0,100%_68%,100%_78%)]" />
    </>
  );
}

/** Onda laranja com unidade e horário de funcionamento (do cadastro da unidade). */
function Footer({ unit, hours }: { unit: string | null; hours: string | null }) {
  const [now, setNow] = useState("");
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
    tick(); const t = setInterval(tick, 30_000); return () => clearInterval(t);
  }, []);
  const short = unit?.split(/[–-]/).pop()?.trim() ?? "";
  return (
    <footer className="relative z-10 mt-4">
      <svg viewBox="0 0 1200 90" preserveAspectRatio="none" className="block h-14 w-full" aria-hidden>
        <defs><linearGradient id="wv" x1="0" x2="1"><stop offset="0" stopColor="#ea580c" /><stop offset="1" stopColor="#f59e0b" /></linearGradient></defs>
        <path d="M0,60 C250,0 450,110 700,45 C900,0 1050,40 1200,20 L1200,90 L0,90 Z" fill="url(#wv)" opacity="0.45" />
        <path d="M0,75 C300,25 500,110 760,60 C950,25 1080,55 1200,40 L1200,90 L0,90 Z" fill="url(#wv)" />
      </svg>
      <div className="flex items-center justify-center gap-5 bg-gradient-to-r from-orange-600 to-amber-500 px-6 pb-5 pt-1 text-lg font-semibold">
        <span className="flex items-center gap-2"><MapPin className="h-5 w-5" /> Seu Elizes{short ? ` · ${short}` : ""}</span>
        <span className="h-6 w-px bg-[#ffffff80]" />
        <span className="flex items-center gap-2"><Clock className="h-5 w-5" /> {hours ?? now}</span>
      </div>
    </footer>
  );
}

function ProCard({ name, photo, selected, onClick }: { name: string; photo?: string | null; selected: boolean; onClick: () => void }) {
  const none = name === "Sem preferência";
  return (
    <button type="button" onClick={onClick}
      className={`overflow-hidden rounded-3xl bg-gradient-to-b from-[#1f1f24] to-[#121215] ring-1 ring-[#f9731640] text-center transition active:scale-[0.97] ${selected ? "ring-4 ring-orange-400" : "ring-1 ring-[#ffffff14]"}`}>
      <div className="flex aspect-[4/5] items-center justify-center bg-gradient-to-b from-[#ffffff14] to-[#ffffff05]">
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt={name} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
        ) : none ? (
          <span className="text-6xl text-[#ffffff88]">👤</span>
        ) : (
          <span className="flex h-24 w-24 items-center justify-center rounded-full bg-orange-500/25 text-4xl font-bold text-orange-200">{initials(name)}</span>
        )}
      </div>
      <div className={`truncate px-3 py-3 text-lg font-semibold ${selected ? "text-orange-300" : ""}`}>{name}</div>
    </button>
  );
}

function Keypad({ value, onChange, max }: { value: string; onChange: (v: string) => void; max: number }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"];
  return (
    <div className="grid w-full max-w-md grid-cols-3 gap-4">
      {keys.map((k) => {
        const fn = k === "C" || k === "⌫";
        return (
          <button key={k} type="button" aria-label={k === "C" ? "Limpar" : k === "⌫" ? "Apagar" : k}
            onClick={() => onChange(k === "⌫" ? value.slice(0, -1) : k === "C" ? "" : value.length < max ? value + k : value)}
            className="flex h-20 flex-col items-center justify-center rounded-full bg-[radial-gradient(ellipse_at_top,#3a2a20_0%,#141210_70%)] ring-2 ring-orange-500/70 shadow-[0_0_14px_rgba(249,115,22,0.3),inset_0_2px_6px_rgba(255,255,255,0.12)] active:scale-95 active:bg-orange-600">
            {fn ? <>{k === "C" ? <Trash2 className="h-7 w-7" /> : <Delete className="h-8 w-8" />}<span className="text-base font-semibold">{k === "C" ? "Limpar" : "Apagar"}</span></>
              : <span className="text-5xl font-bold">{k}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Pair({ onDone, setError }: { onDone: (unit: string) => void; setError: (m: string | null) => void }) {
  const [code, setCode] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="space-y-6 text-center">
      <h1 className="text-3xl font-bold">Ativar este tablet</h1>
      <p className="text-lg text-[#ffffff99]">No painel: Totem de autoatendimento → Gerar código de ativação. Digite o código abaixo (vale 30 minutos).</p>
      <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXXX-XXXXX" autoCapitalize="characters" autoComplete="off"
        className="mx-auto block w-full max-w-md rounded-3xl bg-[#ffffff14] px-6 py-5 text-center text-4xl font-mono tracking-widest outline-none focus:ring-2 focus:ring-orange-400" />
      <Big disabled={pending || code.replace(/[^A-Z0-9]/g, "").length !== 10} className="mx-auto block w-full max-w-md bg-gradient-to-r from-orange-500 to-amber-500 text-center text-2xl font-bold"
        onClick={() => start(async () => { const r = await pairAction(code); if (r.ok) onDone(r.data.unitName); else setError(r.message); })}>
        {pending ? "Ativando…" : "Ativar"}
      </Big>
    </div>
  );
}

function Paying({ screen, onCancel, onFinish, onHome, pending }: { screen: Extract<Screen, { s: "paying" }>; onCancel: () => void; onFinish: () => void; onHome: () => void; pending: boolean }) {
  const v = screen.view;
  const waiting = ["CRIADO", "AGUARDANDO"].includes(v.status);
  const ok = v.status === "APROVADO";
  const bad = ["FALHOU", "CANCELADO"].includes(v.status);
  return (
    <div className="space-y-6 text-center">
      <div className={`mx-auto flex h-28 w-28 items-center justify-center rounded-full text-5xl ${ok ? "bg-emerald-500/20 text-emerald-300" : bad ? "bg-red-500/20 text-red-300" : waiting ? "animate-pulse bg-orange-500/20 text-orange-300" : "bg-amber-500/20 text-amber-300"}`}>
        {ok ? "✓" : bad ? "✕" : waiting ? "⌁" : "!"}
      </div>
      <div className="text-5xl font-bold">{brl(v.amountCents)}</div>
      <p className="text-2xl">{v.message}</p>
      {waiting && <p className="text-lg text-[#ffffff99]">{v.method === "PIX" ? "A maquininha mostra o QR Code. Pague pelo app do seu banco." : "Aproxime ou insira o cartão na maquininha."} A cobrança expira em 5 minutos.</p>}
      <div className="flex justify-center gap-4">
        {waiting && <Big disabled={pending} onClick={onCancel} className="border border-[#ffffff33] bg-transparent text-xl">Cancelar cobrança</Big>}
        {ok && <Big onClick={onHome} className="bg-gradient-to-r from-emerald-600 to-teal-600 text-xl font-bold">Concluir</Big>}
        {!waiting && !ok && <Big onClick={onFinish} className="bg-[#ffffff14] text-xl">Voltar</Big>}
      </div>
    </div>
  );
}
