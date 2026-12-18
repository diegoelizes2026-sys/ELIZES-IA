import clsx from "clsx";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function Card({ className, children, title, action, subtitle }: { className?: string; children: ReactNode; title?: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <section className={clsx("rounded-2xl border border-ink-700 bg-ink-850 p-4 sm:p-5", className)}>
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && <h2 className="text-sm font-semibold text-white">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-400">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-400">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, accent, icon }: { label: string; value: ReactNode; hint?: ReactNode; accent?: boolean; icon?: ReactNode }) {
  return (
    <div className={clsx("rounded-2xl border p-4", accent ? "border-brand-500/40 bg-gradient-to-br from-brand-500/15 to-ink-850" : "border-ink-700 bg-ink-850")}>
      <div className="flex items-start justify-between gap-2 text-[13px] font-medium leading-tight text-ink-300">
        <span className="min-w-0">{label}</span>
        {icon && <span className="shrink-0 text-brand-400">{icon}</span>}
      </div>
      <div className="mt-2 text-2xl font-bold text-white tabular-nums">{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-400">{hint}</div>}
    </div>
  );
}

const btn = {
  primary: "bg-brand-500 text-black hover:bg-brand-400 font-semibold",
  secondary: "border border-ink-600 bg-ink-800 text-white hover:border-brand-500/60",
  ghost: "text-ink-300 hover:bg-ink-800 hover:text-white",
  danger: "border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20",
};
export type BtnVariant = keyof typeof btn;

export function Button({ variant = "primary", className, ...p }: ComponentProps<"button"> & { variant?: BtnVariant }) {
  return <button {...p} className={clsx("inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm transition disabled:opacity-50", btn[variant], className)} />;
}

export function LinkButton({ variant = "primary", className, ...p }: ComponentProps<typeof Link> & { variant?: BtnVariant }) {
  return <Link {...p} className={clsx("inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm transition", btn[variant], className)} />;
}

const field = "w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500";

export function Input(p: ComponentProps<"input">) { return <input {...p} className={clsx(field, p.className)} />; }
export function Select(p: ComponentProps<"select">) { return <select {...p} className={clsx(field, p.className)} />; }
export function Textarea(p: ComponentProps<"textarea">) { return <textarea {...p} className={clsx(field, "min-h-24", p.className)} />; }

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={clsx("block", className)}>
      <span className="mb-1 block text-xs font-medium text-ink-300">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-400">{hint}</span>}
    </label>
  );
}

const badgeColors = {
  orange: "bg-brand-500/15 text-brand-300 border-brand-500/30",
  green: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  red: "bg-red-500/15 text-red-300 border-red-500/30",
  blue: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  gray: "bg-ink-700 text-ink-300 border-ink-600",
  yellow: "bg-yellow-500/15 text-yellow-200 border-yellow-500/30",
};
export type BadgeColor = keyof typeof badgeColors;
export function Badge({ color = "gray", children }: { color?: BadgeColor; children: ReactNode }) {
  return <span className={clsx("inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium", badgeColors[color])}>{children}</span>;
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: string }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div className="scroll-thin -mx-4 overflow-x-auto sm:mx-0">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead>
          <tr className="border-b border-ink-700 text-xs uppercase tracking-wide text-ink-400">
            {head.map((h, i) => <th key={i} className="px-3 py-2 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-800">{children}</tbody>
      </table>
      {!hasRows && <p className="py-8 text-center text-sm text-ink-400">{empty ?? "Nenhum registro encontrado."}</p>}
    </div>
  );
}
export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={clsx("px-3 py-2.5 align-middle text-ink-300", className)}>{children}</td>;
}

export function Alert({ color = "orange", children, title }: { color?: "orange" | "red" | "green" | "blue"; children: ReactNode; title?: string }) {
  const c = { orange: "border-brand-500/40 bg-brand-500/10 text-brand-100", red: "border-red-500/40 bg-red-500/10 text-red-200", green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200", blue: "border-sky-500/40 bg-sky-500/10 text-sky-200" }[color];
  return (
    <div className={clsx("rounded-xl border px-4 py-3 text-sm", c)}>
      {title && <div className="mb-0.5 font-semibold">{title}</div>}
      {children}
    </div>
  );
}

export const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);

const STATUS_TEXT: Record<string, string> = {
  NAO_CONFIGURADA: "Não configurado", OK: "Conectado", ERRO: "Com erro", CONECTADO: "Conectado", DESCONECTADO: "Desconectado", PENDENTE: "Pendente",
  PENDENTE_REGISTRO: "Falta registrar", DESATIVADO: "Desativado", APPROVED: "Aprovado", REJECTED: "Rejeitado", PENDING: "Em análise",
  RETORNOU: "Retornou", aceita: "Aceita pela Meta", pendente: "Enviando", enviada: "Enviada", entregue: "Entregue", lida: "Lida", falhou: "Falhou", FALHOU: "Falhou", ENVIADA: "Enviada", ENVIADO: "Enviado", ok: "OK", erro: "Erro",
};
/** Texto amigável para códigos de status (ex.: NAO_CONFIGURADA → Não configurado). */
export function statusText(s: string | null | undefined) {
  if (!s) return "";
  if (STATUS_TEXT[s]) return STATUS_TEXT[s];
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}
