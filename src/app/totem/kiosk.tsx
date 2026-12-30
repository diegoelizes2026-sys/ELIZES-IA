"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Scissors, CreditCard, Pointer, MapPin, Clock, ArrowLeft, Smartphone, Trash2, Delete, ChevronRight, Lock, LogOut, User, CheckCircle2, ReceiptText, CalendarDays, CalendarCheck, Smartphone as Pos, XCircle, AlertTriangle, type LucideIcon } from "lucide-react";
import {
  slidesAction, pairAction, restoreAction, lookupAction, checkInAction, cancelRequestAction, startPaymentAction, paymentStatusAction, cancelPaymentAction,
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
  | { s: "done"; title: string; text: string; tone: "ok" | "warn"; checkin?: { pro: string | null; photo: string | null; time: string } };

const brl = (c: number | null | undefined) => (c == null ? "—" : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const WEEK = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
const MONTH = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
const dayParts = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  return { week: WEEK[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()], date: `${String(dd).padStart(2, "0")}/${MONTH[m - 1]}` };
};
const dayLong = (d: string) => { const p = dayParts(d); return `${p.week.charAt(0)}${p.week.slice(1).toLowerCase()} ${p.date.toLowerCase()}`; };
const MONTH_FULL = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const WEEK_FULL = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const ymd = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return { y: y!, m: m!, d: dd!, dow: new Date(Date.UTC(y!, m! - 1, dd!)).getUTCDay() }; };
const addMin = (hhmm: string, min: number) => { const [h, m] = hhmm.split(":").map(Number); const t = h! * 60 + m! + min; return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
const fmtPhone = (p: string) => {
  const d = p.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : "";
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};
/** Ícone do serviço pelo nome (imagens em /public/totem). */
const serviceIcon = (name: string) => {
  const n = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/barba|bigode/.test(n)) return "/totem/svc-barba.webp";
  if (/sobrancelha/.test(n)) return "/totem/svc-sobrancelha.webp";
  if (/navalha|pezinho|acabamento|contorno|risco/.test(n)) return "/totem/svc-navalha.webp";
  if (/lav|hidrat|selag|relax|progress|botox|tratamento|luzes|platin|pigment|tint/.test(n)) return "/totem/svc-lavagem.webp";
  return "/totem/svc-corte.webp";
};
/** Imagem do serviço cadastrada no AppBarber; sem ela (ou se não carregar), o ícone do totem. */
const SvcIcon = ({ name, img, size = "h-12 w-12" }: { name: string; img?: string | null; size?: string }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={img || serviceIcon(name)} alt="" referrerPolicy="no-referrer" onError={(e) => { const el = e.currentTarget; if (!el.src.includes("/totem/svc-")) el.src = serviceIcon(name); }}
    className={`${size} shrink-0 rounded-xl bg-[#0b0b0d] object-cover`} />
);
const DEVICE_KEY = "se_totem_device";
const PERIODS = [
  { id: "manha", label: "Manhã", test: (t: string) => t < "12:00" },
  { id: "tarde", label: "Tarde", test: (t: string) => t >= "12:00" && t < "18:00" },
  { id: "noite", label: "Noite", test: (t: string) => t >= "18:00" },
] as const;
const METHODS: { id: Method; short: string; img: string; imgClass: string; tile: string }[] = [
  { id: "PIX", short: "PIX", img: "/totem/pix.webp", imgClass: "", tile: "bg-teal-950/60 ring-4 ring-teal-400 shadow-[0_0_30px_rgba(45,212,191,0.45)]" },
  { id: "CREDITO", short: "Crédito", img: "/totem/cartao.webp", imgClass: "[filter:hue-rotate(-55deg)_saturate(1.3)]", tile: "bg-blue-950/60 ring-4 ring-blue-500 shadow-[0_0_30px_rgba(59,130,246,0.5)]" },
  { id: "DEBITO", short: "Débito", img: "/totem/cartao.webp", imgClass: "", tile: "bg-violet-950/60 ring-4 ring-violet-500 shadow-[0_0_30px_rgba(139,92,246,0.5)]" },
];
const IDLE_MS = 90_000;
const WARN_S = 15;
/** Sem ninguém usando a tela inicial por este tempo, o totem passa as promoções (tela de descanso). */
const ATTRACT_MS = 40_000;

function Big({ children, onClick, className = "", disabled }: { children: React.ReactNode; onClick?: () => void; className?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`rounded-3xl px-6 py-5 ${className.includes("text-center") ? "" : "text-left"} text-[#ffffff] shadow-lg transition active:scale-[0.98] disabled:opacity-40 ${className}`}>
      {children}
    </button>
  );
}

/** Título em duas cores, como "Selecionar Profissional". */
function Title({ a, b, icon: Icon }: { a: string; b: string; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center">
      <div className="flex items-center gap-4">
        {Icon && <Icon className="h-16 w-16 shrink-0 text-orange-500" strokeWidth={1.7} />}
        <h1 className={`${Icon ? "text-left" : "text-center"} text-[2.6rem] font-black italic leading-[1.05] tracking-tight`}>{a}<br /><span className="bg-gradient-to-r from-orange-400 to-amber-400 bg-clip-text pr-2 text-transparent">{b}</span></h1>
      </div>
      <Swoosh />
    </div>
  );
}

function Swoosh() {
  return <svg viewBox="0 0 300 14" className="mx-auto mt-1 h-3 w-64" aria-hidden><path d="M5,11 Q150,-2 295,9" stroke="#f97316" strokeWidth="4" fill="none" strokeLinecap="round" /></svg>;
}

/** Topo das telas internas: voltar, logo, sair e "Olá, Nome". */
function TopBar({ onBack, onExit, name }: { onBack?: () => void; onExit?: () => void; name?: string }) {
  const btn = "flex h-16 items-center justify-center gap-2 rounded-2xl bg-[#00000080] ring-2 ring-orange-500 shadow-[0_0_18px_rgba(249,115,22,0.3)] active:scale-95";
  return (
    <header className="relative z-10 px-8 pt-5">
      <div className="flex items-center justify-between">
        {onBack ? <button onClick={onBack} aria-label="Voltar" className={`${btn} w-16`}><ArrowLeft className="h-8 w-8" /></button> : <span className="w-16" />}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="Seu Elizes" className="h-24 w-auto drop-shadow-[0_0_20px_rgba(249,115,22,0.35)]" />
        {onExit ? <button onClick={onExit} className={`${btn} px-5 text-lg font-semibold`}><LogOut className="h-6 w-6" /> Sair</button> : <span className="w-16" />}
      </div>
      {name && (
        <div className="mx-auto mt-3 flex w-fit items-center gap-3 rounded-full bg-[#ffffff12] px-8 py-2 text-xl ring-1 ring-[#ffffff26]">
          <User className="h-6 w-6 fill-orange-500 text-orange-500" /> Olá, <b>{name}</b>
        </div>
      )}
    </header>
  );
}

/** Círculo verde com brilho, para sucesso. */
function SuccessMark() {
  return (
    <div className="relative mx-auto flex h-44 w-44 items-center justify-center">
      <div className="absolute inset-0 rounded-full bg-green-500/25 blur-2xl" />
      <div className="relative flex h-40 w-40 items-center justify-center rounded-full bg-gradient-to-b from-green-400 to-green-600 ring-4 ring-green-300/70 shadow-[0_0_50px_rgba(34,197,94,0.6)]">
        <svg viewBox="0 0 24 24" className="h-24 w-24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" stroke="#fff" strokeWidth="3.2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </div>
    </div>
  );
}

function InfoRow({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return <div className="flex items-center gap-5 rounded-3xl bg-gradient-to-b from-[#1f1f24] to-[#121215] px-6 py-4 text-2xl ring-1 ring-orange-500/50"><Icon className="h-10 w-10 shrink-0 text-orange-500" />{children}</div>;
}


/** Barra fixa de confirmação no rodapé. */
function BottomBar({ label, extra, onClick, disabled }: { label: string; extra?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <div className="sticky bottom-0 mt-auto pb-6 pt-6">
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
  const [obs, setObs] = useState("");
  const [obsOpen, setObsOpen] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [pick, setPick] = useState<{ startsAt: string; time: string; professionalId: string; professionalName: string } | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Confirmação dentro do totem (a caixa padrão do navegador é pequena e quebra a tela cheia).
  const [ask, setAsk] = useState<{ text: string; yes: string; onYes: () => void } | null>(null);

  // Página aberta há muito tempo pode estar com a versão antiga do sistema: ao voltar ao início, recarrega
  // (o tablet continua ativado). Assim correções publicadas chegam ao totem sem ninguém mexer.
  const loadedAt = useRef(Date.now());
  const [openToday, setOpenToday] = useState<string[] | null>(null);
  const reset = useCallback(() => {
    if (Date.now() - loadedAt.current > 15 * 60000) { window.location.reload(); return; }
    setScreen((cur) => (cur.s === "pair" ? cur : { s: "home" }));
    setPhone(""); setClient(null); setName(""); setError(null);
    setPro(undefined); setServiceIds([]); setDay(null); setSlots(null); setPick(null); setObs(""); setObsOpen(false); setQuiet(false); setAsk(null);
  }, []);

  // Volta ao início depois de 90 s sem toque (menos durante um pagamento em andamento).
  // Nos últimos 15 s aparece "Ainda está aí?" com contagem; qualquer toque continua de onde parou.
  const [warn, setWarn] = useState<number | null>(null);
  const warnTick = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    let warnAt: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (idle.current) clearTimeout(idle.current);
      if (warnAt) clearTimeout(warnAt);
      if (warnTick.current) clearInterval(warnTick.current);
      setWarn(null);
    };
    const arm = () => {
      clear();
      if (screen.s === "paying" || screen.s === "pair" || screen.s === "home") return;
      if (screen.s === "done") { idle.current = setTimeout(reset, 15_000); return; }
      warnAt = setTimeout(() => {
        setWarn(WARN_S);
        warnTick.current = setInterval(() => setWarn((w) => (w && w > 1 ? w - 1 : w)), 1000);
      }, IDLE_MS - WARN_S * 1000);
      idle.current = setTimeout(() => { clear(); reset(); }, IDLE_MS);
    };
    arm();
    window.addEventListener("pointerdown", arm);
    return () => { window.removeEventListener("pointerdown", arm); clear(); };
  }, [screen, reset]);

  // Tela de descanso: parado no Bem-vindo, passa as promoções cadastradas no painel. Um toque faz o efeito de água
  // e volta ao Bem-vindo. Sem promoções cadastradas, mostra a logo e os serviços com preço (dados do AppBarber).
  const [attract, setAttract] = useState(false);
  const [slides, setSlides] = useState<{ id: string; title: string | null; src: string; video: boolean; durationSec: number }[]>([]);
  const [slideIdx, setSlideIdx] = useState(0);
  // Promoção que está saindo (desliza para a esquerda enquanto a nova entra pela direita).
  const [slidePrev, setSlidePrev] = useState<number | null>(null);
  const [slideTurn, setSlideTurn] = useState(0);
  const [splash, setSplash] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (screen.s !== "home" || attract) return;
    let t: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        // Parado há tempo e com versão antiga aberta: aproveita que ninguém está usando para atualizar.
        if (Date.now() - loadedAt.current > 15 * 60000) { window.location.reload(); return; }
        void slidesAction().then((r) => { if (r.ok) { setSlides(r.data); setSlideIdx(0); setSlidePrev(null); } });
        if (!catalog) void catalogAction().then((r) => { if (r.ok) setCatalog(r.data); });
        setAttract(true);
      }, ATTRACT_MS);
    };
    arm();
    window.addEventListener("pointerdown", arm);
    return () => { clearTimeout(t); window.removeEventListener("pointerdown", arm); };
  }, [screen.s, attract, catalog]);
  const nextSlide = useCallback(() => {
    if (slides.length < 2) return;
    setSlideIdx((i) => { setSlidePrev(i); return (i + 1) % slides.length; });
    setSlideTurn((t) => t + 1);
  }, [slides.length]);
  useEffect(() => {
    if (!attract || splash || slides.length < 2) return;
    const cur = slides[slideIdx % slides.length];
    // Imagem: o tempo escolhido no painel. Vídeo: passa inteiro (troca no fim); este é só um limite de segurança.
    const t = setTimeout(nextSlide, cur.video ? 120_000 : cur.durationSec * 1000);
    return () => clearTimeout(t);
  }, [attract, splash, slides, slideIdx, slideTurn, nextSlide]);
  // Transição líquida: a tela de promoções "vira água" — ondula (filtro de distorção) e abre a partir do dedo,
  // com a borda ondulada, revelando o Bem-vindo por baixo.
  const liqInner = useRef<HTMLDivElement>(null);
  const liqTurb = useRef<SVGFETurbulenceElement>(null);
  const liqDisp = useRef<SVGFEDisplacementMapElement>(null);
  const wake = (e: React.PointerEvent) => {
    if (splash) return;
    const x = e.clientX, y = e.clientY;
    setSplash({ x, y });
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const D = reduce ? 200 : 1100;
    const maxR = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 160;
    const t0 = performance.now();
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / D);
      const ease = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      const r = maxR * ease;
      const freq = 0.006 + 0.014 * p;
      liqTurb.current?.setAttribute("baseFrequency", `${freq.toFixed(4)} ${(freq * 1.7).toFixed(4)}`);
      liqDisp.current?.setAttribute("scale", String(Math.round(10 + 75 * Math.sin(Math.PI * Math.min(1, p * 1.2)))));
      const m = `radial-gradient(circle at ${x}px ${y}px, transparent ${r}px, #000 ${r + 90}px)`;
      const el = liqInner.current;
      if (el) { el.style.setProperty("-webkit-mask-image", m); el.style.setProperty("mask-image", m); }
      if (p < 1) requestAnimationFrame(frame);
      else { setAttract(false); setSplash(null); setScreen({ s: "home" }); }
    };
    requestAnimationFrame(frame);
  };

  // Tela sempre acesa enquanto o totem está aberto. O iPad às vezes recusa ou solta o pedido (principalmente no
  // app instalado pela Tela de Início): então pedimos de novo a cada toque e, se não houver como, tocamos um vídeo
  // preto, mudo e invisível em loop — vídeo tocando impede o aparelho de apagar a tela.
  const keepVideo = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    type Lock = { released?: boolean; release: () => Promise<void>; addEventListener?: (t: "release", f: () => void) => void };
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Lock> } };
    let lock: Lock | null = null;
    const video = () => { const v = keepVideo.current; if (v && v.paused) void v.play().catch(() => { /* precisa de um toque */ }); };
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      if (lock && !lock.released) return;
      if (!nav.wakeLock) { video(); return; }
      nav.wakeLock.request("screen").then((l) => { lock = l; l.addEventListener?.("release", () => { lock = null; }); }).catch(() => video());
    };
    // No app da Tela de Início o iPad pode aceitar o pedido e mesmo assim apagar: o vídeo fica sempre como reforço.
    const onTouch = () => { ask(); video(); };
    ask();
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("pointerdown", onTouch);
    return () => { document.removeEventListener("visibilitychange", ask); window.removeEventListener("pointerdown", onTouch); void lock?.release().catch(() => {}); };
  }, []);

  // Aberto no navegador (fora do app instalado): no primeiro toque pede tela cheia, quando o aparelho permite.
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
    if (standalone) return;
    const go = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => { /* não suportado */ }); };
    window.addEventListener("pointerdown", go, { once: true });
    return () => window.removeEventListener("pointerdown", go);
  }, []);



  // Tablet já ativado: se o navegador perdeu o cookie, reativa com a cópia guardada, sem pedir código.
  const [restoring, setRestoring] = useState(!paired);
  useEffect(() => {
    if (screen.s !== "pair") return;
    let saved: string | null = null;
    try { saved = localStorage.getItem(DEVICE_KEY); } catch { /* navegador sem armazenamento */ }
    if (!saved) { setRestoring(false); return; }
    setRestoring(true);
    restoreAction(saved).then((r) => {
      if (r.ok) { setUnit(r.data.unitName); setError(null); setScreen({ s: "home" }); }
      else { try { localStorage.removeItem(DEVICE_KEY); } catch { /* ignora */ } }
    }).catch(() => undefined).finally(() => setRestoring(false));
  }, [screen.s]);

  function handle<T>(r: KioskResult<T>, ok: (d: T) => void) {
    if (r.ok) { setError(null); ok(r.data); return; }
    if (r.unpaired) setScreen({ s: "pair" });
    setError(r.message || null);
  }
  const go = (sc: Screen) => { setError(null); setScreen(sc); };

  // Instalável como app (PWA): o service worker não guarda cache, só habilita a instalação.
  useEffect(() => { navigator.serviceWorker?.register("/totem-sw.js", { scope: "/" }).catch(() => undefined); }, []);

  const openBooking = () => start(async () => handle(await catalogAction(), (c) => { setCatalog(c); setPro(undefined); setServiceIds([]); go({ s: "services" }); }));
  const afterLookup = (intent: Intent, c: Lookup | null = client) => {
    if (intent === "book") return openBooking();
    if (intent === "pay") return go(c && c.invoices.length === 1 ? { s: "method", invoice: c.invoices[0]! } : { s: "invoices" });
    go({ s: "appts" });
  };
  const lookup = (intent: Intent) => start(async () => handle(await lookupAction(phone), (d) => { setClient(d); afterLookup(intent, d); }));
  const refreshClient = async () => { const r = await lookupAction(phone); if (r.ok) setClient(r.data); };
  const choose = (intent: Intent) => (client ? afterLookup(intent) : go({ s: "phone", intent }));

  const loadDay = (d: string, ids: string[] = serviceIds, keep?: string, proId: string | null = pro?.id ?? null) => {
    setDay(d); setSlots(null); if (!keep) setPick(null);
    start(async () => handle(await slotsAction(ids, d, proId), (rows) => {
      setSlots(rows);
      const times = rows.flatMap((r) => r.slots.map((x) => x.time));
      if (keep) {
        // Mantém o horário escolhido só se ele ainda couber com o serviço novo.
        const r = rows.find((x) => x.slots.some((y) => y.time === keep));
        const y = r?.slots.find((z) => z.time === keep);
        setPick(r && y ? { ...y, professionalId: r.professionalId, professionalName: r.professionalName } : null);
        if (!y) setError(`Com o serviço adicionado, ${keep} não cabe mais. Escolha outro horário.`);
      } else setPeriod(PERIODS.find((p) => times.some(p.test))?.id ?? "manha");
    }));
  };
  const addService = (id: string) => {
    if (!day || serviceIds.includes(id) || serviceIds.length >= 5) return;
    const ids = [...serviceIds, id];
    setServiceIds(ids);
    loadDay(day, ids, pick?.time);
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
    start(async () => handle(await bookAction({ phone, name, serviceIds, professionalId: pick.professionalId, startsAt: pick.startsAt, notes: obs, quiet }), (d) => {
      void refreshClient();
      go({ s: "done", title: "Agendado!", text: `${chosen.map((s) => s.name).join(" + ")} com ${d.professional}, ${dayLong(day!)} às ${pick.time}. Confirmado no sistema da barbearia.`, tone: "ok" });
    }));
  };

  const payBusy = screen.s === "paying" && (["CRIADO", "AGUARDANDO"].includes(screen.view.status) || screen.view.invoiceStatus === "FECHANDO");
  const backTo: Screen | null = (() => {
    switch (screen.s) {
      case "appts": case "services": case "invoices": case "done": return { s: "home" };
      case "pro": return { s: "services" };
      case "datetime": return { s: "pro" };
      case "method": return client && client.invoices.length > 1 ? { s: "invoices" } : { s: "home" };
      default: return null;
    }
  })();

  return (
    <div onContextMenu={(e) => e.preventDefault()}
      className="totem-root relative flex min-h-dvh flex-col overflow-hidden bg-[#0b0b0d] bg-[url(/totem/bg-home.webp)] bg-cover bg-center bg-no-repeat pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-[#ffffff] select-none">
      {/* Fundo mais escuro nas telas internas: textos e horários ficam legíveis por cima da foto. */}
      {screen.s !== "home" && <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#00000059] via-[#000000a6] to-[#000000d9]" />}
      {screen.s !== "home" && screen.s !== "pair" && screen.s !== "phone" && (
        <TopBar name={first} onBack={backTo ? () => go(backTo) : undefined} onExit={screen.s === "paying" && payBusy ? undefined : reset} />
      )}

      <main className={`relative z-10 mx-auto flex w-full flex-1 flex-col gap-5 px-8 pt-6 ${screen.s === "home" || screen.s === "phone" || screen.s === "services" || screen.s === "pro" ? "max-w-3xl landscape:max-w-6xl" : "max-w-3xl landscape:max-w-4xl"}`}>
        {error && <div className="rounded-2xl border border-[#f8717166] bg-[#ef444426] px-5 py-4 text-lg text-[#fecaca]">{error}</div>}

        {screen.s === "pair" && <div className="my-auto">{restoring
          ? <p className="text-center text-2xl text-[#ffffffb3]">Conectando o tablet…</p>
          : <Pair onDone={(u, token) => { try { localStorage.setItem(DEVICE_KEY, token); } catch { /* ignora */ } setUnit(u); setError(null); setScreen({ s: "home" }); }} setError={setError} />}</div>}

        {screen.s === "home" && (
          <div className="my-auto flex flex-col items-center gap-8 pb-4 text-center landscape:flex-row landscape:justify-center landscape:gap-14">
            <div className="flex flex-col items-center gap-6 landscape:gap-5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="Seu Elizes Barbershop Prime" className="h-48 w-auto drop-shadow-[0_6px_24px_rgba(0,0,0,0.7)] landscape:h-40" />
              <div className="flex flex-col items-center gap-3">
                <h1 className="text-7xl font-black uppercase tracking-tight drop-shadow-[0_4px_16px_rgba(0,0,0,0.8)]">Bem-vindo</h1>
                <span className="h-2 w-40 rounded-full bg-orange-500" />
              </div>
            </div>
            <div className="grid w-full max-w-2xl gap-5 landscape:max-w-xl">
              <HomeButton icon={CalendarDays} a="Agendar" b="horário" primary disabled={pending} onClick={() => choose("book")} />
              <HomeButton icon={CalendarCheck} a="Já tenho" b="agendamento" onClick={() => choose("appts")} />
              <HomeButton icon={CreditCard} a="Pagar" b="comanda" onClick={() => choose("pay")} />
            </div>
          </div>
        )}

        {screen.s === "phone" && (
          <div className="my-auto grid w-full justify-items-center gap-6 pb-4 text-center landscape:grid-cols-2 landscape:items-center landscape:gap-x-12">
            <div className="flex w-full flex-col items-center gap-6">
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
            </div>
            <div className="flex w-full flex-col items-center gap-6 landscape:row-span-2">
              <Keypad value={phone} onChange={setPhone} max={11} />
            </div>
            <div className="flex w-full flex-col items-center gap-6">
            <button type="button" onClick={() => lookup(screen.intent)} disabled={pending || phone.length < 10}
              className="flex w-full max-w-lg items-center justify-center gap-3 rounded-[28px] bg-gradient-to-b from-orange-400 to-orange-600 py-5 text-3xl font-black tracking-wide shadow-[0_0_40px_rgba(249,115,22,0.5)] ring-1 ring-orange-300/60 active:scale-[0.99] disabled:opacity-40 disabled:shadow-none">
              {pending ? "CONSULTANDO…" : <>CONTINUAR <ChevronRight className="h-9 w-9" strokeWidth={3} /></>}
            </button>
            <p className="flex items-center gap-3 text-left text-base text-[#ffffffcc]"><Lock className="h-7 w-7 shrink-0" /> Seus dados são protegidos e usados<br />apenas para o seu atendimento.</p>
            </div>
          </div>
        )}

        {screen.s === "appts" && client && (
          <div className="space-y-4 pb-8">
            <Title a="Meus" b="horários" icon={CalendarDays} />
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
                    <Big disabled={pending} onClick={() => start(async () => handle(await checkInAction(phone, a.code), (d) => {
                      void refreshClient();
                      const ph = catalog?.professionals.find((p) => a.professional && p.name.toLowerCase().startsWith(a.professional.toLowerCase().split(" ")[0]!))?.photoUrl ?? null;
                      go({ s: "done", title: "Check-in feito!", text: d.message, tone: "ok", checkin: { pro: a.professional || null, photo: ph, time: a.time } });
                      if (!catalog) void catalogAction().then((r) => { if (r.ok) setCatalog(r.data); });
                    }))} className="bg-emerald-600 text-xl font-bold">
                      Fazer check-in
                    </Big>
                  )}
                  {a.cancelRequested ? (
                    <span className="self-center text-[#ffffff99]">Cancelamento pedido à recepção</span>
                  ) : (
                    <Big disabled={pending} onClick={() => setAsk({ text: `Pedir à recepção o cancelamento do horário de ${a.today ? "hoje" : dayLong(a.date)} às ${a.time}?`, yes: "Sim, pedir cancelamento", onYes: () => start(async () => handle(await cancelRequestAction(phone, a.code, client.firstName), (msg) => { void refreshClient(); go({ s: "done", title: "Pedido enviado", text: msg, tone: "ok" }); })) })} className="border border-[#ffffff33] bg-transparent text-lg">
                      Pedir cancelamento
                    </Big>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {screen.s === "services" && catalog && (
          <>
            <Title a="Selecionar" b="serviço" />
            <p className="-mt-3 text-center text-xl text-[#ffffffb3]">Toque no serviço · dá para adicionar outro na hora de escolher o horário</p>
            <div className="grid gap-4 pb-6 landscape:grid-cols-2">
              {catalog.services.map((s) => (
                <button key={s.id} type="button" disabled={pending} onClick={() => start(async () => {
                  // Profissionais com horário livre HOJE para este serviço, direto do AppBarber.
                  setServiceIds([s.id]); setPro(undefined); setPick(null);
                  const r = await slotsAction([s.id], catalog.days[0]!, null);
                  if (!r.ok && r.unpaired) { setScreen({ s: "pair" }); return; }
                  setOpenToday(r.ok ? r.data.map((x) => x.professionalId) : null);
                  go({ s: "pro" });
                })}
                  className="flex min-h-24 w-full items-center justify-between gap-5 rounded-3xl bg-gradient-to-b from-[#1f1f24] to-[#121215] px-6 py-5 text-left ring-1 ring-[#f9731640] active:scale-[0.99] active:ring-2 active:ring-orange-400 disabled:opacity-60">
                  <SvcIcon name={s.name} img={s.imageUrl} size="h-16 w-16" />
                  <div className="min-w-0 flex-1">
                    <div className="text-2xl font-semibold leading-tight">{s.name}</div>
                    <div className="mt-1 text-xl text-[#ffffffb3]">{s.durationMin} min{s.priceCents > 0 ? <> · <b className="text-emerald-300">{brl(s.priceCents)}</b></> : ""}</div>
                  </div>
                  <ChevronRight className="h-10 w-10 shrink-0 text-orange-400" />
                </button>
              ))}
              {!catalog.services.length && <p className="text-lg text-[#ffffff99]">Nenhum serviço disponível para agendar no tablet. Fale com a recepção.</p>}
            </div>
          </>
        )}

        {screen.s === "pro" && catalog && (() => {
          // Só quem faz o serviço escolhido. Tocou no profissional → vai direto para os horários.
          // Com a consulta de hoje: só quem tem horário livre hoje. Se ela falhou: todos que fazem o serviço.
          const pros = catalog.professionals.filter((p) => openToday ? openToday.includes(p.id) : (!p.serviceIds.length || serviceIds.every((id) => p.serviceIds.includes(id))));
          const pickPro = (p: typeof pros[number] | null) => { setPro(p); go({ s: "datetime" }); loadDay(catalog.days[0]!, serviceIds, undefined, p?.id ?? null); };
          return (
          <>
            <Title a="Selecionar" b="Profissional" icon={Scissors} />
            <p className="-mt-3 text-center text-xl text-[#ffffffb3]">{chosen.map((x) => x.name).join(" + ")} · toque no profissional</p>
            <div className="grid grid-cols-2 gap-5 pb-6 landscape:grid-cols-4">
              {pros.map((p) => <ProCard key={p.id} selected={false} name={p.name} photo={p.photoUrl} onClick={() => pickPro(p)} />)}
              <ProCard selected={false} name="Sem preferência" onClick={() => pickPro(null)} />
            </div>
            {!pros.length && <p className="text-lg text-[#ffffff99]">Nenhum profissional com horário livre hoje para este serviço. Toque em “Sem preferência” para ver os próximos dias.</p>}
            {pending && <p className="text-center text-lg text-[#ffffff99]">Carregando…</p>}
          </>
          );
        })()}

        {screen.s === "datetime" && catalog && client && (() => {
          const cur = ymd(day ?? catalog.days[0]!);
          const pickedPro = pick ? catalog.professionals.find((p) => p.id === pick.professionalId) : null;
          const extras = services.filter((x) => !serviceIds.includes(x.id));
          return (
          <>
            <div className="flex items-center justify-center gap-3 text-3xl font-black italic">
              <CalendarDays className="h-9 w-9 text-orange-500" /> {MONTH_FULL[cur.m - 1]} {cur.y}
            </div>
            <div className="grid grid-cols-7 gap-1 text-center">
              {catalog.days.map((d) => {
                const x = ymd(d); const on = day === d;
                return (
                  <button key={d} type="button" onClick={() => loadDay(d)} disabled={pending} className="flex flex-col items-center gap-2 active:scale-95">
                    <span className="text-lg text-[#ffffff99]">{WEEK_FULL[x.dow]!.slice(0, 3)}</span>
                    <span className={`flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full text-3xl font-bold ${on ? "bg-gradient-to-b from-orange-400 to-orange-600 shadow-[0_0_24px_rgba(249,115,22,0.6)]" : "ring-1 ring-[#ffffff26]"}`}>{x.d}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex justify-center gap-3">
              {PERIODS.map((p) => {
                const n = times.filter((t) => p.test(t.time)).length;
                return (
                  <button key={p.id} type="button" onClick={() => setPeriod(p.id)}
                    className={`rounded-full px-7 py-3 text-xl ${period === p.id ? "bg-[#ffffff] font-semibold text-[#0d0d10]" : "text-[#ffffffaa] ring-1 ring-[#ffffff26]"} ${n ? "" : "opacity-40"}`}>
                    {p.label}{slots ? ` (${n})` : ""}
                  </button>
                );
              })}
            </div>
            {slots === null && <p className="text-center text-xl text-[#ffffff99]">Consultando horários livres…</p>}
            {slots && !periodTimes.length && <p className="text-center text-xl text-[#ffffff99]">{times.length ? "Sem horários neste período. Veja os outros períodos." : "Sem horários livres neste dia. Escolha outro dia."}</p>}
            <div className="grid grid-cols-4 gap-3 landscape:grid-cols-5">
              {periodTimes.map((t) => (
                <button key={t.time} type="button" onClick={() => setPick(t)}
                  className={`rounded-2xl py-5 text-3xl font-semibold active:scale-95 ${pick?.time === t.time ? "bg-orange-500 text-[#ffffff] shadow-[0_0_20px_rgba(249,115,22,0.5)]" : "bg-[#1d1d22f2] ring-1 ring-[#ffffff33]"}`}>{t.time}</button>
              ))}
            </div>

            {pick && (
              <div className="space-y-4 rounded-[28px] bg-[#f4f4f5] p-5 text-[#18181b] shadow-2xl">
                <div className="flex items-center gap-4 border-b border-[#d4d4d8] pb-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo.png" alt="" className="h-14 w-14 rounded-full bg-[#0b0b0d] object-contain p-1" />
                  <div>
                    <div className="text-xl font-bold uppercase leading-tight">{unit ?? "Seu Elizes"}</div>
                    <div className="text-lg text-[#71717a]">{WEEK_FULL[cur.dow]}, {cur.d} {MONTH[cur.m - 1]!.toLowerCase()} {cur.y}</div>
                  </div>
                </div>
                <div className="relative rounded-2xl bg-[#ffffff] p-5 shadow-md">
                  <button type="button" onClick={() => go({ s: "services" })} className="absolute -top-4 right-4 rounded-full bg-orange-100 px-5 py-2 text-lg font-semibold text-orange-700 ring-1 ring-orange-300 active:scale-95">Alterar serviço</button>
                  <div className="flex gap-4">
                    <div className="min-w-0 flex-1 space-y-2">
                      {chosen.map((x) => <div key={x.id} className="flex items-center gap-3 text-2xl font-bold uppercase leading-tight"><SvcIcon name={x.name} img={x.imageUrl} size="h-10 w-10" />{x.name}</div>)}
                      <div className="flex items-center gap-3 text-xl text-[#52525b]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={pickedPro?.photoUrl || "/totem/barbeiro.webp"} alt="" className="h-10 w-10 rounded-full object-cover" referrerPolicy="no-referrer" />
                        {pro ? pick.professionalName : `Sem preferência · ${pick.professionalName}`}
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
                        <span className="text-2xl font-bold text-emerald-600">{brl(totalCents)}</span>
                        <span className="text-xl">{pick.time} - {addMin(pick.time, totalMin)} ({totalMin} min)</span>
                      </div>
                    </div>
                    <div className="flex w-20 shrink-0 flex-col items-center justify-center border-l border-[#e4e4e7] pl-3">
                      <span className="text-5xl font-black">{cur.d}</span><span className="text-xl text-[#71717a]">{MONTH[cur.m - 1]}</span>
                    </div>
                  </div>
                </div>
                {extras.length > 0 && serviceIds.length < 5 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xl font-semibold"><span className="flex h-6 w-6 items-center justify-center rounded-full ring-2 ring-[#18181b] text-base">+</span> Aproveite e adicione</div>
                    <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
                      {extras.map((x) => (
                        <button key={x.id} type="button" disabled={pending} onClick={() => addService(x.id)}
                          className="flex w-60 shrink-0 flex-col gap-2 rounded-2xl bg-[#ffffff] p-4 text-left shadow-md active:scale-95 disabled:opacity-50">
                          <div className="flex items-center gap-3">
                            <SvcIcon name={x.name} img={x.imageUrl} size="h-11 w-11" />
                            <span className="line-clamp-2 flex-1 text-lg font-semibold leading-tight">{x.name}</span>
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-orange-500 text-2xl font-bold text-[#ffffff]">+</span>
                          </div>
                          <span className="text-lg font-bold text-emerald-600">{x.priceCents ? brl(x.priceCents) : `${x.durationMin} min`}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <button type="button" onClick={() => setQuiet((q) => !q)} className="flex w-full items-center justify-between gap-4 rounded-2xl bg-orange-50 px-5 py-4 text-left text-xl text-orange-800 ring-1 ring-orange-300">
                  Não quero conversar durante o atendimento
                  <span className={`flex h-9 w-16 shrink-0 items-center rounded-full p-1 transition ${quiet ? "justify-end bg-orange-500" : "justify-start bg-[#d4d4d8]"}`}><span className="h-7 w-7 rounded-full bg-[#ffffff] shadow" /></span>
                </button>
                <div>
                  <button type="button" onClick={() => setObsOpen((o) => !o)} className="flex w-full items-center justify-between py-2 text-xl">
                    <span>💬 Alguma observação?</span><span className={`transition ${obsOpen ? "rotate-180" : ""}`}>⌄</span>
                  </button>
                  {obsOpen && <textarea value={obs} onChange={(e) => setObs(e.target.value)} maxLength={200} rows={2} placeholder="Ex.: degradê baixo, chego 5 min antes…" className="w-full rounded-2xl bg-[#ffffff] px-4 py-3 text-xl outline-none ring-1 ring-[#d4d4d8] focus:ring-2 focus:ring-orange-400" />}
                </div>
                {!client.known && (
                  <label className="block space-y-2">
                    <span className="text-xl font-semibold">Seu nome</span>
                    <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="w-full rounded-2xl bg-[#ffffff] px-5 py-4 text-2xl outline-none ring-1 ring-[#d4d4d8] focus:ring-2 focus:ring-orange-400" />
                  </label>
                )}
              </div>
            )}
            <BottomBar label={pending && pick ? "AGENDANDO…" : pick ? "CONFIRMAR AGENDAMENTO" : "ESCOLHA UM HORÁRIO"} disabled={!pick || pending || (!client.known && name.trim().length < 2)} onClick={book} />
          </>
          );
        })()}

        {screen.s === "invoices" && client && (
          <div className="space-y-4 pb-8">
            <Title a="Pagar" b="comanda" icon={CreditCard} />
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
          <div className="flex flex-col gap-6 pb-8">
            <Title a="Pagar" b="comanda" icon={CreditCard} />
            <div className="rounded-t-3xl bg-[#f4f4f5] px-6 pb-8 pt-5 text-[#18181b] [clip-path:polygon(0_0,100%_0,100%_100%,97.5%_calc(100%-10px),95%_100%,92.5%_calc(100%-10px),90%_100%,87.5%_calc(100%-10px),85%_100%,82.5%_calc(100%-10px),80%_100%,77.5%_calc(100%-10px),75%_100%,72.5%_calc(100%-10px),70%_100%,67.5%_calc(100%-10px),65%_100%,62.5%_calc(100%-10px),60%_100%,57.5%_calc(100%-10px),55%_100%,52.5%_calc(100%-10px),50%_100%,47.5%_calc(100%-10px),45%_100%,42.5%_calc(100%-10px),40%_100%,37.5%_calc(100%-10px),35%_100%,32.5%_calc(100%-10px),30%_100%,27.5%_calc(100%-10px),25%_100%,22.5%_calc(100%-10px),20%_100%,17.5%_calc(100%-10px),15%_100%,12.5%_calc(100%-10px),10%_100%,7.5%_calc(100%-10px),5%_100%,2.5%_calc(100%-10px),0_100%)]">
              <ul className="divide-y divide-dashed divide-[#a1a1aa]">
                {screen.invoice.items.map((i, k) => (
                  <li key={k} className="flex items-center justify-between gap-4 py-3 text-2xl font-semibold">
                    <span className="flex items-center gap-4"><SvcIcon name={i.description} img={catalog?.services.find((c) => c.name.toLowerCase() === i.description.toLowerCase())?.imageUrl} />{i.quantity > 1 ? `${i.quantity}× ` : ""}{i.description}</span>
                    <span className="shrink-0 font-bold">{brl(i.valueCents)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex items-center justify-center gap-6 rounded-2xl bg-gradient-to-b from-orange-500 to-orange-600 py-4 text-[#ffffff] shadow-lg">
                <span className="text-3xl font-bold">Total:</span><span className="h-12 w-px bg-[#ffffff80]" /><span className="text-5xl font-black">{brl(screen.invoice.totalCents)}</span>
              </div>
            </div>
            <p className="text-center text-2xl font-bold">Escolha a forma de pagamento</p>
            <div className="grid grid-cols-3 gap-4">
              {METHODS.map((m) => (
                <button key={m.id} type="button" disabled={pending}
                  className={`flex flex-col items-center justify-center gap-3 rounded-3xl py-7 text-3xl font-black active:scale-95 disabled:opacity-50 ${m.tile}`}
                  onClick={() => start(async () => handle(await startPaymentAction(phone, screen.invoice.code, m.id), (d) => go({ s: "paying", paymentId: d.paymentId, view: { status: "AGUARDANDO", invoiceStatus: "PENDENTE", amountCents: d.amountCents, method: d.method, message: m.id === "PIX" ? "Leia o QR Code Pix na tela da maquininha." : "Siga as instruções na maquininha." } })))}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.img} alt="" className={`h-20 w-20 object-contain ${m.imgClass}`} />
                  {m.short}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-4 text-xl font-semibold">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/totem/maquininha.webp" alt="" className="h-20 w-auto" />
              <span>{pending ? "Enviando para a maquininha…" : <>Pague na maquininha<br />ao lado</>}</span>
              <svg viewBox="0 0 160 60" className="ml-auto h-14 w-40" aria-hidden><path d="M5,15 C60,55 110,50 150,30" stroke="#f97316" strokeWidth="6" fill="none" strokeLinecap="round" /><path d="M135,18 L152,30 L136,44" stroke="#f97316" strokeWidth="6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </div>
          </div>
        )}

        {screen.s === "paying" && <div className="my-auto"><Paying screen={screen} onCancel={() => start(async () => handle(await cancelPaymentAction(screen.paymentId), (v) => setScreen({ ...screen, view: v })))} onFinish={() => { void refreshClient(); go({ s: "invoices" }); }} onHome={reset} pending={pending} /></div>}

        {screen.s === "done" && (
          <div className="my-auto flex flex-col gap-6 pb-8 text-center">
            {screen.tone === "ok" ? <SuccessMark /> : <AlertTriangle className="mx-auto h-28 w-28 text-amber-400" />}
            <h1 className="text-5xl font-black italic leading-tight">
              {screen.title.split(" ").slice(0, -1).join(" ")} <span className="bg-gradient-to-r from-orange-400 to-amber-400 bg-clip-text pr-2 text-transparent">{screen.title.split(" ").slice(-1)}</span>
            </h1>
            <Swoosh />
            {screen.checkin ? (
              <div className="space-y-4 text-left">
                <div className="flex items-center gap-5 rounded-3xl bg-gradient-to-b from-[#1f1f24] to-[#121215] p-4 ring-1 ring-orange-500/50">
                  <div className="flex h-36 w-36 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#ffffff12] ring-2 ring-orange-500">
                    {screen.checkin.photo
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={screen.checkin.photo} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                      : // eslint-disable-next-line @next/next/no-img-element
                        <img src="/totem/barbeiro.webp" alt="" className="h-full w-full object-cover" />}
                  </div>
                  <div className="text-2xl leading-snug">
                    {screen.checkin.pro && <div className="text-4xl font-black italic">{screen.checkin.pro}</div>}
                    sua chegada foi marcada na agenda.
                  </div>
                </div>
                <InfoRow icon={CalendarDays}>Hoje às <b className="text-3xl italic text-orange-400">{screen.checkin.time}</b></InfoRow>
                <InfoRow icon={Clock}>Aguarde ser chamado.</InfoRow>
              </div>
            ) : (
              <p className="rounded-3xl bg-gradient-to-b from-[#1f1f24] to-[#121215] px-6 py-5 text-2xl ring-1 ring-orange-500/50">{screen.text}</p>
            )}
            <BigOrange onClick={reset}>CONCLUIR</BigOrange>
          </div>
        )}
      </main>
      {screen.s === "home" && <Footer unit={unit} hours={hours} />}
      <video ref={keepVideo} src="/totem/keepawake.mp4" muted playsInline loop preload="auto" aria-hidden className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-[0.01]" />

      {attract && (
        <div onPointerDown={wake} className="totem-attract-in fixed inset-0 z-40 overflow-hidden" style={splash ? { filter: "url(#totem-liquid)" } : undefined}>
          <svg aria-hidden className="absolute h-0 w-0">
            <filter id="totem-liquid" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
              <feTurbulence ref={liqTurb} type="fractalNoise" baseFrequency="0.006 0.01" numOctaves={2} seed={7} result="noise" />
              <feDisplacementMap ref={liqDisp} in="SourceGraphic" in2="noise" scale={0} xChannelSelector="R" yChannelSelector="G" />
            </filter>
          </svg>
          <div ref={liqInner} className="absolute inset-0 bg-[#0b0b0d]">
          {slides.length > 0 ? slides.map((sl, i) => {
            const cur = i === slideIdx % slides.length;
            const out = !cur && i === slidePrev;
            if (!cur && !out) return null;
            const fit = "absolute inset-x-0 top-0 h-[calc(100%-6.5rem-env(safe-area-inset-bottom))] w-full object-contain";
            return (
              // Arte inteira acima da barra "Toque para começar"; as sobras são preenchidas com a mesma arte desfocada.
              // A nova promoção entra pela direita empurrando a anterior para a esquerda.
              <div key={`${sl.id}-${cur ? slideTurn : "out"}`} className={`absolute inset-0 overflow-hidden bg-[#0b0b0d] ${slidePrev === null ? "" : cur ? "totem-slide-in" : "totem-slide-out"}`}>
                {sl.video ? (
                  <>
                    <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-[#1a1a1f] to-[#0b0b0d]" />
                    <video src={sl.src} muted playsInline autoPlay={cur} preload="auto" loop={slides.length < 2}
                      onEnded={cur ? nextSlide : undefined} onError={cur ? nextSlide : undefined} className={fit} />
                  </>
                ) : (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={sl.src} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={sl.src} alt={sl.title ?? "Promoção"} className={`${fit} drop-shadow-[0_10px_40px_rgba(0,0,0,0.6)] ${cur ? "totem-kenburns" : ""}`} />
                  </>
                )}
              </div>
            );
          }) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-10 bg-[url(/totem/bg-home.webp)] bg-cover bg-center px-10 text-center">
              <div aria-hidden className="absolute inset-0 bg-[#000000a6]" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="Seu Elizes" className="totem-kenburns relative h-56 w-auto" />
              <h2 className="relative text-6xl font-black uppercase leading-tight">Agende seu<br /><span className="text-orange-500">horário aqui</span></h2>
              {catalog && catalog.services.length > 0 && (
                <div className="relative grid w-full max-w-3xl grid-cols-2 gap-4 landscape:grid-cols-3">
                  {catalog.services.slice(0, 6).map((sv) => (
                    <div key={sv.id} className="flex items-center gap-4 rounded-2xl bg-[#1c1c20eb] p-4 text-left ring-1 ring-[#ffffff26]">
                      <SvcIcon name={sv.name} img={sv.imageUrl} size="h-14 w-14" />
                      <div className="min-w-0"><div className="truncate text-xl font-bold">{sv.name}</div>{sv.priceCents > 0 && <div className="text-xl font-semibold text-emerald-300">{brl(sv.priceCents)}</div>}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-4 border-t-4 border-orange-500 bg-[#0b0b0de6] py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-3xl font-black uppercase">
            <span className="relative flex h-12 w-12 items-center justify-center">
              <span aria-hidden className="totem-ripple absolute left-[8px] top-[-4px] h-8 w-8 rounded-full border-[3px] border-orange-400" />
              <Pointer className="totem-tap relative h-11 w-11 text-orange-500" strokeWidth={2} />
            </span>
            <span className="totem-blink">Toque para começar</span>
          </div>
          {slides.length > 1 && (
            <div className="absolute inset-x-0 bottom-28 flex justify-center gap-2">
              {slides.map((sl, i) => <span key={sl.id} className={`h-2.5 rounded-full transition-all ${i === slideIdx % slides.length ? "w-8 bg-orange-500" : "w-2.5 bg-[#ffffff66]"}`} />)}
            </div>
          )}
          </div>
        </div>
      )}

      {warn !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000cc] p-8">
          <div className="w-full max-w-lg space-y-6 rounded-[32px] bg-gradient-to-b from-[#26262b] to-[#111114] p-8 text-center ring-2 ring-orange-500 shadow-[0_0_50px_rgba(249,115,22,0.45)]">
            <div className="mx-auto flex h-28 w-28 items-center justify-center rounded-full bg-orange-500 text-6xl font-black shadow-[0_0_30px_rgba(249,115,22,0.6)]">{warn}</div>
            <h2 className="text-4xl font-black italic">Ainda está aí?</h2>
            <p className="text-2xl text-[#ffffffcc]">Toque na tela para continuar. Senão, o totem volta ao início.</p>
            <button type="button" className="w-full rounded-[24px] bg-gradient-to-b from-orange-400 to-orange-600 py-5 text-3xl font-black">CONTINUAR</button>
          </div>
        </div>
      )}

      {ask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000cc] p-8">
          <div className="w-full max-w-lg space-y-6 rounded-[32px] bg-gradient-to-b from-[#26262b] to-[#111114] p-8 text-center ring-2 ring-orange-500">
            <AlertTriangle className="mx-auto h-20 w-20 text-amber-400" />
            <p className="text-3xl font-bold leading-snug">{ask.text}</p>
            <div className="grid gap-4">
              <button type="button" onClick={() => { const f = ask.onYes; setAsk(null); f(); }} className="rounded-[24px] bg-gradient-to-b from-red-500 to-red-700 py-5 text-2xl font-black">{ask.yes}</button>
              <button type="button" onClick={() => setAsk(null)} className="rounded-[24px] py-5 text-2xl font-bold ring-2 ring-[#ffffff4d]">Não, voltar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function HomeButton({ icon: Icon, a, b, primary, onClick, disabled }: { icon: LucideIcon; a: string; b: string; primary?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`relative flex items-center gap-7 overflow-hidden rounded-[22px] px-8 text-left text-[#ffffff] transition active:scale-[0.98] disabled:opacity-60 ${primary
        ? "totem-breathe bg-orange-500 py-9 shadow-[0_10px_40px_rgba(249,115,22,0.45)]"
        : "bg-[#1c1c20eb] py-7 ring-1 ring-[#ffffff26] shadow-[0_8px_30px_rgba(0,0,0,0.5)]"}`}>
      <Icon className={`${primary ? "h-24 w-24" : "h-20 w-20"} shrink-0`} strokeWidth={1.6} />
      <span className="h-20 w-[3px] shrink-0 rounded bg-[#ffffffcc]" />
      <span className={`${primary ? "text-[3.2rem]" : "text-[2.6rem]"} font-black uppercase leading-[1.02] tracking-tight`}>{a}<br />{b}</span>
    </button>
  );
}

/** Barra de status do totem: unidade, hora atual e o convite animado "Toque para começar". */
function Footer({ unit, hours }: { unit: string | null; hours: string | null }) {
  const [now, setNow] = useState("");
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
    tick(); const t = setInterval(tick, 15_000); return () => clearInterval(t);
  }, []);
  const short = unit?.split(/[–-]/).pop()?.trim() ?? "";
  return (
    <footer className="relative z-10 mt-4 border-t-4 border-orange-500 bg-[#0b0b0df2]">
      <div className="mx-auto flex max-w-5xl items-center justify-center gap-4 whitespace-nowrap px-4 py-5 text-lg min-[800px]:gap-6 min-[800px]:text-xl">
        <span className="flex items-center gap-3"><MapPin className="h-8 w-8 shrink-0 fill-orange-500 text-[#0b0b0d]" /><span><b>Unidade:</b> {short || "Seu Elizes"}</span></span>
        <span className="h-10 w-px bg-[#ffffff4d]" />
        <span className="flex items-center gap-3" title={hours ? `Aberto hoje: ${hours}` : undefined}><Clock className="h-8 w-8 shrink-0 text-orange-500" /><span className="text-2xl font-semibold tabular-nums">{now}</span></span>
        <span className="h-10 w-px bg-[#ffffff4d]" />
        <span className="flex items-center gap-3">
          <span className="relative flex h-10 w-10 items-center justify-center">
            <span aria-hidden className="totem-ripple absolute left-[6px] top-[-4px] h-7 w-7 rounded-full border-[3px] border-orange-400" />
            <Pointer className="totem-tap relative h-9 w-9 text-orange-500" strokeWidth={2} />
          </span>
          <span className="totem-blink font-semibold">Toque para começar</span>
        </span>
      </div>
    </footer>
  );
}

function ProCard({ name, photo, selected, onClick }: { name: string; photo?: string | null; selected: boolean; onClick: () => void }) {
  const none = name === "Sem preferência";
  return (
    <button type="button" onClick={onClick}
      className={`relative aspect-[5/4] overflow-hidden rounded-3xl bg-gradient-to-b from-[#2a2a30] to-[#121215] text-center transition active:scale-[0.97] ${selected ? "ring-4 ring-orange-500 shadow-[0_0_34px_rgba(249,115,22,0.6)]" : "ring-2 ring-[#ffffff26]"}`}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt={name} className="absolute inset-0 h-full w-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/totem/barbeiro.webp" alt="" className={`absolute inset-0 h-full w-full object-cover object-top ${none ? "opacity-60 grayscale" : ""}`} />
      )}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#000000e6] to-transparent px-3 pb-3 pt-10">
        <div className="truncate text-2xl font-bold leading-tight">{name}</div>
      </div>
      {selected && <CheckCircle2 className="absolute right-3 top-3 h-12 w-12 fill-orange-500 text-[#ffffff]" />}
    </button>
  );
}

function BigOrange({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className="flex w-full items-center justify-center gap-3 rounded-[28px] bg-gradient-to-b from-orange-400 to-orange-600 py-5 text-3xl font-black tracking-wide shadow-[0_0_40px_rgba(249,115,22,0.5)] ring-1 ring-orange-300/60 active:scale-[0.99] disabled:opacity-40 disabled:shadow-none">
      {children} <ChevronRight className="h-9 w-9" strokeWidth={3} />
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

function Pair({ onDone, setError }: { onDone: (unit: string, token: string) => void; setError: (m: string | null) => void }) {
  const [code, setCode] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="space-y-6 text-center">
      <h1 className="text-3xl font-bold">Ativar este tablet</h1>
      <p className="text-lg text-[#ffffff99]">No painel: Totem de autoatendimento → Gerar código de ativação. Digite o código abaixo (vale 30 minutos).</p>
      <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXXX-XXXXX" autoCapitalize="characters" autoComplete="off"
        className="mx-auto block w-full max-w-md rounded-3xl bg-[#ffffff14] px-6 py-5 text-center text-4xl font-mono tracking-widest outline-none focus:ring-2 focus:ring-orange-400" />
      <Big disabled={pending || code.replace(/[^A-Z0-9]/g, "").length !== 10} className="mx-auto block w-full max-w-md bg-gradient-to-r from-orange-500 to-amber-500 text-center text-2xl font-bold"
        onClick={() => start(async () => { const r = await pairAction(code); if (r.ok) onDone(r.data.unitName, r.data.token); else setError(r.message); })}>
        {pending ? "Ativando…" : "Ativar"}
      </Big>
    </div>
  );
}

function Paying({ screen, onCancel, onFinish, onHome, pending }: { screen: Extract<Screen, { s: "paying" }>; onCancel: () => void; onFinish: () => void; onHome: () => void; pending: boolean }) {
  const v = screen.view;
  const waiting = ["CRIADO", "AGUARDANDO"].includes(v.status);
  const ok = v.status === "APROVADO";
  const closed = ok && v.invoiceStatus === "FECHADA";
  const bad = ["FALHOU", "CANCELADO"].includes(v.status);
  if (ok) {
    return (
      <div className="flex flex-col gap-6 pb-8 text-center">
        <SuccessMark />
        <h1 className="text-5xl font-black italic leading-tight">Pagamento<br /><span className="bg-gradient-to-r from-orange-400 to-amber-400 bg-clip-text pr-2 text-transparent">aprovado!</span></h1>
        <Swoosh />
        <div className="flex items-center gap-5 rounded-3xl bg-gradient-to-b from-[#1f1f24] to-[#121215] px-6 py-5 text-left ring-1 ring-orange-500/50">
          <ReceiptText className="h-16 w-16 shrink-0 text-[#ffffff]" strokeWidth={1.5} />
          <span className="h-16 w-px bg-orange-500/60" />
          <span className="text-3xl font-bold leading-tight">
            {closed ? <>Comanda fechada.<br />Obrigado!</> : v.invoiceStatus === "ERRO" ? <span className="text-2xl">{v.message}</span> : <>Fechando a comanda…<br /><span className="text-xl font-normal text-[#ffffffaa]">{v.message}</span></>}
          </span>
        </div>
        <BigOrange onClick={onHome}>CONCLUIR</BigOrange>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6 pb-8 text-center">
      <div className="flex items-center justify-center gap-4">
        {bad ? <XCircle className="h-16 w-16 text-red-400" /> : <Pos className="h-16 w-16 text-orange-500" strokeWidth={1.7} />}
        <h1 className="text-left text-[2.6rem] font-black italic leading-[1.05]">
          {waiting ? <>Siga as instruções<br /><span className="bg-gradient-to-r from-orange-400 to-amber-400 bg-clip-text pr-2 text-transparent">na maquininha</span></> : bad ? <>Pagamento<br /><span className="text-red-400">{v.status === "CANCELADO" ? "cancelado" : "não aprovado"}</span></> : <>Pagamento<br /><span className="text-amber-400">em verificação</span></>}
        </h1>
      </div>
      <Swoosh />
      <div className="relative mx-auto flex h-80 w-80 items-center justify-center">
        <div className={`absolute inset-4 rounded-full ring-[6px] ${bad ? "ring-red-500/60" : "ring-orange-500 shadow-[0_0_50px_rgba(249,115,22,0.55)]"} ${waiting ? "animate-pulse" : ""}`} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/totem/maquininha.webp" alt="Maquininha" className={`relative w-80 drop-shadow-[0_12px_30px_rgba(0,0,0,0.7)] ${bad ? "grayscale" : ""}`} />
      </div>
      <div className="mx-auto w-full max-w-md rounded-[28px] bg-[#00000080] py-4 text-5xl font-black ring-2 ring-orange-500 shadow-[0_0_28px_rgba(249,115,22,0.35)]">{brl(v.amountCents)}</div>
      <p className="text-xl text-[#ffffffcc]">{waiting ? (v.method === "PIX" ? "A maquininha mostra o QR Code. Pague pelo app do seu banco." : "Aproxime ou insira o cartão na maquininha.") : v.message}</p>
      {waiting && <button type="button" disabled={pending} onClick={onCancel} className="mx-auto text-2xl font-semibold underline underline-offset-4 disabled:opacity-40">Cancelar</button>}
      {!waiting && <BigOrange onClick={onFinish}>VOLTAR</BigOrange>}
    </div>
  );
}
