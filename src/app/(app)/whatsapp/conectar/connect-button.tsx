"use client";
// Botão oficial "Conectar WhatsApp" — abre o Cadastro incorporado da Meta (Facebook Login for Business).
// O SDK oficial é carregado de connect.facebook.net. Nenhum token passa pelo navegador:
// a Meta devolve um código de uso único que é enviado ao nosso servidor.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";

type FBLoginResponse = { authResponse?: { code?: string } | null; status?: string };
type FBType = {
  init: (o: Record<string, unknown>) => void;
  login: (cb: (r: FBLoginResponse) => void, o: Record<string, unknown>) => void;
};
declare global { interface Window { FB?: FBType; fbAsyncInit?: () => void } }

type Session = { event: string; phone_number_id?: string; waba_id?: string; messaging_account_ids?: string[]; business_id?: string; is_on_biz_app?: boolean };
type Unit = { id: string; name: string };
type Msg = { tone: "ok" | "err" | "info"; text: string };

export function ConnectButton({ appId, configId, version, units, ready }: { appId?: string; configId?: string; version: string; units: Unit[]; ready: boolean }) {
  const router = useRouter();
  const [sdk, setSdk] = useState<"loading" | "ok" | "fail">("loading");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [unitId, setUnitId] = useState(units[0]?.id ?? "");
  const [label, setLabel] = useState("");
  const [mode, setMode] = useState<"coexistencia" | "novo">("coexistencia");
  const [authorized, setAuthorized] = useState(false);
  const session = useRef<Session | null>(null);

  useEffect(() => {
    if (!ready || !appId) return;
    const init = () => { window.FB!.init({ appId, autoLogAppEvents: true, xfbml: true, version }); setSdk("ok"); };
    if (window.FB) { init(); return; }
    window.fbAsyncInit = init;
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/en_US/sdk.js";
    s.async = true; s.defer = true; s.crossOrigin = "anonymous";
    s.onerror = () => setSdk("fail");
    document.body.appendChild(s);
  }, [ready, appId, version]);

  // Eventos da janela da Meta (somente de facebook.com).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      let host = "";
      try { host = new URL(event.origin).hostname; } catch { return; }
      if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return;
      let data: { type?: string; event?: string; data?: Record<string, unknown> };
      try { data = typeof event.data === "string" ? JSON.parse(event.data) : event.data; } catch { return; }
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
      const ev = data.event ?? "";
      if (ev.startsWith("FINISH")) {
        session.current = { event: ev, ...(data.data as Omit<Session, "event">) };
      } else if (ev === "CANCEL" || ev === "ERROR") {
        const d = data.data ?? {};
        void fetch("/api/whatsapp/embedded-signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: ev === "ERROR" ? "error" : "cancel", detail: d }) });
        setMsg(ev === "ERROR"
          ? { tone: "err", text: `A Meta informou um erro: ${String(d.error_message ?? "sem detalhes")}${d.error_code ? ` (código ${String(d.error_code)})` : ""}. Nada foi alterado.` }
          : { tone: "info", text: `Conexão cancelada${d.current_step ? ` na etapa “${String(d.current_step)}”` : ""}. Nada foi alterado.` });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  async function finish(code: string) {
    // A janela envia os IDs por postMessage um pouco antes/depois do callback.
    for (let i = 0; i < 20 && !session.current; i++) await new Promise((r) => setTimeout(r, 150));
    if (!session.current) {
      setMsg({ tone: "err", text: "A Meta não enviou os dados do número (evento FINISH). Nada foi gravado; tente novamente." });
      return;
    }
    const res = await fetch("/api/whatsapp/embedded-signup", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "finish", code, unitId: unitId || null, label: label || undefined, coexistenceAuthorized: mode === "coexistencia" && authorized, session: session.current }),
    });
    const r = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; status?: string; coexistence?: boolean; needsRegistration?: boolean; display?: string; traceId?: string };
    if (!r.ok) { setMsg({ tone: "err", text: `${r.error ?? "Falha ao concluir a conexão."}${r.traceId ? ` (Meta trace ${r.traceId})` : ""}` }); return; }
    setMsg({
      tone: r.status === "CONECTADO" ? "ok" : "info",
      text: r.status === "CONECTADO"
        ? `Número ${r.display ?? ""} conectado e confirmado pela Meta${r.coexistence ? " — coexistência ativa: o app no celular continua funcionando" : ""}.`
        : r.needsRegistration ? "Conta e número recebidos. Falta registrar o número na Cloud API (informe o PIN de 6 dígitos abaixo)." : `Status retornado: ${r.status}. Veja os detalhes abaixo.`,
    });
    router.refresh();
  }

  function launch() {
    if (!window.FB || !configId) return;
    if (mode === "coexistencia" && !authorized) { setMsg({ tone: "err", text: "Marque a autorização para usar o número do app WhatsApp Business." }); return; }
    session.current = null;
    setMsg(null);
    setBusy(true);
    const extras: Record<string, unknown> = { setup: {}, version: "v5" };
    // Sem autorização de coexistência, desligamos explicitamente esse recurso (o padrão da v5 é ligado).
    if (mode === "novo") extras.features = [{ name: "whatsapp_business_app_onboarding", enabled: false }];
    window.FB.login((response) => {
      const code = response.authResponse?.code;
      if (!code) { setBusy(false); setMsg((m) => m ?? { tone: "info", text: "Janela da Meta fechada sem concluir. Nada foi alterado." }); return; }
      finish(code).catch((e) => setMsg({ tone: "err", text: (e as Error).message })).finally(() => setBusy(false));
    }, { config_id: configId, response_type: "code", override_default_response_type: true, extras });
  }

  const disabled = !ready || sdk !== "ok" || busy;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-ink-300">Unidade que vai atender por este número</span>
          <select value={unitId} onChange={(e) => setUnitId(e.target.value)} className="w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white">
            <option value="">Geral (todas as unidades)</option>
            {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-ink-300">Nome interno (opcional)</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="Ex.: Recepção Aquiraz" className="w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white" />
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs font-medium text-ink-300">Qual número será conectado?</legend>
        <label className="flex cursor-pointer gap-3 rounded-xl border border-ink-600 p-3 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-500/5">
          <input type="radio" name="mode" checked={mode === "coexistencia"} onChange={() => setMode("coexistencia")} className="mt-1 accent-orange-500" />
          <span><b className="text-white">O número que já uso no app WhatsApp Business</b> (coexistência)<br />
            <span className="text-xs text-ink-400">O celular continua funcionando. A Meta verifica a elegibilidade dentro da janela e pede a leitura de um QR Code <i>no próprio app</i>.</span></span>
        </label>
        <label className="flex cursor-pointer gap-3 rounded-xl border border-ink-600 p-3 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-500/5">
          <input type="radio" name="mode" checked={mode === "novo"} onChange={() => setMode("novo")} className="mt-1 accent-orange-500" />
          <span><b className="text-white">Um número novo, só para a API</b><br />
            <span className="text-xs text-ink-400">Número que não está em nenhum app WhatsApp. Depois será registrado com um PIN de 6 dígitos.</span></span>
        </label>
      </fieldset>

      {mode === "coexistencia" && (
        <label className="flex gap-3 rounded-xl border border-yellow-500/40 bg-yellow-500/10 p-3 text-xs text-yellow-200">
          <input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} className="mt-0.5 accent-orange-500" />
          <span>
            Sou o responsável por este número e <b>autorizo</b> conectá-lo à plataforma pela Meta. Entendo que: as conversas passam a ser recebidas também aqui;
            a Meta pode pedir para compartilhar o histórico (posso recusar no celular); aparelhos complementares (WhatsApp Web/Windows/WearOS) podem ser
            desvinculados; grupos, listas de transmissão, mensagens temporárias e de visualização única não funcionam pela API.
          </span>
        </label>
      )}

      <button onClick={launch} disabled={disabled}
        className="inline-flex items-center gap-2 rounded-xl bg-brand-500 px-5 py-3 text-sm font-bold text-black shadow-sm transition hover:bg-brand-400 disabled:cursor-not-allowed disabled:opacity-50">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
        Conectar WhatsApp Oficial
      </button>
      {!ready && <p className="text-xs text-ink-400">Botão bloqueado até a configuração da Meta ficar completa (veja “O que falta”).</p>}
      {ready && sdk === "loading" && <p className="text-xs text-ink-400">Carregando o SDK oficial da Meta…</p>}
      {ready && sdk === "fail" && <p className="text-xs text-red-300">Não foi possível carregar o SDK da Meta (connect.facebook.net). Verifique bloqueadores de anúncios ou a rede.</p>}
      {msg && (
        <div className={msg.tone === "ok" ? "rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200" : msg.tone === "err" ? "rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200" : "rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-3 text-sm text-sky-200"}>
          {msg.text}
        </div>
      )}
    </div>
  );
}
