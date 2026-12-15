import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { campaignResults } from "@/lib/campaigns";
import { formatDateBR } from "@/lib/time";
import { PageHeader, Card, Badge, Table, Td, LinkButton, brl } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { CampaignFields } from "./campaign-form";
import { createCampaignAction } from "./actions";
import { STATUS } from "./status";


export default async function CampanhasPage({ searchParams }: { searchParams: Promise<{ nova?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("campaigns.manage");
  const [campaigns, units, services] = await Promise.all([
    prisma.campaign.findMany({ where: { organizationId: user.organizationId, OR: [{ unitId: null }, { unitId: { in: user.unitIds } }] }, include: { unit: true }, orderBy: { createdAt: "desc" } }),
    visibleUnits(user),
    prisma.service.findMany({ where: { unitId: { in: user.unitIds }, active: true }, include: { unit: true }, orderBy: { name: "asc" } }),
  ]);
  const results = await Promise.all(campaigns.map((c) => campaignResults(c.id)));
  return (
    <div className="space-y-6">
      <PageHeader title="Campanhas" subtitle="Nenhuma campanha é enviada sem aprovação da gestão. Clientes sem consentimento, descadastrados ou contatados nos últimos 30 dias são excluídos automaticamente.">
        <LinkButton href="/campanhas?nova=1">Nova campanha</LinkButton>
      </PageHeader>
      {sp.nova && (
        <Card title="Nova campanha">
          <ActionForm action={createCampaignAction} submitLabel="Criar rascunho"><CampaignFields units={units} services={services} /></ActionForm>
        </Card>
      )}
      <Card>
        <Table head={["Campanha", "Unidade", "Status", "Identificados", "Enviadas", "Responderam", "Agendaram", "Retornaram", "Receita recuperada", "Criada"]} empty="Nenhuma campanha.">
          {campaigns.map((c, i) => {
            const r = results[i];
            return (
              <tr key={c.id}>
                <Td><Link href={`/campanhas/${c.id}`} className="font-medium text-white hover:text-brand-400">{c.name}</Link></Td>
                <Td>{c.unit ? shortUnit(c.unit.name) : "Todas"}</Td>
                <Td><Badge color={STATUS[c.status].color}>{STATUS[c.status].label}</Badge></Td>
                <Td>{r.identified}</Td><Td>{r.contacted}</Td><Td>{r.responded}</Td><Td>{r.scheduled}</Td><Td>{r.returned}</Td>
                <Td>{brl(r.recoveredCents)}</Td><Td>{formatDateBR(c.createdAt)}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
