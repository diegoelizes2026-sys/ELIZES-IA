"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { sendAction } from "./actions";

export function Composer({ conversationId, quickReplies, disabled, reason }: {
  conversationId: string; quickReplies: { shortcut: string; title: string; body: string }[]; disabled: boolean; reason?: string;
}) {
  const [state, action, pending] = useActionState(sendAction, null);
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (state?.ok) setText(""); }, [state]);
  const matches = text.startsWith("/") ? quickReplies.filter((q) => q.shortcut.startsWith(text.split(/\s/)[0].toLowerCase())) : [];
  return (
    <form action={action} className="border-t border-ink-700 p-3">
      <input type="hidden" name="id" value={conversationId} />
      {disabled && <p className="mb-2 text-xs text-brand-300">{reason}</p>}
      {matches.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {matches.slice(0, 6).map((q) => (
            <button type="button" key={q.shortcut} onClick={() => { setText(q.body); ref.current?.focus(); }}
              className="rounded-lg border border-ink-600 bg-ink-800 px-2 py-1 text-xs text-ink-300 hover:border-brand-500">
              <span className="text-brand-400">{q.shortcut}</span> {q.title}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2">
        <textarea
          ref={ref} name="body" value={text} onChange={(e) => setText(e.target.value)} disabled={disabled} rows={2}
          placeholder={disabled ? "" : "Escreva a mensagem… (digite / para respostas rápidas)"}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
          className="min-h-11 flex-1 resize-none rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-50"
        />
        <button disabled={disabled || pending || !text.trim()} className="rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-black disabled:opacity-40">
          {pending ? "…" : "Enviar"}
        </button>
      </div>
      {state && !state.ok && <p className="mt-1 text-xs text-red-300">{state.message}</p>}
    </form>
  );
}
