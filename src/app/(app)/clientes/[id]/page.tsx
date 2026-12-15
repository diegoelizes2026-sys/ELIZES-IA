import { notFound } from "next/navigation";
import Link from "next/link";
import { requireUser, canAccessUnit } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { formatDateBR, formatDateTimeBR } from "@/lib/time";
import { Card, PageHeader, Input, Select, Field, Textarea, Table, Td, Badge, brl, Stat } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { saveClientAction, optOutAction, anonymizeAction } from "../actions";

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("clients.view");
  const { id } = await params;
  const c = await prisma.client.findUnique({
    where: { id },
    include: {
      unit: true,
      visits: { orderBy: { performedAt: "desc" }, include: { professional: true } },
      appointments: { orderBy: { startsAt: "desc" }, take: 20, include: { professional: true, service: true, unit: true } },
      recipients: { include: { campaign: true }, orderBy: { createdAt: "desc" } },
      conversations: true,
    },
  });
  if (!c || !canAccessUnit(user, c.unitId)) notFound();
  const units = await visibleUnits(user);
  const total = c.visits.reduce((a, v) => a + v.amountCents, 0);
  const manage = can(user.role, "clients.manage");
  const days = c.visits[0] ? Math.floor((Date.now() - c.visits[0].performedAt.getTime()) / 86400000) : null;
  return (
    <>
      <PageHeader title={c.name} subtitle={`${shortUnit(c.unit.name)} · cliente desde ${formatDateBR(c.createdAt)}`}>
        {c.conversations[0] && <Link href={`/conversas?c=${c.conversations[0].id}`} className="rounded-xl border border-ink-600 px-3 py-2 text-sm">Ver conversa</Link>}
      </PageHeader>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Visitas" value={c.visits.length} />
        <Stat label="Consumo histórico" value={brl(total)} accent />
        <Stat label="Ticket médio" value={brl(c.visits.length ? Math.round(total / c.visits.length) : 0)} />
        <Stat label="Dias sem visitar" value={days ?? "—"} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Card title="Histórico de atendimentos">
            <Table head={["Data", "Serviço", "Profissional", "Valor", "Origem"]}>
              {c.visits.map((v) => <tr key={v.id}><Td>{formatDateBR(v.performedAt)}</Td><Td className="text-white">{v.serviceName}</Td><Td>{v.professional?.name ?? "—"}</Td><Td>{brl(v.amountCents)}</Td><Td>{v.recoveredCampaignId ? <Badge color="orange">recuperado</Badge> : v.source.toLowerCase()}</Td></tr>)}
            </Table>
          </Card>
          <Card title="Agendamentos">
            <Table head={["Quando", "Serviço", "Profissional", "Unidade", "Status"]}>
              {c.appointments.map((a) => <tr key={a.id}><Td><Link className="hover:text-brand-300" href={`/agenda?unidade=${a.unitId}&data=${a.startsAt.toISOString().slice(0, 10)}&ag=${a.id}`}>{formatDateTimeBR(a.startsAt, a.unit.timezone)}</Link></Td><Td>{a.service.name}</Td><Td>{a.professional.name}</Td><Td>{shortUnit(a.unit.name)}</Td><Td><Badge>{a.status.toLowerCase().replace("_", " ")}</Badge></Td></tr>)}
            </Table>
          </Card>
          <Card title="Campanhas recebidas">
            <Table head={["Campanha", "Status", "Enviada", "Receita"]}>
              {c.recipients.map((r) => <tr key={r.id}><Td className="text-white">{r.campaign.name}</Td><Td><Badge>{r.status.toLowerCase()}</Badge></Td><Td>{r.sentAt ? formatDateBR(r.sentAt) : "—"}</Td><Td>{brl(r.recoveredCents)}</Td></tr>)}
            </Table>
          </Card>
        </div>
        <div className="space-y-4">
          {manage ? (
            <Card title="Cadastro">
              <ActionForm action={saveClientAction}>
                <input type="hidden" name="id" value={c.id} />
                <Field label="Nome"><Input name="name" defaultValue={c.name} required /></Field>
                <Field label="Telefone"><Input name="phone" defaultValue={c.phone} required /></Field>
                <Field label="Unidade"><Select name="unitId" defaultValue={c.unitId}>{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="E-mail"><Input name="email" defaultValue={c.email ?? ""} /></Field>
                  <Field label="Nascimento"><Input name="birthDate" type="date" defaultValue={c.birthDate?.toISOString().slice(0, 10) ?? ""} /></Field>
                </div>
                <Field label="Observações"><Textarea name="notes" defaultValue={c.notes ?? ""} className="min-h-16" /></Field>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="vip" defaultChecked={c.vip} className="accent-orange-500" /> VIP</label>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consentWhatsapp" defaultChecked={c.consentWhatsapp} className="mt-1 accent-orange-500" disabled={!!c.optOutAt} /> Autorizou novidades e promoções pelo WhatsApp</label>
              </ActionForm>
            </Card>
          ) : null}
          <Card title="Privacidade e mensagens (LGPD)">
            <div className="space-y-1 text-sm text-ink-300">
              <p>Consentimento promocional: {c.consentWhatsapp ? <Badge color="green">sim{c.consentAt ? ` · ${formatDateBR(c.consentAt)}` : ""}</Badge> : <Badge>não</Badge>} {c.consentSource && <span className="text-xs text-ink-400">({c.consentSource})</span>}</p>
              <p>Descadastro: {c.optOutAt ? <Badge color="red">desde {formatDateBR(c.optOutAt)}</Badge> : <Badge color="green">recebe mensagens</Badge>}</p>
            </div>
            {manage && (
              <div className="mt-3 space-y-2">
                <ActionForm action={optOutAction} submitLabel={c.optOutAt ? "Remover descadastro (cliente pediu)" : "Descadastrar de mensagens automáticas"} variant="secondary">
                  <input type="hidden" name="id" value={c.id} /><input type="hidden" name="mode" value={c.optOutAt ? "in" : "out"} />
                </ActionForm>
                {can(user.role, "users.manage") && (
                  <ActionForm action={anonymizeAction} submitLabel="Anonimizar dados (pedido do titular)" variant="danger" confirm="Esta ação apaga nome, telefone e mensagens do cliente e não pode ser desfeita. Continuar?">
                    <input type="hidden" name="id" value={c.id} />
                  </ActionForm>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
