import Link from "next/link";
import { Upload, MessageCircle } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { visibleUnits, shortUnit, effectiveUnitIds } from "@/lib/scope";
import { formatPhone } from "@/lib/phone";
import { formatDateBR } from "@/lib/time";
import { Card, PageHeader, Table, Td, Badge, Input, Select, Field, Textarea, LinkButton } from "@/components/ui";
import { Filters } from "@/components/filters";
import { ActionForm } from "@/components/action-form";
import { saveClientAction } from "./actions";

const PAGE = 50;
type SP = Promise<Record<string, string | undefined>>;

export default async function ClientesPage({ searchParams }: { searchParams: SP }) {
  const user = await requireUser("clients.view");
  const sp = await searchParams;
  const units = await visibleUnits(user);
  const unitIds = effectiveUnitIds(user, sp.unidade);
  const q = sp.q?.trim() ?? "";
  const digits = q.replace(/\D/g, "");
  const page = Math.max(1, Number(sp.p ?? 1));
  const where = {
    ...(unitIds ? { unitId: { in: unitIds } } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] } : {}),
    ...(sp.filtro === "vip" ? { vip: true } : sp.filtro === "optout" ? { optOutAt: { not: null } } : sp.filtro === "consent" ? { consentWhatsapp: true } : sp.filtro === "teste" ? { isTest: true } : {}),
  };
  const [total, clients] = await Promise.all([
    prisma.client.count({ where }),
    prisma.client.findMany({
      where, include: { unit: true, visits: { orderBy: { performedAt: "desc" }, take: 1 }, _count: { select: { visits: true } } },
      orderBy: { name: "asc" }, skip: (page - 1) * PAGE, take: PAGE,
    }),
  ]);
  const manage = can(user.role, "clients.manage");
  return (
    <>
      <PageHeader title="Clientes" subtitle={`${total} cliente(s)`}>
        {manage && <LinkButton href="/clientes/importar" variant="secondary"><Upload size={16} /> Importar</LinkButton>}
      </PageHeader>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form className="flex gap-2" action="/clientes">
          {sp.unidade && <input type="hidden" name="unidade" value={sp.unidade} />}
          <Input name="q" defaultValue={q} placeholder="Nome ou telefone" className="w-56" />
          <button className="rounded-xl border border-ink-600 px-3 text-sm text-ink-300">Buscar</button>
        </form>
        <Filters showPeriod={false} units={units.map((u) => ({ value: u.id, label: shortUnit(u.name) }))}
          extra={[{ name: "filtro", label: "Filtro", options: [{ value: "", label: "Todos" }, { value: "vip", label: "VIP" }, { value: "consent", label: "Com consentimento" }, { value: "optout", label: "Descadastrados" }, { value: "teste", label: "Dados de teste" }] }]} />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card>
          <Table head={["Cliente", "Telefone", "Unidade", "Visitas", "Última visita", ""]}>
            {clients.map((c) => {
              const waPhone = c.phone.replace(/\D/g, "");
              const canOpenWhatsApp = waPhone.length >= 10 && waPhone.length <= 15;
              return (
                <tr key={c.id} className="hover:bg-ink-800/50">
                  <Td className="font-medium text-white"><Link href={`/clientes/${c.id}`} className="hover:text-brand-300">{c.name}</Link></Td>
                  <Td className="tabular-nums">{formatPhone(c.phone)}</Td>
                  <Td>{shortUnit(c.unit.name)}</Td>
                  <Td>{c._count.visits}</Td>
                  <Td>{c.visits[0] ? formatDateBR(c.visits[0].performedAt) : "—"}</Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-2">
                      {c.vip && <Badge color="orange">VIP</Badge>}
                      {c.optOutAt && <Badge color="red">descadastrado</Badge>}
                      {c.isTest && <Badge color="blue">teste</Badge>}
                      {canOpenWhatsApp && (
                        <a href={`https://wa.me/${waPhone}`} target="_blank" rel="noopener noreferrer"
                          aria-label={`Abrir WhatsApp de ${c.name}`} title="Abrir conversa no WhatsApp"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-700/60 bg-emerald-900/30 px-2 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-900/60">
                          <MessageCircle size={14} /> WhatsApp
                        </a>
                      )}
                    </div>
                  </Td>
                </tr>
              );
            })}
          </Table>
          {total > PAGE && (
            <div className="mt-3 flex justify-between text-sm text-ink-400">
              <span>Página {page} de {Math.ceil(total / PAGE)}</span>
              <div className="flex gap-2">
                {page > 1 && <Link className="underline" href={`/clientes?${new URLSearchParams({ ...sp, p: String(page - 1) } as Record<string, string>)}`}>anterior</Link>}
                {page * PAGE < total && <Link className="underline" href={`/clientes?${new URLSearchParams({ ...sp, p: String(page + 1) } as Record<string, string>)}`}>próxima</Link>}
              </div>
            </div>
          )}
        </Card>
        {manage && (
          <Card title="Novo cliente">
            <ActionForm action={saveClientAction} submitLabel="Cadastrar" resetOnSuccess>
              <Field label="Nome"><Input name="name" required /></Field>
              <Field label="Telefone (WhatsApp)"><Input name="phone" required inputMode="tel" placeholder="(85) 9 9999-9999" /></Field>
              <Field label="Unidade"><Select name="unitId">{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="E-mail"><Input name="email" type="email" /></Field>
                <Field label="Nascimento"><Input name="birthDate" type="date" /></Field>
              </div>
              <Field label="Observações"><Textarea name="notes" className="min-h-16" /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="vip" className="accent-orange-500" /> Cliente VIP</label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consentWhatsapp" className="mt-1 accent-orange-500" /> Cliente autorizou receber novidades e promoções pelo WhatsApp</label>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
