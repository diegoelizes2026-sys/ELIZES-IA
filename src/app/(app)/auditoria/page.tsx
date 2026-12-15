import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Input, Table, Td } from "@/components/ui";

export default async function AuditoriaPage({ searchParams }: { searchParams: Promise<{ q?: string; pagina?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("audit.view");
  const page = Math.max(1, Number(sp.pagina) || 1);
  const where = { organizationId: user.organizationId, ...(sp.q ? { OR: [{ action: { contains: sp.q } }, { entity: { contains: sp.q } }, { user: { name: { contains: sp.q, mode: "insensitive" as const } } }] } : {}) };
  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({ where, include: { user: true }, orderBy: { createdAt: "desc" }, take: 100, skip: (page - 1) * 100 }),
    prisma.auditLog.count({ where }),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title="Auditoria" subtitle="Registro de quem fez o quê: usuários, IA, sistema e webhooks." />
      <Card>
        <form className="mb-4 flex gap-2"><Input name="q" defaultValue={sp.q} placeholder="Filtrar por ação, entidade ou usuário" /><button className="rounded-xl bg-brand-500 px-4 text-sm font-semibold text-black">Filtrar</button></form>
        <Table head={["Quando", "Quem", "Ação", "Entidade", "Detalhes"]}>
          {logs.map((l) => (
            <tr key={l.id}>
              <Td>{formatDateTimeBR(l.createdAt)}</Td>
              <Td>{l.user ? l.user.name : <Badge color={l.actorType === "IA" ? "orange" : "gray"}>{l.actorType}</Badge>}</Td>
              <Td className="font-mono text-xs text-white">{l.action}</Td>
              <Td className="text-xs">{l.entity}{l.entityId ? ` · ${l.entityId.slice(0, 8)}` : ""}</Td>
              <Td className="max-w-md truncate font-mono text-xs">{l.details ? JSON.stringify(l.details) : ""}</Td>
            </tr>
          ))}
        </Table>
        <div className="mt-3 flex items-center justify-between text-sm text-ink-400">
          <span>{total} registros</span>
          <div className="flex gap-3">
            {page > 1 && <a className="text-brand-400" href={`/auditoria?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), pagina: String(page - 1) })}`}>← Anterior</a>}
            {page * 100 < total && <a className="text-brand-400" href={`/auditoria?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), pagina: String(page + 1) })}`}>Próxima →</a>}
          </div>
        </div>
      </Card>
    </div>
  );
}
