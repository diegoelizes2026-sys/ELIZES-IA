import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { API_SCOPES } from "@/lib/apikeys";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Input, Field, Table, Td } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { createKeyAction, revokeKeyAction } from "./actions";

const ENDPOINTS: [string, string, string][] = [
  ["GET", "/api/v1/units", "agenda:read"],
  ["GET", "/api/v1/services?unitId=", "agenda:read"],
  ["GET", "/api/v1/professionals?unitId=", "agenda:read"],
  ["GET", "/api/v1/availability?unitId=&serviceId=&date=AAAA-MM-DD&professionalId=", "agenda:read"],
  ["GET", "/api/v1/appointments?from=ISO&to=ISO&unitId=", "agenda:read"],
  ["POST", "/api/v1/appointments  {unitId, clientId, professionalId, serviceId, startsAt}", "agenda:write"],
  ["DELETE", "/api/v1/appointments/{id}?motivo=", "agenda:write"],
  ["GET", "/api/v1/clients?phone=", "clients:read"],
  ["POST", "/api/v1/clients  {name, phone, unitId, consentWhatsapp}", "clients:write"],
];

export default async function ApiKeysPage() {
  const user = await requireUser("integrations.manage");
  const keys = await prisma.apiKey.findMany({ where: { organizationId: user.organizationId }, orderBy: { createdAt: "desc" } });
  const base = process.env.APP_URL ?? "";
  return (
    <div className="space-y-6">
      <PageHeader title="API e Webhooks" subtitle="Integre sistemas externos (site, n8n, outro CRM) com a API REST. Autenticação: Authorization: Bearer <chave>." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Nova chave">
          <ActionForm action={createKeyAction} submitLabel="Gerar chave" resetOnSuccess>
            <Field label="Nome"><Input name="name" required /></Field>
            <div className="space-y-1">{Object.entries(API_SCOPES).map(([k, l]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" name="scopes" value={k} className="accent-orange-500" /><span className="font-mono text-brand-300">{k}</span> {l}</label>)}</div>
          </ActionForm>
        </Card>
        <Card title="Webhooks recebidos">
          <dl className="space-y-2 text-sm">
            <dt className="text-ink-400">WhatsApp (Meta)</dt><dd className="font-mono text-white">{base}/api/webhooks/whatsapp</dd>
            <dt className="text-ink-400">Agendador (cron, a cada minuto)</dt><dd className="font-mono text-white">POST {base}/api/cron/tick <span className="text-ink-400">(Bearer CRON_SECRET)</span></dd>
            <dt className="text-ink-400">Saúde</dt><dd className="font-mono text-white">{base}/api/health</dd>
          </dl>
        </Card>
      </div>
      <Card title="Chaves">
        <Table head={["Nome", "Prefixo", "Escopos", "Criada", "Último uso", "Status", ""]} empty="Nenhuma chave.">
          {keys.map((k) => (
            <tr key={k.id}>
              <Td className="text-white">{k.name}</Td><Td className="font-mono">{k.prefix}…</Td><Td className="text-xs">{k.scopes.join(", ")}</Td>
              <Td>{formatDateTimeBR(k.createdAt)}</Td><Td>{k.lastUsedAt ? formatDateTimeBR(k.lastUsedAt) : "nunca"}</Td>
              <Td><Badge color={k.revokedAt ? "red" : "green"}>{k.revokedAt ? "Revogada" : "Ativa"}</Badge></Td>
              <Td>{!k.revokedAt && <ActionForm action={revokeKeyAction} submitLabel="Revogar" variant="danger" inline confirm="Revogar esta chave? Integrações que a usam deixarão de funcionar."><input type="hidden" name="id" value={k.id} /></ActionForm>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Endpoints">
        <Table head={["Método", "Caminho", "Escopo"]}>
          {ENDPOINTS.map(([m, p, s]) => <tr key={m + p}><Td><Badge color={m === "GET" ? "blue" : m === "POST" ? "green" : "red"}>{m}</Badge></Td><Td className="font-mono text-xs text-white">{p}</Td><Td className="font-mono text-xs">{s}</Td></tr>)}
        </Table>
        <p className="mt-2 text-xs text-ink-400">Agendamentos criados pela API passam pelas mesmas regras da agenda (jornada, folgas, almoço, duração e bloqueio de conflito no banco). Unidades com agenda no AppBarber retornam 501 até a integração oficial estar disponível.</p>
      </Card>
    </div>
  );
}
