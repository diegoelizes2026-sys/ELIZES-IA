"use client";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import clsx from "clsx";
import type { ActionState } from "@/lib/action";

function Submit({ label, variant, confirm }: { label: string; variant: "primary" | "secondary" | "danger"; confirm?: string }) {
  const { pending } = useFormStatus();
  const cls = {
    primary: "bg-brand-500 text-black hover:bg-brand-400 font-semibold",
    secondary: "border border-ink-600 bg-ink-800 text-white hover:border-brand-500/60",
    danger: "border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20",
  }[variant];
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}
      className={clsx("inline-flex items-center justify-center rounded-xl px-3.5 py-2 text-sm transition disabled:opacity-50", cls)}
    >
      {pending ? "Processando…" : label}
    </button>
  );
}

export function ActionForm({
  action, children, submitLabel = "Salvar", variant = "primary", className, inline, resetOnSuccess, confirm,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  children?: ReactNode; submitLabel?: string; variant?: "primary" | "secondary" | "danger";
  className?: string; inline?: boolean; resetOnSuccess?: boolean; confirm?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok && resetOnSuccess) ref.current?.reset(); }, [state, resetOnSuccess]);
  return (
    <form ref={ref} action={formAction} className={clsx(inline ? "flex flex-wrap items-end gap-2" : "space-y-3", className)}>
      {children}
      <div className={clsx("flex flex-wrap items-center gap-3", !inline && "pt-1")}>
        <Submit label={submitLabel} variant={variant} confirm={confirm} />
        {state?.message && (
          <span className={clsx("text-sm", state.ok ? "text-emerald-300" : "text-red-300")} role="status">{state.message}</span>
        )}
      </div>
    </form>
  );
}
