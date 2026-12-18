import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getIntegration, DEFAULT_GRAPH_VERSION, type AppBarberConfig, type AppBarberSecrets, type OpenAIConfig, type OpenAISecrets, type WhatsAppConfig, type WhatsAppSecrets } from "@/lib/integrations";
import { APPBARBER_OPERATIONS, APPBARBER_DEFAULT_BASE } from "@/lib/appbarber";
import { MODELS } from "@/lib/agents";
import { maskSecret } from "@/lib/crypto";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Input, Select, Field, Alert, Table, Td, type BadgeColor } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { testWebhookAction, saveWhatsAppAction, saveOpenAIAction, testOpenAIAction, saveAppBarberAction, testAppBarberAction, syncAppBarberAction } from "./actions";

const ST_LABEL: Record<string, string> = { OK: "Conectado", ERRO: "Com erro", NAO_CONFIGURADA: "Não configurado" };
const ST: Record<string, BadgeColor> = { OK: "green", ERRO: "red", NAO_CONFIGURADA: "yellow" };
const saved = (v?: string) => (v ? `Salvo: ${maskSecret(v)} — deixe vazio para manter` : "Não configurado");

export default async function IntegracoesPage() {
  const user = await requireUser("integrations.manage");
  const org = user.organizationId;
  const [wa, ai, ab, logs] = await Promise.all([
    getIntegration<WhatsAppConfig, WhatsAppSecrets>(org, "WHATSAPP"),
    getIntegration<OpenAIConfig, OpenAISecrets>(org, "OPENAI"),
    getIntegration<AppBarberConfig, AppBarberSecrets>(org, "APPBARBER"),
    prisma.integrationLog.findMany({ where: { organizationId: org, provider: { in: ["APPBARBER", "OPENAI"] } }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const status = (r: typeof wa.row) => <Badge color={ST[r?.status ?? "NAO_CONFIGURADA"] ?? "gray"}>{ST_LABEL[r?.status ?? "NAO_CONFIGURADA"] ?? r?.status}</Badge>;

  return (
    <div className="space-y-6">
      <PageHeader title="Integrações" subtitle="Credenciais ficam criptografadas no servidor (AES-256-GCM) e nunca são enviadas ao navegador." />

      <Card title="WhatsApp Business Platform (Meta)" subtitle="Dados do app da Meta e token de acesso padrão usado pelos números." action={status(wa.row)}>
        <ActionForm action={saveWhatsAppAction} submitLabel="Salvar WhatsApp">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="App ID" hint="Necessário para o botão “Conectar WhatsApp Oficial” (cadastro incorporado)."><Input name="appId" inputMode="numeric" autoComplete="off" defaultValue={wa.config.appId ?? ""} /></Field>
            <Field label="ID da configuração (Facebook Login for Business)" hint="Criada a partir do modelo de Cadastro incorporado do WhatsApp."><Input name="configId" inputMode="numeric" autoComplete="off" defaultValue={wa.config.configId ?? ""} /></Field>
            <Field label="Versão da Graph API"><Input name="graphVersion" defaultValue={wa.config.graphVersion ?? DEFAULT_GRAPH_VERSION} /></Field>
            <Field label="Token permanente de usuário do sistema (opcional)" hint={`${saved(wa.secrets.accessToken)}. Só para números cadastrados manualmente; o cadastro incorporado gera um token por cliente.`}><Input name="accessToken" type="password" autoComplete="new-password" /></Field>
            <Field label="App Secret" hint={`${saved(wa.secrets.appSecret)}. Usado para validar a assinatura do webhook.`}><Input name="appSecret" type="password" autoComplete="new-password" /></Field>
            <Field label="Token de verificação do webhook" hint={saved(wa.secrets.verifyToken)}><Input name="verifyToken" type="password" autoComplete="new-password" /></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="genVerify" className="accent-orange-500" /> Gerar um token de verificação aleatório</label>
          </div>
        </ActionForm>
        <div className="mt-4 rounded-xl border border-ink-700 p-3">
          <div className="text-sm font-medium">Webhook da Meta</div>
          <p className="mb-2 text-xs text-ink-400">URL de callback: <code className="break-all">{`${process.env.APP_URL ?? ""}/api/webhooks/whatsapp`}</code> · Token de verificação: o mesmo salvo acima. Teste aqui antes de clicar em &quot;Verificar e salvar&quot; na Meta.</p>
          <ActionForm action={testWebhookAction} submitLabel="Testar webhook" variant="secondary" inline />
        </div>
        <p className="mt-3 text-xs text-ink-400">Números, status e modelos aprovados: <Link href="/whatsapp" className="text-brand-400">WhatsApp</Link>.</p>
      </Card>

      <Card title="Inteligência artificial (OpenAI)" subtitle="Usada pelos agentes de IA. Sem chave, nenhuma resposta automática é enviada." action={status(ai.row)}>
        <ActionForm action={saveOpenAIAction} submitLabel="Salvar IA OpenAI">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Chave da API da OpenAI" hint={saved(ai.secrets.apiKey)}><Input name="apiKey" type="password" autoComplete="new-password" /></Field>
            <Field label="Modelo padrão de novos agentes"><Select name="model" defaultValue={ai.config.model ?? MODELS[0].value}>{MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</Select></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={ai.config.enabled !== false} className="accent-orange-500" /> IA habilitada</label>
          </div>
        </ActionForm>
        <div className="mt-3"><ActionForm action={testOpenAIAction} submitLabel="Testar conexão OpenAI" variant="secondary" inline /></div>
        {ai.row?.lastError && <p className="mt-2 text-xs text-red-300">Último erro: {ai.row.lastError}</p>}
      </Card>

      <Card title="AppBarber" subtitle={`Última verificação: ${ab.row?.lastCheckAt ? formatDateTimeBR(ab.row.lastCheckAt) : "nunca"} · Última sincronização: ${ab.row?.lastSyncAt ? formatDateTimeBR(ab.row.lastSyncAt) : "nunca"}`} action={status(ab.row)}>
        <Alert title="API de parceiros do AppBarber">
          Integração pela API oficial (<span className="font-mono">api.appbarber.com</span>, chave no cabeçalho X-API-Key).
          Cada requisição bem-sucedida é <b>cobrada pelo AppBarber</b> (limite de 1.000/hora) e a API exige que as chamadas venham de um <b>IP fixo</b> liberado por eles.
          Informe o <b>código do estabelecimento</b> de cada unidade em <Link href="/unidades" className="underline">Unidades</Link>.
        </Alert>
        <div className="mt-4">
          <ActionForm action={saveAppBarberAction} submitLabel="Salvar AppBarber">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="URL da API" hint="Padrão: https://api.appbarber.com. Usando a ponte com IP fixo, coloque aqui o endereço da ponte."><Input name="baseUrl" defaultValue={ab.config.baseUrl ?? APPBARBER_DEFAULT_BASE} /></Field>
              <Field label="Chave da API (X-API-Key)" hint={saved(ab.secrets.apiKey)}><Input name="apiKey" type="password" autoComplete="new-password" /></Field>
              <Field label="Sincronização automática" hint="Catálogo e cancelamentos. Cada sincronização gasta requisições pagas.">
                <Select name="syncIntervalMin" defaultValue={String(ab.config.syncIntervalMin ?? 0)}>
                  <option value="0">Somente manual</option><option value="360">A cada 6 horas</option><option value="720">A cada 12 horas</option><option value="1440">1 vez por dia</option>
                </Select>
              </Field>
            </div>
          </ActionForm>
          <div className="mt-3 flex flex-wrap gap-2">
            <ActionForm action={testAppBarberAction} submitLabel="Testar conexão" variant="secondary" inline />
            <ActionForm action={syncAppBarberAction} submitLabel="Sincronizar agora" variant="secondary" inline />
          </div>
          {ab.row?.lastError && <p className="mt-2 text-xs text-red-300">Último erro: {ab.row.lastError}</p>}
        </div>
        <div className="mt-4">
          <Table head={["Operação", "Situação", "Detalhe"]}>
            {APPBARBER_OPERATIONS.map((o) => (
              <tr key={o.op}>
                <Td className="text-white">{o.label}</Td>
                <Td>{o.status === "ATIVA" ? <Badge color="green">Ativa</Badge> : o.status === "SEM_SUPORTE_NA_API" ? <Badge color="red">Não existe na API</Badge> : <Badge color="yellow">Não ativada</Badge>}</Td>
                <Td className="text-xs">{o.note}</Td>
              </tr>
            ))}
          </Table>
        </div>
      </Card>

      <Card title="Registro de erros e eventos (AppBarber e OpenAI)">
        <Table head={["Quando", "Integração", "Nível", "Mensagem", "Detalhes"]} empty="Sem registros.">
          {logs.map((l) => (
            <tr key={l.id}>
              <Td>{formatDateTimeBR(l.createdAt)}</Td><Td>{l.provider}</Td>
              <Td><Badge color={l.level === "error" ? "red" : l.level === "warn" ? "yellow" : "gray"}>{l.level}</Badge></Td>
              <Td className="text-white">{l.message}</Td>
              <Td className="max-w-md truncate font-mono text-xs">{l.details ? JSON.stringify(l.details) : ""}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
