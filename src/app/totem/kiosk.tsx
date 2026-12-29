"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  pairAction, lookupAction, checkInAction, cancelRequestAction, startPaymentAction, paymentStatusAction, cancelPaymentAction,
  servicesAction, slotsAction, bookAction, type KioskResult,
} from "./actions";

type Lookup = Extract<Awaited<ReturnType<typeof lookupAction>>, { ok: true }>["data"];
type Appt = Lookup["appointments"][number];
type Invoice = Lookup["invoices"][number];
type Service = { id: string; name: string; durationMin: number; priceCents: number };
type ProSlots = { professionalId: string; professionalName: string; slots: { startsAt: string; time: string }[] };
type PayView = { status: string; invoiceStatus: string; amountCents: number; method: string; message: string };
type Method = "PIX" | "CREDITO" | "DEBITO";

type Screen =
  | { s: "pair" } | { s: "phone" } | { s: "menu" } | { s: "appts" } | { s: "invoices" }
  | { s: "method"; invoice: Invoice } | { s: "paying"; paymentId: string; view: PayView }
  | { s: "services" } | { s: "day"; service: Service } | { s: "slots"; service: Service; day: string; pros: ProSlots[] }
  | { s: "confirm"; service: Service; pro: ProSlots; slot: { startsAt: string; time: string }; day: string }
  | { s: "done"; title: string; text: string; tone: "ok" | "warn" };

const brl = (c: number | null | undefined) => (c == null ? "—" : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const dayLabel = (d: string, i?: number) => {
  const [y, m, dd] = d.split("-").map(Number);
  const w = WEEK[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()];
  return i === 0 ? `Hoje · ${dd}/${String(m).padStart(2, "0")}` : i === 1 ? `Amanhã · ${dd}/${String(m).padStart(2, "0")}` : `${w} · ${dd}/${String(m).padStart(2, "0")}`;
};
const fmtPhone = (p: string) => {
  const d = p.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : "";
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};
const METHODS: { id: Method; label: string; hint: string; color: string }[] = [
  { id: "PIX", label: "Pix", hint: "QR Code na maquininha", color: "from-emerald-500 to-teal-600" },
  { id: "CREDITO", label: "Crédito", hint: "Cartão na maquininha", color: "from-blue-500 to-indigo-600" },
  { id: "DEBITO", label: "Débito", hint: "Cartão na maquininha", color: "from-violet-500 to-fuchsia-600" },
];
const IDLE_MS = 90_000;

function Big({ children, onClick, className = "", disabled }: { children: React.ReactNode; onClick?: () => void; className?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`rounded-3xl px-6 py-5 ${className.includes("text-center") ? "" : "text-left"} text-[#ffffff] shadow-lg transition active:scale-[0.98] disabled:opacity-40 ${className}`}>
      {children}
    </button>
  );
}

export function Kiosk({ paired, unitName }: { paired: boolean; unitName: string | null }) {
  const [screen, setScreen] = useState<Screen>(paired ? { s: "phone" } : { s: "pair" });
  const [unit, setUnit] = useState(unitName);
  const [phone, setPhone] = useState("");
  const [client, setClient] = useState<Lookup | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reset = useCallback(() => {
    setScreen((cur) => (cur.s === "pair" ? cur : { s: "phone" }));
    setPhone(""); setClient(null); setName(""); setError(null);
  }, []);

  // Volta ao início depois de 90 s sem toque (menos durante um pagamento em andamento).
  useEffect(() => {
    const arm = () => {
      if (idle.current) clearTimeout(idle.current);
      if (screen.s === "paying" || screen.s === "pair" || screen.s === "phone") return;
      idle.current = setTimeout(reset, screen.s === "done" ? 15_000 : IDLE_MS);
    };
    arm();
    window.addEventListener("pointerdown", arm);
    return () => { window.removeEventListener("pointerdown", arm); if (idle.current) clearTimeout(idle.current); };
  }, [screen, reset]);

  function handle<T>(r: KioskResult<T>, ok: (d: T) => void) {
    if (r.ok) { setError(null); ok(r.data); return; }
    if (r.unpaired) { setScreen({ s: "pair" }); }
    setError(r.message);
  }

  const lookup = () => start(async () => handle(await lookupAction(phone), (d) => { setClient(d); setScreen({ s: "menu" }); }));
  const refreshClient = async () => { const r = await lookupAction(phone); if (r.ok) setClient(r.data); };

  // Acompanha o pagamento: consulta o servidor (que consulta o Mercado Pago) a cada 3 s.
  useEffect(() => {
    if (screen.s !== "paying") return;
    const { view, paymentId } = screen;
    const live = ["CRIADO", "AGUARDANDO"].includes(view.status) || view.invoiceStatus === "FECHANDO";
    if (!live) return;
    const t = setTimeout(async () => {
      const r = await paymentStatusAction(paymentId);
      if (r.ok) setScreen((cur) => (cur.s === "paying" && cur.paymentId === paymentId ? { ...cur, view: r.data } : cur));
    }, 3000);
    return () => clearTimeout(t);
  }, [screen]);

  const first = client?.firstName;
  const today = client?.appointments.filter((a) => a.today) ?? [];

  return (
    <div className="flex min-h-dvh flex-col bg-[#0d0d10] text-[#ffffff] select-none">
      <header className="flex items-center justify-between border-b border-[#ffffff14] px-8 py-3">
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Seu Elizes" className="h-14 w-14 rounded-2xl object-cover" />
          <div>
            <div className="text-2xl font-bold tracking-tight">Seu Elizes</div>
            <div className="text-sm text-[#ffffff99]">{unit ?? "Autoatendimento"}</div>
          </div>
        </div>
        {screen.s !== "phone" && screen.s !== "pair" && screen.s !== "paying" && (
          <button onClick={reset} className="rounded-2xl border border-[#ffffff26] px-6 py-3 text-lg">Início</button>
        )}
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-5 px-8 py-6">
        {error && <div className="rounded-2xl border border-[#f8717166] bg-[#ef444426] px-5 py-4 text-lg text-[#fecaca]">{error}</div>}

        {screen.s === "pair" && <Pair onDone={(u) => { setUnit(u); setError(null); setScreen({ s: "phone" }); }} setError={setError} />}

        {screen.s === "phone" && (
          <div className="space-y-4 text-center">
            <h1 className="text-4xl font-bold">Olá! Digite seu celular</h1>
            <p className="text-lg text-[#ffffff99]">Para agendar, fazer check-in ou pagar sua comanda.</p>
            <div className="mx-auto h-18 max-w-md rounded-3xl bg-[#ffffff12] text-5xl font-semibold leading-[4.5rem] tracking-wide">{fmtPhone(phone) || <span className="text-[#ffffff40]">(85) 9____-____</span>}</div>
            <Keypad value={phone} onChange={setPhone} max={11} />
            <Big onClick={lookup} disabled={pending || phone.length < 10} className="mx-auto block w-full max-w-md bg-gradient-to-r from-orange-500 to-amber-500 text-center text-2xl font-bold">
              {pending ? "Consultando…" : "Continuar"}
            </Big>
            <p className="text-sm text-[#ffffff66]">Usamos seu número só para localizar seus horários e comandas.</p>
          </div>
        )}

        {screen.s === "menu" && client && (
          <div className="space-y-5">
            <h1 className="text-4xl font-bold">{first ? `Olá, ${first}!` : "Olá!"}</h1>
            <p className="text-lg text-[#ffffff99]">O que você quer fazer?</p>
            <div className="grid gap-4">
              <Big onClick={() => setScreen({ s: "appts" })} className="bg-gradient-to-r from-cyan-600 to-blue-600">
                <div className="text-2xl font-bold">Meus horários e check-in</div>
                <div className="text-[#ffffffcc]">{client.appointments.length ? `${client.appointments.length} agendamento(s)${today.length ? ` · ${today.length} hoje` : ""}` : "Nenhum agendamento encontrado"}</div>
              </Big>
              <Big onClick={() => start(async () => handle(await servicesAction(), () => setScreen({ s: "services" })))} className="bg-gradient-to-r from-orange-500 to-amber-500">
                <div className="text-2xl font-bold">Agendar horário</div>
                <div className="text-[#ffffffcc]">Escolha serviço, dia e profissional</div>
              </Big>
              <Big onClick={() => setScreen({ s: "invoices" })} className="bg-gradient-to-r from-emerald-600 to-teal-600">
                <div className="text-2xl font-bold">Pagar comanda</div>
                <div className="text-[#ffffffcc]">{client.invoices.length ? `${client.invoices.length} comanda(s) aberta(s)` : "Nenhuma comanda aberta"} · Pix, crédito ou débito</div>
              </Big>
            </div>
          </div>
        )}

        {screen.s === "appts" && client && (
          <div className="space-y-4">
            <h1 className="text-3xl font-bold">Seus horários</h1>
            {!client.appointments.length && <p className="text-lg text-[#ffffff99]">Não encontramos agendamentos nos próximos 30 dias para este celular.</p>}
            {client.appointments.map((a: Appt) => (
              <div key={a.code} className="rounded-3xl bg-[#ffffff0f] p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-2xl font-bold">{a.today ? "Hoje" : a.date.split("-").reverse().join("/")} às {a.time}</div>
                    <div className="text-lg text-[#ffffffcc]">{a.service || "Serviço"}{a.professional ? ` · ${a.professional}` : ""}</div>
                    {a.valueCents != null && <div className="text-[#ffffff99]">{brl(a.valueCents)}</div>}
                  </div>
                  {a.checkedIn && <span className="rounded-full bg-emerald-500/20 px-4 py-2 text-emerald-300">Check-in feito</span>}
                </div>
                <div className="mt-4 flex flex-wrap gap-3">
                  {a.today && !a.checkedIn && (
                    <Big disabled={pending} onClick={() => start(async () => handle(await checkInAction(phone, a.code), (d) => { void refreshClient(); setScreen({ s: "done", title: "Pronto!", text: d.message, tone: "ok" }); }))} className="bg-emerald-600 text-xl font-bold">
                      Fazer check-in
                    </Big>
                  )}
                  {a.cancelRequested ? (
                    <span className="self-center text-[#ffffff99]">Cancelamento pedido à recepção</span>
                  ) : (
                    <Big disabled={pending} onClick={() => { if (confirm("Pedir à recepção o cancelamento deste horário?")) start(async () => handle(await cancelRequestAction(phone, a.code, client.firstName), (msg) => { void refreshClient(); setScreen({ s: "done", title: "Pedido enviado", text: msg, tone: "ok" }); })); }} className="border border-[#ffffff33] bg-transparent text-lg">
                      Pedir cancelamento
                    </Big>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {screen.s === "invoices" && client && (
          <div className="space-y-4">
            <h1 className="text-3xl font-bold">Comandas abertas</h1>
            {!client.invoices.length && <p className="text-lg text-[#ffffff99]">Nenhuma comanda aberta para este celular. Se acabou de ser atendido, aguarde a recepção lançar e tente de novo.</p>}
            {client.invoices.map((inv) => (
              <div key={inv.code} className="rounded-3xl bg-[#ffffff0f] p-5">
                <div className="flex items-baseline justify-between"><span className="text-lg text-[#ffffff99]">Comanda {inv.code}</span><span className="text-3xl font-bold text-emerald-300">{brl(inv.totalCents)}</span></div>
                <ul className="mt-3 space-y-1 text-lg text-[#ffffffcc]">
                  {inv.items.map((i, k) => <li key={k} className="flex justify-between gap-4"><span>{i.quantity > 1 ? `${i.quantity}× ` : ""}{i.description}</span><span>{brl(i.valueCents)}</span></li>)}
                </ul>
                <Big onClick={() => setScreen({ s: "method", invoice: inv })} className="mt-4 w-full bg-gradient-to-r from-emerald-600 to-teal-600 text-center text-2xl font-bold">Pagar {brl(inv.totalCents)}</Big>
              </div>
            ))}
          </div>
        )}

        {screen.s === "method" && (
          <div className="space-y-4">
            <h1 className="text-3xl font-bold">Como você quer pagar?</h1>
            <p className="text-xl text-[#ffffffcc]">Total: <b className="text-emerald-300">{brl(screen.invoice.totalCents)}</b></p>
            <div className="grid gap-4">
              {METHODS.map((m) => (
                <Big key={m.id} disabled={pending} className={`bg-gradient-to-r ${m.color}`}
                  onClick={() => start(async () => handle(await startPaymentAction(phone, screen.invoice.code, m.id), (d) => setScreen({ s: "paying", paymentId: d.paymentId, view: { status: "AGUARDANDO", invoiceStatus: "PENDENTE", amountCents: d.amountCents, method: d.method, message: m.id === "PIX" ? "Leia o QR Code Pix na tela da maquininha." : "Siga as instruções na maquininha." } })))}>
                  <div className="text-2xl font-bold">{m.label}</div>
                  <div className="text-[#ffffffcc]">{m.hint}</div>
                </Big>
              ))}
            </div>
            {pending && <p className="text-lg text-[#ffffff99]">Enviando para a maquininha…</p>}
          </div>
        )}

        {screen.s === "paying" && <Paying screen={screen} onCancel={() => start(async () => handle(await cancelPaymentAction(screen.paymentId), (v) => setScreen({ ...screen, view: v })))} onFinish={() => { void refreshClient(); setScreen({ s: "menu" }); }} onHome={reset} pending={pending} />}

        {screen.s === "services" && <Services onPick={(service) => setScreen({ s: "day", service })} setError={setError} />}

        {screen.s === "day" && (
          <div className="space-y-4">
            <h1 className="text-3xl font-bold">Qual dia?</h1>
            <p className="text-lg text-[#ffffff99]">{screen.service.name}</p>
            <DayPicker onPick={(day) => start(async () => handle(await slotsAction(screen.service.id, day), (pros) => setScreen({ s: "slots", service: screen.service, day, pros })))} pending={pending} />
          </div>
        )}

        {screen.s === "slots" && (
          <div className="space-y-4">
            <h1 className="text-3xl font-bold">Escolha o horário</h1>
            <p className="text-lg text-[#ffffff99]">{screen.service.name} · {dayLabel(screen.day)}</p>
            {!screen.pros.length && <p className="text-lg">Sem horários livres neste dia. Escolha outro dia.</p>}
            {screen.pros.map((p) => (
              <div key={p.professionalId} className="rounded-3xl bg-[#ffffff0f] p-5">
                <div className="mb-3 text-xl font-bold">{p.professionalName}</div>
                <div className="flex flex-wrap gap-3">
                  {p.slots.map((sl) => (
                    <button key={sl.startsAt} onClick={() => setScreen({ s: "confirm", service: screen.service, pro: p, slot: sl, day: screen.day })} className="rounded-2xl bg-orange-500/20 px-5 py-3 text-xl font-semibold text-orange-200 active:scale-95">{sl.time}</button>
                  ))}
                </div>
              </div>
            ))}
            <button onClick={() => setScreen({ s: "day", service: screen.service })} className="text-lg text-[#ffffff99] underline">Outro dia</button>
          </div>
        )}

        {screen.s === "confirm" && client && (
          <div className="space-y-5">
            <h1 className="text-3xl font-bold">Confirmar agendamento</h1>
            <div className="rounded-3xl bg-[#ffffff0f] p-6 text-xl leading-relaxed">
              <div><b>{screen.service.name}</b></div>
              <div>{dayLabel(screen.day)} às <b>{screen.slot.time}</b></div>
              <div>com <b>{screen.pro.professionalName}</b></div>
              {screen.service.priceCents > 0 && <div className="text-[#ffffff99]">{brl(screen.service.priceCents)}</div>}
            </div>
            {!client.known && (
              <label className="block space-y-2">
                <span className="text-lg">Seu nome</span>
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="w-full rounded-2xl bg-[#ffffff14] px-5 py-4 text-2xl outline-none focus:ring-2 focus:ring-orange-400" />
              </label>
            )}
            <Big disabled={pending || (!client.known && name.trim().length < 2)} className="w-full bg-gradient-to-r from-orange-500 to-amber-500 text-center text-2xl font-bold"
              onClick={() => start(async () => handle(await bookAction({ phone, name, serviceId: screen.service.id, professionalId: screen.pro.professionalId, startsAt: screen.slot.startsAt }), (d) => { void refreshClient(); setScreen({ s: "done", title: "Agendado!", text: `${d.service} com ${d.professional}, ${dayLabel(screen.day)} às ${screen.slot.time}. Confirmado no sistema da barbearia.`, tone: "ok" }); }))}>
              {pending ? "Agendando…" : "Confirmar"}
            </Big>
          </div>
        )}

        {screen.s === "done" && (
          <div className="space-y-6 text-center">
            <div className={`mx-auto flex h-24 w-24 items-center justify-center rounded-full text-5xl ${screen.tone === "ok" ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"}`}>{screen.tone === "ok" ? "✓" : "!"}</div>
            <h1 className="text-4xl font-bold">{screen.title}</h1>
            <p className="text-xl text-[#ffffffcc]">{screen.text}</p>
            <div className="flex justify-center gap-4">
              <Big onClick={() => setScreen({ s: "menu" })} className="bg-[#ffffff14] text-xl">Fazer outra coisa</Big>
              <Big onClick={reset} className="bg-gradient-to-r from-orange-500 to-amber-500 text-xl font-bold">Concluir</Big>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function Keypad({ value, onChange, max }: { value: string; onChange: (v: string) => void; max: number }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "C"];
  return (
    <div className="mx-auto grid max-w-md grid-cols-3 gap-3">
      {keys.map((k) => (
        <button key={k} type="button" onClick={() => onChange(k === "⌫" ? value.slice(0, -1) : k === "C" ? "" : value.length < max ? value + k : value)}
          className={`h-16 rounded-3xl text-3xl font-semibold active:scale-95 ${k === "⌫" || k === "C" ? "bg-[#ffffff0a] text-[#ffffffaa]" : "bg-[#ffffff14]"}`}>{k}</button>
      ))}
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

function Services({ onPick, setError }: { onPick: (s: Service) => void; setError: (m: string | null) => void }) {
  const [list, setList] = useState<Service[] | null>(null);
  useEffect(() => { void servicesAction().then((r) => (r.ok ? setList(r.data.services) : setError(r.message))); }, [setError]);
  if (!list) return <p className="text-xl text-[#ffffff99]">Carregando serviços…</p>;
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold">Qual serviço?</h1>
      {!list.length && <p className="text-lg">Nenhum serviço disponível para agendamento no tablet. Fale com a recepção.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {list.map((s) => (
          <Big key={s.id} onClick={() => onPick(s)} className="bg-[#ffffff12]">
            <div className="text-xl font-bold">{s.name}</div>
            <div className="text-[#ffffff99]">{s.durationMin} min{s.priceCents > 0 ? ` · ${brl(s.priceCents)}` : ""}</div>
          </Big>
        ))}
      </div>
    </div>
  );
}

function DayPicker({ onPick, pending }: { onPick: (d: string) => void; pending: boolean }) {
  const [days, setDays] = useState<string[]>([]);
  useEffect(() => { void servicesAction().then((r) => r.ok && setDays(r.data.days)); }, []);
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {days.map((d, i) => <Big key={d} disabled={pending} onClick={() => onPick(d)} className="bg-[#ffffff12] text-center text-xl font-semibold">{dayLabel(d, i)}</Big>)}
      {pending && <p className="col-span-full text-lg text-[#ffffff99]">Consultando horários livres…</p>}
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
