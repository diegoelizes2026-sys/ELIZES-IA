import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { campaignResults, offerText } from "@/lib/campaigns";
import { formatDateTimeBR } from "@/lib/time";
import { formatPhone } from "@/lib/phone";
import { PageHeader, Card, Badge, Stat, Table, Td, Alert, Input, brl, pct, statusText } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { CampaignFields } from "../campaign-form";
import { STATUS } from "../status";
import { updateCampaignAction, prepareAction, backToDraftAction, approveAction, startAction, cancelAction, testSendAction } from "../actions";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser("campaigns.manage");
  const c = await prisma.campaign.findFirst({ where: { id, organizationId: user.organizationId }, include: { unit: true } });
  if (!c || (c.unitId && !user.unitIds.includes(c.unitId))) notFound();
  const [r, recipients, units, services, approver] = await Promise.all([
    campaignResults(c.id),
    prisma.campaignRecipient.findMany({ where: { campaignId: c.id }, include: { client: true }, orderBy: [{ status: "asc" }, { daysInactive: "desc" }], take: 300 }),
    visibleUnits(user),
    prisma.service.findMany({ where: { unitId: { in: user.unitIds }, active: true }, include: { unit: true }, orderBy: { name: "asc" } }),
    c.approvedById ? prisma.user.findUnique({ where: { id: c.approvedById } }) : null,
  ]);
  const canApprove = can(user.role, "campaigns.approve");
  const hidden = <input type="hidden" name="id" value={c.id} />;
  return (
    <div className="space-y-6">
      {c.status === "ENVIANDO" && <AutoRefresh ms={10000} />}
      <PageHeader title={c.name} subtitle={`${c.unit ? shortUnit(c.unit.name) : "Todas as unidades"} · ${c.minDaysInactive}${c.maxDaysInactive ? `–${c.maxDaysInactive}` : "+"} dias sem visita${offerText(c) ? ` · ${offerText(c)}` : ""}`}>
        <Link href="/campanhas" className="text-sm text-brand-400">← Campanhas</Link>
        <Badge color={STATUS[c.status].color}>{STATUS[c.status].label}</Badge>
      </PageHeader>

      <Card title="Fluxo de aprovação">
        <ol className="mb-4 grid gap-2 text-xs sm:grid-cols-4">
          {["1. Rascunho e revisão", "2. Gerar lista de elegíveis", "3. Aprovação da gestão", "4. Envio em lotes"].map((s, i) => {
            const step = { RASCUNHO: 0, AGUARDANDO_APROVACAO: 2, APROVADA: 3, ENVIANDO: 4, CONCLUIDA: 4, CANCELADA: -1 }[c.status];
            return <li key={s} className={`rounded-lg border px-3 py-2 ${i < step ? "border-emerald-500/40 text-emerald-300" : i === step ? "border-brand-500 text-brand-300" : "border-ink-700 text-ink-400"}`}>{s}</li>;
          })}
        </ol>
        {approver && <p className="mb-3 text-sm text-ink-300">Aprovada por {approver.name} em {formatDateTimeBR(c.approvedAt!)}.</p>}
        {!c.waTemplateName && c.status !== "CANCELADA" && <Alert>Informe o nome do modelo aprovado na Meta: campanhas são enviadas fora da janela de 24h e só podem usar modelos aprovados.</Alert>}
        <div className="mt-3 flex flex-wrap gap-2">
          {c.status === "RASCUNHO" && <ActionForm action={prepareAction} submitLabel="Gerar lista e enviar para aprovação" inline>{hidden}</ActionForm>}
          {c.status === "AGUARDANDO_APROVACAO" && canApprove && <ActionForm action={approveAction} submitLabel="Aprovar campanha" inline confirm={`Aprovar envio para ${r.pending} clientes?`}>{hidden}</ActionForm>}
          {c.status === "AGUARDANDO_APROVACAO" && <ActionForm action={backToDraftAction} submitLabel="Voltar para rascunho" variant="secondary" inline>{hidden}</ActionForm>}
          {c.status === "AGUARDANDO_APROVACAO" && !canApprove && <span className="self-center text-sm text-ink-400">Aguardando gerente ou administrador.</span>}
          {c.status === "APROVADA" && canApprove && <ActionForm action={startAction} submitLabel="Iniciar envio" inline confirm="Iniciar o envio pelo WhatsApp agora?">{hidden}</ActionForm>}
          {!["CONCLUIDA", "CANCELADA"].includes(c.status) && <ActionForm action={cancelAction} submitLabel="Cancelar campanha" variant="danger" inline confirm="Cancelar a campanha?">{hidden}</ActionForm>}
        </div>
      </Card>

      {canApprove && c.waTemplateName && !["CONCLUIDA", "CANCELADA"].includes(c.status) && (
        <Card title="Testar antes de enviar" subtitle="Manda a mensagem só para o número abaixo (o seu), com o modelo aprovado na Meta, como o cliente receberia. Não envia para a lista nem conta nos resultados.">
          <ActionForm action={testSendAction} submitLabel="Enviar teste para este número" inline>
            {hidden}
            <Input name="phone" placeholder="(85) 99999-9999" required className="w-56" />
          </ActionForm>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Identificados" value={r.identified} />
        <Stat label="Enviadas" value={r.contacted} />
        <Stat label="Falhas" value={r.failed} />
        <Stat label="Responderam" value={r.responded} hint={pct(r.contacted ? r.responded / r.contacted : null)} />
        <Stat label="Agendaram" value={r.scheduled} />
        <Stat label="Retornaram" value={r.returned} />
        <Stat label="Conversão" value={pct(r.contacted ? r.returned / r.contacted : null)} />
        <Stat label="Receita recuperada" value={brl(r.recoveredCents)} accent />
      </div>

      {c.status === "RASCUNHO" && (
        <Card title="Editar campanha">
          <ActionForm action={updateCampaignAction} submitLabel="Salvar alterações">{hidden}<CampaignFields c={c} units={units} services={services} /></ActionForm>
        </Card>
      )}

      <Card title="Lista de clientes" subtitle="Mensagem personalizada que cada cliente recebe.">
        <Table head={["Cliente", "Ausente", "Status", "Mensagem", "Enviada", "Erro"]} empty="Lista ainda não gerada.">
          {recipients.map((x) => (
            <tr key={x.id}>
              <Td><Link href={`/clientes/${x.clientId}`} className="text-white hover:text-brand-400">{x.client.name}</Link><div className="text-xs text-ink-400">{formatPhone(x.client.phone)}</div></Td>
              <Td>{x.daysInactive} dias</Td>
              <Td><Badge color={x.status === "RETORNOU" ? "green" : x.status === "FALHOU" ? "red" : x.status === "PENDENTE" ? "gray" : "orange"}>{statusText(x.status)}</Badge></Td>
              <Td className="max-w-sm"><p className="line-clamp-2 text-xs">{x.personalizedBody}</p></Td>
              <Td>{x.sentAt ? formatDateTimeBR(x.sentAt) : "—"}</Td>
              <Td className="max-w-48 truncate text-xs text-red-300">{x.error ?? ""}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
