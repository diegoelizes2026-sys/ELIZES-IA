"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import clsx from "clsx";
import {
  LayoutDashboard, CalendarDays, Users, Scissors, UserRound, Building2, HeartHandshake, Megaphone, Workflow,
  MessageCircle, Wallet, FileBarChart, Plug, ShieldCheck, ScrollText, Menu, X, LogOut, KeyRound, Bot, Smartphone, UserCog, Link2, Send, SlidersHorizontal, Tablet,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: string; badge?: number; group?: string };
const ICONS = { LayoutDashboard, CalendarDays, Users, Scissors, UserRound, Building2, HeartHandshake, Megaphone, Workflow, MessageCircle, Wallet, FileBarChart, Plug, ShieldCheck, ScrollText, KeyRound, Bot, Smartphone, UserCog, Link2, Send, SlidersHorizontal, Tablet };

export function Shell({ items, user, logout, children }: { items: NavItem[]; user: { name: string; role: string }; logout: () => Promise<void>; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const nav = (
    <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-3 scroll-thin">
      {items.map((it, idx) => {
        const Icon = ICONS[it.icon as keyof typeof ICONS] ?? LayoutDashboard;
        // O item com o caminho mais específico vence (ex.: /whatsapp/conectar x /whatsapp).
        const match = (h: string) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`));
        const best = items.filter((x) => match(x.href)).sort((a, b) => b.href.length - a.href.length)[0];
        const active = best?.href === it.href;
        const heading = it.group && it.group !== items[idx - 1]?.group ? it.group : null;
        return (
          <div key={it.href}>
          {heading && <div className={clsx("px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-500", idx > 0 && "mt-3")}>{heading}</div>}
          <Link href={it.href} onClick={() => setOpen(false)}
            className={clsx("flex items-center gap-3 rounded-xl px-3 py-1.5 text-sm transition",
              active ? "bg-brand-500/15 text-brand-300" : "text-ink-300 hover:bg-ink-800 hover:text-white")}>
            <Icon size={18} className={active ? "text-brand-400" : "text-ink-400"} />
            <span className="flex-1">{it.label}</span>
            {!!it.badge && <span className="rounded-full bg-brand-500 px-1.5 text-[11px] font-bold text-black">{it.badge}</span>}
          </Link>
          </div>
        );
      })}
    </nav>
  );
  const brand = (
    <div className="px-5 pt-5">
      <Link href="/" onClick={() => setOpen(false)} className="block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="Barbershop Seu Elizes Prime" width={508} height={282} className="mx-auto h-auto w-32" />
      </Link>
      <p className="mt-2 text-center text-[11px] font-semibold tracking-[0.2em] text-brand-400">PAINEL IA</p>
    </div>
  );
  const footer = (
    <div className="border-t border-ink-800 p-3">
      <div className="px-2 pb-2 text-xs">
        <div className="truncate font-medium text-white">{user.name}</div>
        <div className="text-ink-400">{user.role}</div>
      </div>
      <div className="flex gap-1">
        <Link href="/conta" className="flex flex-1 items-center gap-2 rounded-xl px-2 py-1.5 text-xs text-ink-300 hover:bg-ink-800"><KeyRound size={14} /> Minha conta</Link>
        <form action={logout}><button className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-xs text-ink-300 hover:bg-ink-800"><LogOut size={14} /> Sair</button></form>
      </div>
    </div>
  );
  return (
    <div className="flex min-h-screen">
      <aside className="theme-dark sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-ink-800 bg-ink-900 lg:flex">{brand}{nav}{footer}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/70" onClick={() => setOpen(false)} />
          <aside className="theme-dark absolute inset-y-0 left-0 flex w-72 flex-col bg-ink-900">
            <button className="absolute right-3 top-4 text-ink-300" onClick={() => setOpen(false)} aria-label="Fechar menu"><X /></button>
            {brand}{nav}{footer}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-ink-800 bg-ink-900/90 px-4 py-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Abrir menu" className="text-white"><Menu /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Seu Elizes" width={508} height={282} className="h-9 w-auto rounded-lg bg-[#17171a] px-2 py-0.5" />
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
