import Link from "next/link";
import clsx from "clsx";
import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { findInactiveClients, segmentCounts, SEGMENTS, segmentOf } from "@/lib/crm";
import { formatDateBR } from "@/lib/time";
import { formatPhone } from "@/lib/phone";
import { PageHeader, Card, Badge, Input, Select, Table, Td, LinkButton, brl } from "@/components/ui";

type SP = { unidade?: string; faixa?: string; potencial?: string; q?: string; consent?: string };

export default async function CrmPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser("crm.view");
  const units = await visibleUnits(user);
  const unitIds = sp.unidade && user.unitIds.includes(sp.unidade) ? [sp.unidade] : user.unitIds;
  const seg = SEGMENTS.find((s) => s.key === sp.faixa);
  const [counts, list] = await Promise.all([
    segmentCounts(unitIds),
    findInactiveClients({ unitIds, minDays: seg?.min ?? 15, maxDays: seg ? seg.max : null, search: sp.q }),
  ]);
  const minPot = Number(sp.potencial) || 0;
  const rows = list.filter((c) => c.potential >= minPot && (sp.consent !== "1" || (c.consentWhatsapp && !c.optedOut)));
  const link = (patch: Partial<SP>) => `/crm?${new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as [string, string][])}`;

  return (
    <div className="space-y-6">
      <PageHeader title="Operação Cliente de Volta" subtitle="Clientes sem visita há 15 dias ou mais, organizados por unidade, tempo de ausência e potencial de retorno.">
        <LinkButton href="/campanhas?nova=1">Criar campanha</LinkButton>
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {counts.map((s) => (
          <Link key={s.key} href={link({ faixa: sp.faixa === s.key ? undefined : s.key })}
            className={clsx("rounded-2xl border p-4 transition", sp.faixa === s.key ? "border-brand-500 bg-brand-500/15" : "border-ink-700 bg-ink-850 hover:border-brand-500/50")}>
            <div className="text-xs uppercase tracking-wide text-ink-400">{s.label}</div>
            <div className="mt-1 text-2xl font-bold text-white">{s.count}</div>
          </Link>
        ))}
      </div>
      <Card>
        <form className="mb-4 grid gap-2 sm:grid-cols-5">
          {sp.faixa && <input type="hidden" name="faixa" value={sp.faixa} />}
          <Input name="q" defaultValue={sp.q} placeholder="Nome ou telefone" />
          <Select name="unidade" defaultValue={sp.unidade ?? ""}><option value="">Todas as unidades</option>{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select>
          <Select name="potencial" defaultValue={sp.potencial ?? ""}><option value="">Qualquer potencial</option><option value="70">Alto (70+)</option><option value="50">Médio ou alto (50+)</option></Select>
          <Select name="consent" defaultValue={sp.consent ?? ""}><option value="">Todos</option><option value="1">Só quem aceita mensagens</option></Select>
          <button className="rounded-xl bg-brand-500 px-3 py-2 text-sm font-semibold text-black">Filtrar</button>
        </form>
        <Table head={["Cliente", "Unidade", "Última visita", "Ausente", "Faixa", "Visitas", "Total gasto", "Último profissional", "Potencial", "Contato"]} empty="Nenhum cliente nesta faixa.">
          {rows.slice(0, 300).map((c) => (
            <tr key={c.id}>
              <Td><Link href={`/clientes/${c.id}`} className="font-medium text-white hover:text-brand-400">{c.name}</Link>{c.vip && <Badge color="orange">VIP</Badge>}<div className="text-xs text-ink-400">{formatPhone(c.phone)}</div></Td>
              <Td>{shortUnit(c.unitName)}</Td>
              <Td>{formatDateBR(c.lastVisitAt)}<div className="text-xs text-ink-400">{c.lastService ?? ""}</div></Td>
              <Td className="tabular-nums">{c.daysInactive} dias</Td>
              <Td>{segmentOf(c.daysInactive)?.label}</Td>
              <Td>{c.visits}</Td>
              <Td>{brl(c.totalCents)}</Td>
              <Td>{c.lastProfessional ?? "—"}</Td>
              <Td><Badge color={c.potential >= 70 ? "green" : c.potential >= 50 ? "orange" : "gray"}>{c.potential}</Badge></Td>
              <Td>
                {c.optedOut ? <Badge color="red">Descadastrado</Badge> : c.consentWhatsapp ? <Badge color="green">Aceita</Badge> : <Badge>Sem consentimento</Badge>}
                {c.recoveryStatus && <div className="mt-1 text-xs text-ink-400">Campanha: {c.recoveryStatus}{c.lastCampaignAt ? ` (${formatDateBR(c.lastCampaignAt)})` : ""}</div>}
              </Td>
            </tr>
          ))}
        </Table>
        {rows.length > 300 && <p className="mt-2 text-xs text-ink-400">Mostrando 300 de {rows.length}. Refine os filtros.</p>}
      </Card>
    </div>
  );
}
