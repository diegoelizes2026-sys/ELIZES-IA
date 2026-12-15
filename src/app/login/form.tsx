"use client";
import { useActionState } from "react";
import { login } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, null);
  const field = "w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2.5 text-sm text-white focus:border-brand-500 focus:outline-none";
  return (
    <form action={action} className="space-y-4">
      <label className="block"><span className="mb-1 block text-xs text-ink-300">E-mail</span><input name="email" type="email" required autoComplete="username" className={field} /></label>
      <label className="block"><span className="mb-1 block text-xs text-ink-300">Senha</span><input name="password" type="password" required autoComplete="current-password" className={field} /></label>
      {state?.error && <p className="text-sm text-red-300">{state.error}</p>}
      <button disabled={pending} className="w-full rounded-xl bg-brand-500 py-2.5 text-sm font-bold text-black hover:bg-brand-400 disabled:opacity-60">{pending ? "Entrando…" : "Entrar"}</button>
    </form>
  );
}
