import Link from "next/link";
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { listTemplates, clickToChatLink, type WaTemplate } from "@/lib/whatsapp";
import { getIntegration, type WhatsAppSecrets } from "@/lib/integrations";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Input, Select, Field, Alert, Table, Td, type BadgeColor, statusText } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { saveNumberAction, checkNumberAction, toggleNumberAction } from "./actions";

const STATUS_COLOR: Record<string, BadgeColor> = { CONECTADO: "green", PENDENTE: "yellow", PENDENTE_REGISTRO: "yellow", ERRO: "red", DESATIVADO: "gray", DESCONECTADO: "gray" };

export default async function WhatsAppPage({ searchParams }: { searchParams: Promise<{ modelos?: string; editar?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("numbers.manage");
  const [numbers, units, agents, wa, logs] = await Promise.all([
    prisma.whatsAppNumber.findMany({ where: { organizationId: user.organizationId }, include: { unit: true, defaultAgent: true, _count: { select: { conversations: true } } }, orderBy: [{ active: "desc" }, { label: "asc" }] }),
    visibleUnits(user),
    prisma.agent.findMany({ where: { organizationId: user.organizationId }, orderBy: { name: "asc" } }),
    getIntegration<Record<string, unknown>, WhatsAppSecrets>(user.organizationId, "WHATSAPP"),
    prisma.integrationLog.findMany({ where: { organizationId: user.organizationId, provider: "WHATSAPP" }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const appUrl = process.env.APP_URL ?? "";
  const webhookUrl = `${appUrl}/api/webhooks/whatsapp`;
  const missing = [!wa.secrets.appSecret && "App Secret", !wa.secrets.verifyToken && "Verify Token", !wa.secrets.accessToken && "Token de acesso padrão"].filter(Boolean) as string[];

  let templates: WaTemplate[] | null = null, templatesError: string | null = null;
  const tplNumber = numbers.find((n) => n.id === sp.modelos);
  if (tplNumber) {
    try { templates = await listTemplates(tplNumber.id); } catch (e) { templatesError = (e as Error).message; }
  }
  const qrs = Object.fromEntries(await Promise.all(numbers.filter((n) => n.displayNumber).map(async (n) => [n.id, await QRCode.toDataURL(clickToChatLink(n.displayNumber!), { margin: 1, width: 160, color: { dark: "#000000", light: "#ffffff" } })])));
  const editing = numbers.find((n) => n.id === sp.editar);

  return (
    <div className="space-y-6">
      <PageHeader title="Números WhatsApp" subtitle="Números conectados pela API oficial do WhatsApp Business (Cloud API da Meta). Um ou mais números por unidade.">
        <Link href="/whatsapp/conectar" className="rounded-xl bg-brand-500 px-4 py-2 text-sm font-semibold text-black hover:bg-brand-400">Conectar WhatsApp Oficial</Link>
      </PageHeader>

      <Alert color="blue" title="Como funciona a conexão">
        A conexão é feita pela <b>API oficial</b>: cada número é registrado na sua conta WhatsApp Business (WABA) no Meta Business Manager e aqui você informa o
        <i> Phone Number ID</i> e o <i>WABA ID</i>. A Cloud API <b>não usa leitura de QR Code</b> para conectar — o QR Code abaixo é apenas o link oficial
        “clique para conversar” (wa.me), para clientes iniciarem conversa. Automação não oficial (WhatsApp Web) não é utilizada.
      </Alert>

      {missing.length > 0 && <Alert title="Configuração da Meta incompleta">Falta: {missing.join(", ")}. Preencha em <Link href="/integracoes" className="underline">Integrações → WhatsApp</Link>. Sem isso, nenhuma mensagem é enviada ou recebida.</Alert>}

      <Card title="Webhook (configure no app da Meta)">
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <Field label="URL de retorno (callback)"><Input readOnly value={webhookUrl} /></Field>
          <Field label="Token de verificação"><Input readOnly value={wa.secrets.verifyToken ? "configurado (em Integrações)" : "não configurado"} /></Field>
        </div>
        <p className="mt-2 text-xs text-ink-400">Assine os campos <b>messages</b> e, para coexistência, <b>smb_message_echoes, history, smb_app_state_sync, account_update</b>. A URL precisa ser HTTPS pública{appUrl.startsWith("http://localhost") ? " — em desenvolvimento (localhost) a Meta não consegue entregar mensagens" : ""}.</p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {numbers.map((n) => (
          <Card key={n.id} title={n.label} subtitle={`${n.unit ? shortUnit(n.unit.name) : "Número geral da empresa"} · ${n._count.conversations} conversas`} action={<Badge color={STATUS_COLOR[n.status] ?? "gray"}>{statusText(n.status)}</Badge>}>
            <div className="flex gap-4">
              <dl className="grid flex-1 grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <dt className="text-ink-400">Número</dt><dd className="text-white">{n.displayNumber ?? "— (verifique)"}</dd>
                <dt className="text-ink-400">Nome verificado</dt><dd className="text-white">{n.verifiedName ?? "—"}</dd>
                <dt className="text-ink-400">Qualidade</dt><dd className="text-white">{n.qualityRating ?? "—"}</dd>
                <dt className="text-ink-400">Phone Number ID</dt><dd className="font-mono text-white">{n.phoneNumberId}</dd>
                <dt className="text-ink-400">WABA ID</dt><dd className="font-mono text-white">{n.wabaId}</dd>
                <dt className="text-ink-400">Token</dt><dd className="text-white">{n.tokenEnc ? "próprio (criptografado)" : "padrão da empresa"}</dd>
                <dt className="text-ink-400">Agente padrão</dt><dd className="text-white">{n.defaultAgent?.name ?? "automático (por unidade)"}</dd>
                <dt className="text-ink-400">Última verificação</dt><dd className="text-white">{n.lastCheckAt ? formatDateTimeBR(n.lastCheckAt) : "nunca"}</dd>
              </dl>
              {qrs[n.id] && (
                <div className="text-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrs[n.id]} alt="QR Code wa.me" className="h-28 w-28 rounded-lg" />
                  <div className="mt-1 text-[10px] text-ink-400">wa.me (para clientes)</div>
                </div>
              )}
            </div>
            {n.lastError && <p className="mt-2 text-xs text-red-300">Último erro: {n.lastError}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionForm action={checkNumberAction} submitLabel="Verificar na Meta" inline><input type="hidden" name="id" value={n.id} /></ActionForm>
              <Link href={`/whatsapp?modelos=${n.id}`} className="rounded-xl border border-ink-600 bg-ink-800 px-3.5 py-2 text-sm text-white">Modelos aprovados</Link>
              <Link href={`/whatsapp?editar=${n.id}`} className="rounded-xl border border-ink-600 bg-ink-800 px-3.5 py-2 text-sm text-white">Editar</Link>
              <ActionForm action={toggleNumberAction} submitLabel={n.active ? "Desativar" : "Reativar"} variant={n.active ? "danger" : "secondary"} inline><input type="hidden" name="id" value={n.id} /></ActionForm>
            </div>
          </Card>
        ))}
        {numbers.length === 0 && <Card><p className="text-sm text-ink-400">Nenhum número conectado ainda.</p></Card>}
      </div>

      {tplNumber && (
        <Card title={`Modelos de mensagem — ${tplNumber.label}`} subtitle="Lidos em tempo real da sua conta na Meta. Mensagens fora da janela de 24h só podem usar modelos APROVADOS.">
          {templatesError ? <Alert color="red">Não foi possível consultar: {templatesError}</Alert> : (
            <Table head={["Nome", "Categoria", "Idioma", "Status", "Texto"]} empty="Nenhum modelo cadastrado na WABA.">
              {templates!.map((t) => (
                <tr key={`${t.name}-${t.language}`}>
                  <Td className="font-mono text-white">{t.name}</Td><Td>{t.category}</Td><Td>{t.language}</Td>
                  <Td><Badge color={t.status === "APPROVED" ? "green" : t.status === "REJECTED" ? "red" : "yellow"}>{statusText(t.status)}</Badge></Td>
                  <Td className="max-w-md text-xs">{t.body}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      <Card title={editing ? `Editar ${editing.label}` : "Cadastro manual (avançado)"} subtitle={editing ? undefined : "Prefira o botão “Conectar WhatsApp Oficial”. Use este formulário só se você já tem Phone Number ID, WABA ID e token de usuário do sistema."} className="max-w-3xl">
        <ActionForm action={saveNumberAction} submitLabel={editing ? "Salvar" : "Cadastrar número"} resetOnSuccess={!editing}>
          {editing && <input type="hidden" name="id" value={editing.id} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome interno"><Input name="label" defaultValue={editing?.label} placeholder="Ex.: Recepção Aquiraz" required /></Field>
            <Field label="Unidade"><Select name="unitId" defaultValue={editing?.unitId ?? ""}><option value="">Geral (todas)</option>{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
            <Field label="Phone Number ID" hint="Meta Business → WhatsApp → Configuração da API."><Input name="phoneNumberId" defaultValue={editing?.phoneNumberId} inputMode="numeric" required /></Field>
            <Field label="WhatsApp Business Account ID (WABA)"><Input name="wabaId" defaultValue={editing?.wabaId} inputMode="numeric" required /></Field>
            <Field label="Token de acesso próprio (opcional)" hint={editing?.tokenEnc ? "Já existe um token salvo. Deixe vazio para manter." : "Vazio = usa o token padrão da empresa. Fica criptografado e nunca é exibido."}><Input name="token" type="password" autoComplete="new-password" /></Field>
            <Field label="Agente de IA padrão"><Select name="defaultAgentId" defaultValue={editing?.defaultAgentId ?? ""}><option value="">Automático (agente ativo da unidade)</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.active ? "" : " (desativado)"}</option>)}</Select></Field>
          </div>
        </ActionForm>
      </Card>

      <Card title="Histórico de conexão e erros">
        <Table head={["Quando", "Nível", "Mensagem", "Detalhes"]} empty="Sem registros.">
          {logs.map((l) => (
            <tr key={l.id}>
              <Td>{formatDateTimeBR(l.createdAt)}</Td>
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
