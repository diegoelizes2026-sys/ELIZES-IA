import Link from "next/link";
import { CheckCircle2, CircleDashed, ExternalLink, Smartphone } from "lucide-react";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { getIntegration, DEFAULT_GRAPH_VERSION, type WhatsAppConfig, type WhatsAppSecrets } from "@/lib/integrations";
import { pendingConfig, SYNC_WINDOW_MS } from "@/lib/meta-signup";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Alert, Input, Field, Table, Td, type BadgeColor } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { ConnectButton } from "./connect-button";
import { refreshOfficialAction, registerOfficialAction, syncOfficialAction, disconnectOfficialAction } from "../actions";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; color: BadgeColor }> = {
  CONECTADO: { label: "Conectado (confirmado pela Meta)", color: "green" },
  PENDENTE_REGISTRO: { label: "Aguardando registro", color: "yellow" },
  PENDENTE: { label: "Pendente", color: "yellow" },
  ERRO: { label: "Erro", color: "red" },
  DESCONECTADO: { label: "Desconectado", color: "gray" },
  DESATIVADO: { label: "Desativado", color: "gray" },
};
const SYNC_LABEL: Record<string, string> = { NAO_SOLICITADA: "não solicitada", SOLICITADA: "solicitada à Meta", EM_ANDAMENTO: "em andamento", CONCLUIDA: "concluída", RECUSADA: "recusada no celular", ERRO: "erro" };

export default async function ConectarWhatsAppPage() {
  const user = await requireUser("numbers.manage");
  const [wa, units, numbers, logs] = await Promise.all([
    getIntegration<WhatsAppConfig, WhatsAppSecrets>(user.organizationId, "WHATSAPP"),
    visibleUnits(user),
    prisma.whatsAppNumber.findMany({ where: { organizationId: user.organizationId, connectionMethod: "EMBEDDED_SIGNUP" }, include: { unit: true }, orderBy: [{ active: "desc" }, { connectedAt: "desc" }] }),
    prisma.integrationLog.findMany({ where: { organizationId: user.organizationId, provider: "WHATSAPP" }, orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  const appUrl = process.env.APP_URL;
  const checklist = pendingConfig(wa.config, wa.secrets, appUrl);
  const ready = checklist.every((c) => c.ok);
  const webhookUrl = `${appUrl ?? ""}/api/webhooks/whatsapp`;
  const domain = appUrl ? new URL(appUrl).host : "—";
  const org = await prisma.organization.findUnique({ where: { id: user.organizationId }, select: { name: true } });

  return (
    <div className="space-y-6">
      <PageHeader title="Conectar WhatsApp" subtitle="Conexão oficial pela WhatsApp Business Platform (Cloud API) da Meta, com coexistência do app WhatsApp Business quando a Meta permitir.">
        <Link href="/whatsapp" className="text-sm text-brand-500 hover:underline">Todos os números →</Link>
      </PageHeader>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card title="Conectar WhatsApp Oficial" subtitle={`Empresa: ${org?.name ?? "—"}`}>
          <ConnectButton appId={wa.config.appId} configId={wa.config.configId} version={wa.config.graphVersion || DEFAULT_GRAPH_VERSION} ready={ready}
            units={units.map((u) => ({ id: u.id, name: shortUnit(u.name) }))} />
        </Card>

        <Card title={ready ? "Configuração da Meta completa" : "O que falta configurar"} subtitle="Itens exigidos pela Meta para o cadastro incorporado.">
          <ul className="space-y-2 text-sm">
            {checklist.map((c) => (
              <li key={c.key} className="flex gap-2">
                {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /> : <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />}
                <span><span className={c.ok ? "text-ink-300" : "font-medium text-white"}>{c.label}</span>{!c.ok && <span className="block text-xs text-ink-400">{c.help}</span>}</span>
              </li>
            ))}
            <li className="flex gap-2">
              <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" />
              <span className="text-xs text-ink-400">
                <b className="text-ink-300">Fora do sistema (verifique no painel da Meta):</b> o app precisa ser de um <b>Provedor de Tecnologia</b> ou <b>Parceiro de Soluções</b> com
                verificação empresarial e permissões <i>whatsapp_business_management</i> e <i>whatsapp_business_messaging</i> aprovadas; “Login com o SDK do JavaScript” ativo;
                domínio <span className="font-mono">{domain}</span> em “Domínios permitidos”; e a forma de pagamento do cliente no WhatsApp Manager.
              </span>
            </li>
          </ul>
          {!ready && <p className="mt-3 text-xs"><Link href="/integracoes" className="text-brand-500 hover:underline">Preencher em Integrações → WhatsApp</Link></p>}
          <div className="mt-4 space-y-2 border-t border-ink-700 pt-3 text-xs">
            <Field label="URL do webhook (callback)"><Input readOnly value={webhookUrl} /></Field>
            <p className="text-ink-400">Campos a assinar no app: <span className="font-mono">messages, smb_message_echoes, history, smb_app_state_sync, account_update</span>.</p>
          </div>
        </Card>
      </div>

      {numbers.length === 0 ? (
        <Card><p className="flex items-center gap-2 text-sm text-ink-400"><Smartphone className="h-4 w-4" /> Nenhum número conectado pelo botão oficial ainda. Status: <b className="text-ink-300">não conectado</b>.</p></Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {numbers.map((n) => {
            const st = STATUS[n.status] ?? { label: n.status, color: "gray" as BadgeColor };
            const syncOpen = Boolean(n.isOnBizApp && n.connectedAt && Date.now() - n.connectedAt.getTime() < SYNC_WINDOW_MS);
            const canSync = syncOpen && [n.contactsSyncStatus, n.historySyncStatus].some((s) => !s || s === "NAO_SOLICITADA" || s === "ERRO");
            return (
              <Card key={n.id} title={n.verifiedName ?? n.label} subtitle={`${n.unit ? shortUnit(n.unit.name) : "Todas as unidades"} · ${n.isOnBizApp ? "Coexistência com o app WhatsApp Business" : "Somente API"}`} action={<Badge color={st.color}>{st.label}</Badge>}>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <dt className="text-ink-400">Número conectado</dt><dd className="font-medium text-white">{n.displayNumber ?? "—"}</dd>
                  <dt className="text-ink-400">Conta WhatsApp Business</dt><dd className="text-white">{n.wabaName ?? "—"} <span className="font-mono text-ink-400">({n.wabaId})</span></dd>
                  <dt className="text-ink-400">Plataforma (Meta)</dt><dd className="text-white">{n.platformType ?? "—"}</dd>
                  <dt className="text-ink-400">Qualidade</dt><dd className="text-white">{n.qualityRating ?? "—"}</dd>
                  <dt className="text-ink-400">Conectado em</dt><dd className="text-white">{n.connectedAt ? formatDateTimeBR(n.connectedAt) : "—"}</dd>
                  <dt className="text-ink-400">Última sincronização</dt><dd className="text-white">{n.lastSyncAt ? formatDateTimeBR(n.lastSyncAt) : "—"}</dd>
                  <dt className="text-ink-400">Token</dt><dd className="text-white">{n.tokenEnc ? `criptografado · ${n.tokenExpiresAt ? `expira ${formatDateTimeBR(n.tokenExpiresAt)}` : "sem expiração informada"}` : "removido"}</dd>
                  {n.isOnBizApp && <>
                    <dt className="text-ink-400">Contatos do app</dt><dd className="text-white">{SYNC_LABEL[n.contactsSyncStatus ?? "NAO_SOLICITADA"] ?? n.contactsSyncStatus}</dd>
                    <dt className="text-ink-400">Histórico (180 dias)</dt><dd className="text-white">{SYNC_LABEL[n.historySyncStatus ?? "NAO_SOLICITADA"] ?? n.historySyncStatus}{n.historyProgress != null ? ` · ${n.historyProgress}%` : ""}</dd>
                  </>}
                  {n.disconnectedAt && <><dt className="text-ink-400">Desconectado em</dt><dd className="text-white">{formatDateTimeBR(n.disconnectedAt)} · {n.disconnectReason}</dd></>}
                </dl>
                {n.historyProgress != null && n.historyProgress < 100 && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-700"><div className="h-full bg-brand-500" style={{ width: `${n.historyProgress}%` }} /></div>}
                {n.lastError && <p className="mt-2 text-xs text-red-300">Último erro: {n.lastError}</p>}

                {n.status === "PENDENTE_REGISTRO" && n.tokenEnc && (
                  <div className="mt-3 rounded-xl border border-ink-700 p-3">
                    <ActionForm action={registerOfficialAction} submitLabel="Registrar número na Cloud API">
                      <input type="hidden" name="id" value={n.id} />
                      <Field label="PIN de 6 dígitos (verificação em duas etapas)" hint="Se o número ainda não tem PIN, o valor informado passa a ser o PIN. Não é armazenado."><Input name="pin" inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="off" required /></Field>
                    </ActionForm>
                  </div>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  {n.tokenEnc && <ActionForm action={refreshOfficialAction} submitLabel="Atualizar status na Meta" variant="secondary" inline><input type="hidden" name="id" value={n.id} /></ActionForm>}
                  {n.tokenEnc && canSync && <ActionForm action={syncOfficialAction} submitLabel="Sincronizar contatos e histórico" variant="secondary" inline><input type="hidden" name="id" value={n.id} /></ActionForm>}
                </div>
                {n.isOnBizApp && !syncOpen && n.status === "CONECTADO" && <p className="mt-2 text-[11px] text-ink-400">A janela de 24h para iniciar a sincronização terminou (regra da Meta).</p>}

                {n.active && (
                  <details className="mt-3 rounded-xl border border-red-500/30 p-3 text-xs">
                    <summary className="cursor-pointer text-red-300">Desconectar</summary>
                    <div className="mt-2 space-y-2">
                      <p className="text-ink-400">Cancela a assinatura dos webhooks e apaga o token deste sistema. O WhatsApp do celular não é alterado.{n.isOnBizApp && " Para encerrar a coexistência na Meta, o próprio titular faz no app: Configurações → Conta → Plataforma comercial → Desconectar."}</p>
                      <ActionForm action={disconnectOfficialAction} submitLabel="Confirmar desconexão" variant="danger">
                        <input type="hidden" name="id" value={n.id} />
                        <label className="flex items-center gap-2"><input type="checkbox" name="confirm" className="accent-orange-500" /> Entendo que as mensagens deste número deixam de chegar aqui.</label>
                      </ActionForm>
                    </div>
                  </details>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Card title="Como funciona" subtitle="Somente recursos oficiais da Meta. Sem QR Code de WhatsApp Web, sem automação não oficial.">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-300">
          <li>Clique em <b>Conectar WhatsApp Oficial</b>: abre a janela da Meta (login no Facebook).</li>
          <li>Escolha o portfólio empresarial, a conta WhatsApp Business e o número.</li>
          <li>Coexistência: a Meta confere se o número é elegível (app WhatsApp Business 2.24.17 ou mais novo, conta ativa) e pede para ler um QR Code <b>dentro do app</b> no celular. Se não for elegível, a própria janela informa o motivo e nada muda no celular.</li>
          <li>Ao concluir, o servidor troca o código por um token, confere o número na Meta, assina os webhooks e só então mostra “Conectado”.</li>
          <li>Coexistência: em seguida pedimos à Meta os contatos e o histórico (prazo de 24h; o titular pode recusar o histórico no celular).</li>
        </ol>
        <p className="mt-3 text-xs text-ink-400">
          Documentação oficial: <a className="inline-flex items-center gap-1 text-brand-500 hover:underline" href="https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users" target="_blank" rel="noreferrer">Coexistência <ExternalLink className="h-3 w-3" /></a>
          {" · "}<a className="inline-flex items-center gap-1 text-brand-500 hover:underline" href="https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions/" target="_blank" rel="noreferrer">Cadastro incorporado <ExternalLink className="h-3 w-3" /></a>
        </p>
      </Card>

      <Card title="Registro da integração" subtitle="Últimos eventos (tokens nunca são registrados).">
        <Table head={["Quando", "Nível", "Mensagem"]} empty="Sem registros.">
          {logs.map((l) => (
            <tr key={l.id}>
              <Td>{formatDateTimeBR(l.createdAt)}</Td>
              <Td><Badge color={l.level === "error" ? "red" : l.level === "warn" ? "yellow" : "gray"}>{l.level}</Badge></Td>
              <Td className="text-white">{l.message}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Alert color="blue">Números cadastrados manualmente (Phone Number ID + token de usuário do sistema) continuam em <Link href="/whatsapp" className="underline">Números WhatsApp</Link>.</Alert>
    </div>
  );
}
