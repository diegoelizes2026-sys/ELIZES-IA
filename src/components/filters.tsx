"use client";
import { useRouter, useSearchParams, usePathname } from "next/navigation";

type Opt = { value: string; label: string };
export function Filters({ units, professionals, campaigns, showPeriod = true, extra }: {
  units?: Opt[]; professionals?: Opt[]; campaigns?: Opt[]; showPeriod?: boolean; extra?: { name: string; label: string; options: Opt[] }[];
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const path = usePathname();
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    if (k === "periodo") { p.delete("de"); p.delete("ate"); }
    router.push(`${path}?${p.toString()}`);
  };
  const cls = "rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white focus:border-brand-500 focus:outline-none";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {units && units.length > 1 && (
        <select className={cls} value={sp.get("unidade") ?? ""} onChange={(e) => set("unidade", e.target.value)} aria-label="Unidade">
          <option value="">Todas as unidades</option>
          {units.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
        </select>
      )}
      {showPeriod && (
        <>
          <select className={cls} value={sp.get("de") ? "custom" : sp.get("periodo") ?? "mes"} onChange={(e) => e.target.value !== "custom" && set("periodo", e.target.value)} aria-label="Período">
            <option value="hoje">Hoje</option>
            <option value="7d">Últimos 7 dias</option>
            <option value="30d">Últimos 30 dias</option>
            <option value="mes">Mês atual</option>
            <option value="ano">Ano atual</option>
            {sp.get("de") && <option value="custom">Personalizado</option>}
          </select>
          <input type="date" className={cls} value={sp.get("de") ?? ""} onChange={(e) => { const p = new URLSearchParams(sp.toString()); p.set("de", e.target.value); if (!p.get("ate")) p.set("ate", e.target.value); router.push(`${path}?${p}`); }} aria-label="De" />
          <input type="date" className={cls} value={sp.get("ate") ?? ""} onChange={(e) => { const p = new URLSearchParams(sp.toString()); p.set("ate", e.target.value); if (!p.get("de")) p.set("de", e.target.value); router.push(`${path}?${p}`); }} aria-label="Até" />
        </>
      )}
      {professionals && professionals.length > 0 && (
        <select className={cls} value={sp.get("profissional") ?? ""} onChange={(e) => set("profissional", e.target.value)} aria-label="Profissional">
          <option value="">Todos os profissionais</option>
          {professionals.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
        </select>
      )}
      {campaigns && campaigns.length > 0 && (
        <select className={cls} value={sp.get("campanha") ?? ""} onChange={(e) => set("campanha", e.target.value)} aria-label="Campanha">
          <option value="">Todas as campanhas</option>
          {campaigns.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
        </select>
      )}
      {extra?.map((x) => (
        <select key={x.name} className={cls} value={sp.get(x.name) ?? ""} onChange={(e) => set(x.name, e.target.value)} aria-label={x.label}>
          {x.options.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
        </select>
      ))}
    </div>
  );
}
