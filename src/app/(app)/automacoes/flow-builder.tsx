"use client";
import { useState } from "react";
import { ArrowDown, Trash2, ChevronUp, ChevronDown, Zap } from "lucide-react";

type Opt = { id: string; name: string };
type Action = { type: string; body?: string; template?: string; agentId?: string; tagId?: string; userId?: string; motivo?: string; unitId?: string };
type TriggerMeta = Record<string, { label: string; help: string; config?: { key: string; label: string; type: "number" | "text" }[] }>;

const field = "w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white focus:border-brand-500 focus:outline-none";

export function FlowBuilder(props: {
  triggers: TriggerMeta; actions: Record<string, string>;
  agents: Opt[]; tags: Opt[]; users: Opt[]; units: Opt[];
  initial?: { trigger: string; triggerConfig: Record<string, unknown>; actions: Action[] };
}) {
  const [trigger, setTrigger] = useState(props.initial?.trigger ?? "NOVA_MENSAGEM");
  const [cfg, setCfg] = useState<Record<string, unknown>>(props.initial?.triggerConfig ?? {});
  const [list, setList] = useState<Action[]>(props.initial?.actions ?? []);
  const t = props.triggers[trigger];
  const upd = (i: number, patch: Partial<Action>) => setList((l) => l.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const move = (i: number, d: number) => setList((l) => { const c = [...l]; const [x] = c.splice(i, 1); c.splice(i + d, 0, x); return c; });

  return (
    <div className="space-y-2">
      <input type="hidden" name="trigger" value={trigger} />
      <input type="hidden" name="triggerConfig" value={JSON.stringify(cfg)} />
      <input type="hidden" name="actions" value={JSON.stringify(list)} />

      <div className="rounded-2xl border border-brand-500/50 bg-brand-500/10 p-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-brand-300"><Zap className="h-4 w-4" /> Gatilho</div>
        <select className={field} value={trigger} onChange={(e) => { setTrigger(e.target.value); setCfg({}); }}>
          {Object.entries(props.triggers).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <p className="mt-1 text-xs text-ink-400">{t.help}</p>
        {t.config?.map((c) => (
          <label key={c.key} className="mt-2 block text-xs text-ink-300">{c.label}
            <input className={field} type={c.type} value={String(cfg[c.key] ?? "")} onChange={(e) => setCfg({ ...cfg, [c.key]: c.type === "number" ? Number(e.target.value) : e.target.value })} />
          </label>
        ))}
      </div>

      {list.map((a, i) => (
        <div key={i}>
          <div className="flex justify-center py-1 text-ink-600"><ArrowDown className="h-4 w-4" /></div>
          <div className="rounded-2xl border border-ink-700 bg-ink-800 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-ink-300">{i + 1}. {props.actions[a.type]}</span>
              <div className="flex gap-1 text-ink-400">
                <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="disabled:opacity-30"><ChevronUp className="h-4 w-4" /></button>
                <button type="button" disabled={i === list.length - 1} onClick={() => move(i, 1)} className="disabled:opacity-30"><ChevronDown className="h-4 w-4" /></button>
                <button type="button" onClick={() => setList(list.filter((_, j) => j !== i))} className="text-red-300"><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
            {a.type === "ENVIAR_MENSAGEM" && (
              <div className="space-y-2">
                <textarea className={`${field} min-h-20`} placeholder="Texto (use {{nome}})" value={a.body ?? ""} onChange={(e) => upd(i, { body: e.target.value })} />
                <input className={field} placeholder="Modelo aprovado na Meta (obrigatório fora da janela de 24h)" value={a.template ?? ""} onChange={(e) => upd(i, { template: e.target.value })} />
              </div>
            )}
            {(a.type === "ACIONAR_AGENTE" || a.type === "INICIAR_RECUPERACAO") && (
              <select className={field} value={a.agentId ?? ""} onChange={(e) => upd(i, { agentId: e.target.value })}>
                <option value="">{a.type === "INICIAR_RECUPERACAO" ? "Agente de recuperação ativo" : "Escolha o agente"}</option>
                {props.agents.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            )}
            {a.type === "ADICIONAR_ETIQUETA" && (
              <select className={field} value={a.tagId ?? ""} onChange={(e) => upd(i, { tagId: e.target.value })}>
                <option value="">Escolha a etiqueta</option>{props.tags.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            )}
            {a.type === "TRANSFERIR" && (
              <div className="grid gap-2 sm:grid-cols-2">
                <select className={field} value={a.userId ?? ""} onChange={(e) => upd(i, { userId: e.target.value })}>
                  <option value="">Fila de atendimento</option>{props.users.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                <input className={field} placeholder="Motivo" value={a.motivo ?? ""} onChange={(e) => upd(i, { motivo: e.target.value })} />
              </div>
            )}
            {a.type === "REGISTRAR_CLIENTE" && (
              <select className={field} value={a.unitId ?? ""} onChange={(e) => upd(i, { unitId: e.target.value })}>
                <option value="">Unidade do número que recebeu</option>{props.units.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            )}
          </div>
        </div>
      ))}

      <div className="flex justify-center py-1 text-ink-600"><ArrowDown className="h-4 w-4" /></div>
      <div className="flex flex-wrap justify-center gap-1.5">
        {Object.entries(props.actions).map(([k, v]) => (
          <button type="button" key={k} onClick={() => setList([...list, { type: k }])} className="rounded-full border border-dashed border-ink-600 px-3 py-1 text-xs text-ink-300 hover:border-brand-500 hover:text-white">+ {v}</button>
        ))}
      </div>
    </div>
  );
}
