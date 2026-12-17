"use client";
import { useActionState } from "react";
import { testAgentAction } from "../actions";

export function TestConsole({ agentId }: { agentId: string }) {
  const [state, action, pending] = useActionState(testAgentAction, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={agentId} />
      <textarea name="text" rows={3} placeholder="Ex.: Tem horário amanhã à tarde para corte?" className="w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white focus:border-brand-500 focus:outline-none" />
      <button disabled={pending} className="rounded-xl bg-brand-500 px-3.5 py-2 text-sm font-semibold text-black disabled:opacity-50">{pending ? "Consultando a IA…" : "Testar resposta"}</button>
      {state && <div className={`whitespace-pre-wrap rounded-xl border px-3 py-2 text-sm ${state.ok ? "border-brand-500/40 bg-brand-500/10 text-white" : "border-red-500/40 bg-red-500/10 text-red-200"}`}>{state.message}</div>}
      <p className="text-xs text-ink-400">O teste usa a API real da OpenAI e só as ferramentas de consulta (não cria agendamentos nem envia WhatsApp).</p>
    </form>
  );
}
