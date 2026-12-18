import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getIntegration, DEFAULT_GRAPH_VERSION, type WhatsAppConfig, type WhatsAppSecrets } from "@/lib/integrations";
import { decryptJson } from "@/lib/crypto";
import { formatPhone } from "@/lib/phone";
import { formatDateTimeBR } from "@/lib/time";
import { DEMO_PREFIX } from "@/lib/wa-demo";
import { Card, PageHeader, Badge, Table, Td, Field, Input, Select, Textarea, Alert, type BadgeColor } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { verifyDemoAction, sendDemoAction } from "./actions";

type SP = Promise<Record<string, string | undefined>>;

const STATUS: Record<string, { text: string; color: BadgeColor; hint: string }> = {
  pendente: { text: "Enviando…", color: "gray", hint: "Pedido em andamento" },
  aceita: { text: "Aceita pela Meta", color: "yellow", hint: "A API devolveu o wamid; aguardando o webhook" },
  enviada: { text: "Enviada", color: "blue", hint: "Webhook: saiu dos servidores da Meta" },
  entregue: { text: "Entregue", color: "green", hint: "Webhook: chegou no aparelho" },
  lida: { text: "Lida", color: "green", hint: "Webhook: o destinatário abriu" },
  falhou: { text: "Falhou", color: "red", hint: "Erro devolvido pela API ou pelo webhook" },
};

export default async function DemoPage({ searchParams }: { searchParams: SP }) {
  const user = await requireUser("numbers.manage");
  const sp = await searchParams;
  const org = user.organizationId;
  const [wa, numbers] = await Promise.all([
    getIntegration<WhatsAppConfig, WhatsAppSecrets>(org, "WHATSAPP"),
    prisma.whatsAppNumber.findMany({ where: { organizationId: org, active: true }, include: { unit: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const usable = numbers.filter((n) => !!decryptJson<{ accessToken?: string }>(n.tokenEnc)?.accessToken || !!wa.secrets.accessToken);
  const selected = usable.find((n) => n.id === sp.numero) ?? usable[0] ?? null;
  const webhookUrl = `${process.env.APP_URL ?? ""}/api/webhooks/whatsapp`;

  const history = selected
    ? await prisma.message.findMany({ where: { dedupeKey: { startsWith: DEMO_PREFIX }, conversation: { organizationId: org, whatsappNumberId: selected.id } }, include: { conversation: true }, orderBy: { createdAt: "desc" }, take: 20 })
    : [];
  const convIds = [...new Set(history.map((m) => m.conversationId))];
  const replies = convIds.length
    ? await prisma.message.findMany({ where: { conversationId: { in: convIds }, direction: "IN" }, include: { conversation: true }, orderBy: { createdAt: "desc" }, take: 10 })
    : [];
  const waiting = history.some((m) => ["pendente", "aceita", "enviada"].includes(m.status) && Date.now() - m.createdAt.getTime() < 10 * 60000);

  return (
    <>
      {waiting && <AutoRefresh ms={3000} />}
      <PageHeader title="Demonstração WhatsApp" subtitle="Envio real pela WhatsApp Cloud API oficial da Meta, com confirmação pelo webhook. Use para gravar o vídeo da análise da permissão whatsapp_business_messaging." />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Integração" subtitle="WhatsApp Business Platform · Cloud API (Meta)" className="lg:col-span-1">
          <dl className="space-y-2 text-sm">
            <div><dt className="text-xs text-ink-400">API</dt><dd>graph.facebook.com · {wa.config.graphVersion || DEFAULT_GRAPH_VERSION}</dd></div>
            <div><dt className="text-xs text-ink-400">App ID</dt><dd>{wa.config.appId || <span className="text-ink-400">não informado</span>}</dd></div>
            <div><dt className="text-xs text-ink-400">Webhook (callback)</dt><dd className="break-all font-mono text-xs">{webhookUrl}</dd></div>
            <div><dt className="text-xs text-ink-400">Credenciais</dt><dd>Criptografadas no servidor; nunca enviadas ao navegador.</dd></div>
          </dl>
          {usable.length > 0 && (
            <form className="mt-4 space-y-2" method="get">
              <Field label="Número remetente">
                <Select name="numero" defaultValue={selected?.id}>
                  {usable.map((n) => <option key={n.id} value={n.id}>{n.label} · {n.displayNumber ?? n.phoneNumberId}{n.unit ? ` · ${n.unit.name}` : ""}</option>)}
                </Select>
              </Field>
              <button className="text-xs text-brand-400 hover:underline">Trocar número</button>
            </form>
          )}
        </Card>

        <div className="space-y-4 lg:col-span-2">
          {!selected ? (
            <Alert title="Nenhum número com token cadastrado">
              Para a demonstração, cadastre o <b>número de teste da Meta</b> (App Dashboard → WhatsApp → Configuração da API: Phone Number ID, WABA ID e token) em{" "}
              <Link className="underline" href="/whatsapp">Números WhatsApp → Cadastro manual</Link>, ou conecte um número pelo cadastro incorporado. Nada é enviado sem um número real.
            </Alert>
          ) : (
            <>
              <Card title="1. Verificar conexão" subtitle={`Consulta real à Meta para ${selected.label} (somente leitura).`}>
                <ActionForm action={verifyDemoAction} submitLabel="Verificar conexão" variant="secondary" inline>
                  <input type="hidden" name="numberId" value={selected.id} />
                </ActionForm>
              </Card>

              <Card title="2. Enviar mensagem de demonstração" subtitle="O destinatário precisa estar autorizado: no número de teste da Meta, cadastre-o em Configuração da API → Para (até 5 números).">
                <ActionForm action={sendDemoAction} submitLabel="Enviar mensagem de demonstração">
                  <input type="hidden" name="numberId" value={selected.id} />
                  <Field label="WhatsApp de teste autorizado"><Input name="to" required inputMode="tel" placeholder="(85) 99999-9999" autoComplete="off" /></Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="flex items-start gap-2 rounded-xl border border-ink-700 p-3 text-sm">
                      <input type="radio" name="mode" value="template" defaultChecked className="mt-1 accent-orange-500" />
                      <span><b>Modelo aprovado</b><span className="block text-xs text-ink-400">Funciona a qualquer momento. Padrão: hello_world (en_US), que já vem aprovado na conta de teste.</span></span>
                    </label>
                    <label className="flex items-start gap-2 rounded-xl border border-ink-700 p-3 text-sm">
                      <input type="radio" name="mode" value="text" className="mt-1 accent-orange-500" />
                      <span><b>Texto livre</b><span className="block text-xs text-ink-400">Só até 24h depois de o celular de teste mandar uma mensagem para este número (regra da Meta).</span></span>
                    </label>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Nome do modelo"><Input name="templateName" defaultValue="hello_world" autoComplete="off" /></Field>
                    <Field label="Idioma do modelo"><Input name="templateLang" defaultValue="en_US" autoComplete="off" /></Field>
                  </div>
                  <Field label="Texto (modo texto livre)"><Textarea name="text" defaultValue="Olá! Esta é uma mensagem de demonstração do Seu Elizes IA enviada pela WhatsApp Cloud API." /></Field>
                </ActionForm>
              </Card>
            </>
          )}
        </div>
      </div>

      {selected && (
        <>
          <Card className="mt-4" title="3. Histórico e status real" subtitle={waiting ? "Atualizando a cada 3 s enquanto aguarda o webhook…" : "Status gravado a partir da resposta da API e dos webhooks da Meta."}>
            <Table head={["Quando", "Para", "Conteúdo", "ID da mensagem (wamid)", "Status", "Detalhe"]} empty="Nenhum envio de demonstração ainda.">
              {history.map((m) => {
                const st = STATUS[m.status] ?? { text: m.status, color: "gray" as BadgeColor, hint: "" };
                return (
                  <tr key={m.id}>
                    <Td className="whitespace-nowrap">{formatDateTimeBR(m.createdAt)}</Td>
                    <Td className="whitespace-nowrap">{formatPhone(m.conversation.phone)}</Td>
                    <Td className="max-w-xs truncate">{m.body}</Td>
                    <Td className="font-mono text-xs">{m.waMessageId ? `${m.waMessageId.slice(0, 28)}…` : "—"}</Td>
                    <Td><Badge color={st.color}>{st.text}</Badge></Td>
                    <Td className="text-xs text-ink-400">{m.error ?? st.hint}</Td>
                  </tr>
                );
              })}
            </Table>
            <p className="mt-3 text-xs text-ink-400">
              <b>Aceita pela Meta</b> = a API devolveu o identificador (wamid). <b>Enviada, Entregue e Lida</b> só aparecem quando o webhook da Meta confirma.
              Se ficar em &quot;Aceita&quot;, confira se o webhook está assinado no app com o campo <code>messages</code>.
            </p>
          </Card>

          <Card className="mt-4" title="Respostas recebidas pelo webhook" subtitle="Mensagens que o número de teste enviou de volta (recebidas de verdade pelo webhook).">
            <Table head={["Quando", "De", "Mensagem"]} empty="Nenhuma resposta recebida ainda. Responda pelo celular de teste para ver aqui.">
              {replies.map((m) => (
                <tr key={m.id}>
                  <Td className="whitespace-nowrap">{formatDateTimeBR(m.createdAt)}</Td>
                  <Td className="whitespace-nowrap">{formatPhone(m.conversation.phone)}</Td>
                  <Td>{m.body}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </>
  );
}
