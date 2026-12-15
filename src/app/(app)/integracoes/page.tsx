import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getIntegration, DEFAULT_GRAPH_VERSION, type AppBarberConfig, type AppBarberSecrets, type ClaudeConfig, type ClaudeSecrets, type WhatsAppConfig, type WhatsAppSecrets } from "@/lib/integrations";
import { APPBARBER_OPERATIONS, APPBARBER_IMPLEMENTED } from "@/lib/appbarber";
import { MODELS } from "@/lib/agents";
import { maskSecret } from "@/lib/crypto";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Input, Select, Field, Alert, Table, Td, type BadgeColor } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { saveWhatsAppAction, saveClaudeAction, testClaudeAction, saveAppBarberAction, testAppBarberAction, syncAppBarberAction } from "./actions";

const ST: Record<string, BadgeColor> = { OK: "green", ERRO: "red", NAO_CONFIGURADA: "yellow" };
const saved = (v?: string) => (v ? `Salvo: ${maskSecret(v)} — deixe vazio para manter` : "Não configurado");

export default async function IntegracoesPage() {
  const user = await requireUser("integrations.manage");
  const org = user.organizationId;
  const [wa, ai, ab, logs] = await Promise.all([
    getIntegration<WhatsAppConfig, WhatsAppSecrets>(org, "WHATSAPP"),
    getIntegration<ClaudeConfig, ClaudeSecrets>(org, "CLAUDE"),
    getIntegration<AppBarberConfig, AppBarberSecrets>(org, "APPBARBER"),
    prisma.integrationLog.findMany({ where: { organizationId: org, provider: { in: ["APPBARBER", "CLAUDE"] } }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const status = (r: typeof wa.row) => <Badge color={ST[r?.status ?? "NAO_CONFIGURADA"] ?? "gray"}>{r?.status ?? "NAO_CONFIGURADA"}</Badge>;

  return (
    <div className="space-y-6">
      <PageHeader title="Integrações" subtitle="Credenciais ficam criptografadas no servidor (AES-256-GCM) e nunca são enviadas ao navegador." />

      <Card title="WhatsApp Business Platform (Meta)" subtitle="Dados do app da Meta e token de acesso padrão usado pelos números." action={status(wa.row)}>
        <ActionForm action={saveWhatsAppAction} submitLabel="Salvar WhatsApp">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="App ID" hint="Necessário para o botão “Conectar WhatsApp Oficial” (cadastro incorporado)."><Input name="appId" inputMode="numeric" defaultValue={wa.config.appId ?? ""} /></Field>
            <Field label="ID da configuração (Facebook Login for Business)" hint="Criada a partir do modelo de Cadastro incorporado do WhatsApp."><Input name="configId" inputMode="numeric" defaultValue={wa.config.configId ?? ""} /></Field>
            <Field label="Versão da Graph API"><Input name="graphVersion" defaultValue={wa.config.graphVersion ?? DEFAULT_GRAPH_VERSION} /></Field>
            <Field label="Token permanente de usuário do sistema (opcional)" hint={`${saved(wa.secrets.accessToken)}. Só para números cadastrados manualmente; o cadastro incorporado gera um token por cliente.`}><Input name="accessToken" type="password" autoComplete="off" /></Field>
            <Field label="App Secret" hint={`${saved(wa.secrets.appSecret)}. Usado para validar a assinatura do webhook.`}><Input name="appSecret" type="password" autoComplete="off" /></Field>
            <Field label="Token de verificação do webhook" hint={saved(wa.secrets.verifyToken)}><Input name="verifyToken" type="password" autoComplete="off" /></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="genVerify" className="accent-orange-500" /> Gerar um token de verificação aleatório</label>
          </div>
        </ActionForm>
        <p className="mt-3 text-xs text-ink-400">Números, status e modelos aprovados: <Link href="/whatsapp" className="text-brand-400">WhatsApp</Link>.</p>
      </Card>

      <Card title="Inteligência artificial (Claude – Anthropic)" subtitle="Usada pelos agentes de IA. Sem chave, nenhuma resposta automática é enviada." action={status(ai.row)}>
        <ActionForm action={saveClaudeAction} submitLabel="Salvar IA">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Chave da API" hint={saved(ai.secrets.apiKey)}><Input name="apiKey" type="password" autoComplete="off" /></Field>
            <Field label="Modelo padrão de novos agentes"><Select name="model" defaultValue={ai.config.model ?? MODELS[0].value}>{MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</Select></Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={ai.config.enabled !== false} className="accent-orange-500" /> IA habilitada</label>
          </div>
        </ActionForm>
        <div className="mt-3"><ActionForm action={testClaudeAction} submitLabel="Testar conexão" variant="secondary" inline /></div>
        {ai.row?.lastError && <p className="mt-2 text-xs text-red-300">Último erro: {ai.row.lastError}</p>}
      </Card>

      <Card title="AppBarber" subtitle={`Última verificação: ${ab.row?.lastCheckAt ? formatDateTimeBR(ab.row.lastCheckAt) : "nunca"} · Última sincronização: ${ab.row?.lastSyncAt ? formatDateTimeBR(ab.row.lastSyncAt) : "nunca"}`} action={status(ab.row)}>
        <Alert title="Documentação oficial da API não localizada">
          Não encontramos documentação pública da API do AppBarber, então nenhuma operação foi inventada. Solicite ao AppBarber o acesso à API e a documentação oficial;
          com ela, cada operação abaixo é implementada e testada. Enquanto isso, use a agenda própria do sistema e <Link href="/clientes/importar" className="underline">importe clientes e histórico</Link> exportados do AppBarber.
          Quando a agenda de uma unidade estiver no AppBarber, a IA consulta o que for possível e encaminha a conclusão para a equipe.
        </Alert>
        <div className="mt-4">
          <ActionForm action={saveAppBarberAction} submitLabel="Salvar AppBarber">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="URL base da API (HTTPS)"><Input name="baseUrl" defaultValue={ab.config.baseUrl ?? ""} placeholder="https://…" /></Field>
              <Field label="Caminho para teste de conexão"><Input name="healthPath" defaultValue={ab.config.healthPath ?? ""} placeholder="/" /></Field>
              <Field label="Sincronizar a cada (min)"><Input name="syncIntervalMin" type="number" min={15} defaultValue={ab.config.syncIntervalMin ?? 60} /></Field>
              <Field label="Cabeçalho da chave"><Input name="authHeader" defaultValue={ab.config.authHeader ?? ""} placeholder="Authorization" /></Field>
              <Field label="Prefixo"><Input name="authPrefix" defaultValue={ab.config.authPrefix ?? ""} placeholder="Bearer" /></Field>
              <Field label="Chave de integração" hint={saved(ab.secrets.apiKey)}><Input name="apiKey" type="password" autoComplete="off" /></Field>
              <Field label="Usuário (se exigido)" hint={saved(ab.secrets.username)}><Input name="username" autoComplete="off" /></Field>
              <Field label="Senha (se exigida)" hint={saved(ab.secrets.password)}><Input name="password" type="password" autoComplete="off" /></Field>
            </div>
          </ActionForm>
          <div className="mt-3 flex flex-wrap gap-2">
            <ActionForm action={testAppBarberAction} submitLabel="Testar conexão" variant="secondary" inline />
            <ActionForm action={syncAppBarberAction} submitLabel="Sincronizar agora" variant="secondary" inline />
          </div>
          {ab.row?.lastError && <p className="mt-2 text-xs text-red-300">Último erro: {ab.row.lastError}</p>}
        </div>
        <div className="mt-4">
          <Table head={["Operação", "Situação"]}>
            {APPBARBER_OPERATIONS.map((o) => (
              <tr key={o.op}><Td className="text-white">{o.label}</Td><Td>{APPBARBER_IMPLEMENTED.includes(o.op) ? <Badge color="green">Disponível</Badge> : <Badge color="yellow">Aguardando documentação oficial</Badge>}</Td></tr>
            ))}
          </Table>
        </div>
      </Card>

      <Card title="Registro de erros e eventos (AppBarber e IA)">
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
