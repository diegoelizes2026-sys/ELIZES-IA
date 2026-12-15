// Conexão oficial pelo Cadastro incorporado (Embedded Signup) da Meta, com suporte à
// Coexistência do app WhatsApp Business. Somente endpoints documentados da Graph API:
//   - GET  /oauth/access_token            (troca do código por token de integração do cliente)
//   - GET  /debug_token                   (validade/expiração do token)
//   - GET  /{PHONE_NUMBER_ID}?fields=...  (inclui is_on_biz_app e platform_type)
//   - GET  /{WABA_ID}?fields=name
//   - POST/DELETE /{WABA_ID}/subscribed_apps (assinatura dos webhooks)
//   - POST /{PHONE_NUMBER_ID}/register    (apenas números novos; nunca na coexistência)
//   - POST /{PHONE_NUMBER_ID}/smb_app_data (sincronização de contatos/histórico da coexistência)
// Tokens só existem no servidor, criptografados (AES-256-GCM). Nada é simulado:
// o status CONECTADO só é gravado depois que a Meta confirma cada etapa.
import type { Prisma, WhatsAppNumber } from "@prisma/client";
import { prisma } from "./db";
import { audit } from "./audit";
import { decryptJson, encryptJson } from "./crypto";
import { getIntegration, logIntegration, DEFAULT_GRAPH_VERSION, type WhatsAppConfig, type WhatsAppSecrets } from "./integrations";

const GRAPH = "https://graph.facebook.com";
/** A Meta só permite iniciar a sincronização da coexistência até 24h após o cadastro. */
export const SYNC_WINDOW_MS = 24 * 3600 * 1000;

export class MetaError extends Error {
  constructor(message: string, public code?: number | string, public subcode?: number, public traceId?: string) {
    super(message);
    this.name = "MetaError";
  }
}

/** Informações enviadas pela janela do Cadastro incorporado (evento WA_EMBEDDED_SIGNUP). */
export type SignupSession = {
  event: "FINISH" | "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" | "FINISH_ONLY_WABA" | string;
  phone_number_id?: string;
  waba_id?: string;
  /** Versão 5: substitui waba_id */
  messaging_account_ids?: string[];
  business_id?: string;
  is_on_biz_app?: boolean;
};

export type MetaApp = { appId: string; appSecret: string; configId?: string; version: string; verifyToken?: string };

/** O que ainda falta configurar para o botão oficial funcionar. Lista vazia = pronto. */
export function pendingConfig(config: WhatsAppConfig, secrets: WhatsAppSecrets, appUrl: string | undefined) {
  const items: { key: string; label: string; ok: boolean; help: string }[] = [
    { key: "appId", label: "App ID do app da Meta", ok: Boolean(config.appId), help: "Painel de Apps da Meta → seu app → Configurações → Básico." },
    { key: "appSecret", label: "App Secret", ok: Boolean(secrets.appSecret), help: "Mesmo local do App ID. Usado para trocar o código e validar a assinatura do webhook." },
    { key: "configId", label: "ID da configuração do Facebook Login for Business", ok: Boolean(config.configId), help: "Facebook Login for Business → Configurações → Criar a partir do modelo “WhatsApp Embedded Signup”." },
    { key: "verifyToken", label: "Token de verificação do webhook", ok: Boolean(secrets.verifyToken), help: "Gere em Integrações → WhatsApp e cole no painel do app (WhatsApp → Configuração → Webhook)." },
    { key: "https", label: "Endereço público HTTPS", ok: Boolean(appUrl?.startsWith("https://")), help: "A Meta só entrega webhooks e só abre o cadastro em domínios HTTPS cadastrados em “Domínios permitidos”." },
  ];
  return items;
}

export async function metaApp(organizationId: string): Promise<MetaApp> {
  const { config, secrets } = await getIntegration<WhatsAppConfig, WhatsAppSecrets>(organizationId, "WHATSAPP");
  if (!config.appId || !secrets.appSecret) {
    throw new MetaError("Configure o App ID e o App Secret do app da Meta em Integrações → WhatsApp antes de conectar.", "NOT_CONFIGURED");
  }
  return { appId: config.appId, appSecret: secrets.appSecret, configId: config.configId, version: config.graphVersion || DEFAULT_GRAPH_VERSION, verifyToken: secrets.verifyToken };
}

/** Chamada à Graph API. Nunca registra tokens em log nem os devolve em mensagens de erro. */
export async function metaFetch<T = Record<string, unknown>>(
  version: string,
  path: string,
  opts: { token?: string; method?: "GET" | "POST" | "DELETE"; query?: Record<string, string>; body?: unknown } = {},
): Promise<T> {
  const url = new URL(`${GRAPH}/${version}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: opts.method ?? "GET",
    headers: { ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}), ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || data.error) {
    const e = (data.error ?? {}) as { message?: string; code?: number; error_subcode?: number; fbtrace_id?: string; error_user_msg?: string };
    throw new MetaError(`Meta ${res.status}: ${e.error_user_msg ?? e.message ?? "erro desconhecido"}`, e.code ?? res.status, e.error_subcode, e.fbtrace_id);
  }
  return data as T;
}

const digits = (v: unknown) => (typeof v === "string" && /^\d{5,30}$/.test(v) ? v : undefined);

export function tokenOf(n: Pick<WhatsAppNumber, "tokenEnc">) {
  return decryptJson<{ accessToken?: string }>(n.tokenEnc)?.accessToken;
}

type PhoneInfo = { display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string; is_on_biz_app?: boolean; platform_type?: string };
const PHONE_FIELDS = "display_phone_number,verified_name,quality_rating,code_verification_status,is_on_biz_app,platform_type";

/** Expiração do token pela Meta (debug_token). expires_at = 0 significa "não expira". */
async function tokenExpiry(app: MetaApp, token: string) {
  const r = await metaFetch<{ data?: { is_valid?: boolean; expires_at?: number; data_access_expires_at?: number } }>(app.version, "debug_token", {
    query: { input_token: token, access_token: `${app.appId}|${app.appSecret}` },
  });
  if (r.data?.is_valid === false) throw new MetaError("A Meta informou que o token recebido não é válido.", "TOKEN_INVALID");
  return r.data?.expires_at ? new Date(r.data.expires_at * 1000) : null;
}

/**
 * Conclui o Cadastro incorporado: troca o código, valida o número e a WABA na Meta, assina os
 * webhooks e grava o número. Só marca CONECTADO quando a Meta confirma que o número está na Cloud API.
 */
export async function completeEmbeddedSignup(input: { organizationId: string; userId: string; unitId: string | null; code: string; session: SignupSession; label?: string }) {
  const { organizationId, userId } = input;
  const app = await metaApp(organizationId);
  const phoneNumberId = digits(input.session.phone_number_id);
  const wabaId = digits(input.session.waba_id) ?? digits(input.session.messaging_account_ids?.[0]);
  if (!phoneNumberId || !wabaId) {
    throw new MetaError(
      input.session.event === "FINISH_ONLY_WABA"
        ? "A conta WhatsApp Business foi criada, mas nenhum número foi adicionado. Refaça a conexão e selecione ou adicione um número."
        : "A Meta não retornou o número e a conta WhatsApp Business. Nada foi alterado; tente novamente.",
      "MISSING_IDS",
    );
  }
  const existing = await prisma.whatsAppNumber.findUnique({ where: { phoneNumberId } });
  if (existing && existing.organizationId !== organizationId) throw new MetaError("Este número já está conectado a outra empresa.", "CONFLICT");

  const log = (level: "info" | "warn" | "error", msg: string, details?: Prisma.InputJsonValue) => logIntegration(organizationId, "WHATSAPP", level, msg, details, existing?.id);

  // 1) Código -> token de integração do cliente (válido por 5 minutos, uso único).
  let token: string;
  try {
    const r = await metaFetch<{ access_token?: string }>(app.version, "oauth/access_token", { query: { client_id: app.appId, client_secret: app.appSecret, code: input.code } });
    if (!r.access_token) throw new MetaError("A Meta não devolveu o token de acesso.", "NO_TOKEN");
    token = r.access_token;
  } catch (e) {
    await log("error", "Cadastro incorporado: falha ao trocar o código pelo token", { error: (e as Error).message, phoneNumberId, wabaId });
    throw e;
  }

  // 2) Validação real do número e da conta.
  const info = await metaFetch<PhoneInfo>(app.version, phoneNumberId, { token, query: { fields: PHONE_FIELDS } });
  const waba = await metaFetch<{ name?: string }>(app.version, wabaId, { token, query: { fields: "name" } }).catch(() => ({ name: undefined }));

  // 3) Assina os webhooks do app nesta WABA.
  const sub = await metaFetch<{ success?: boolean }>(app.version, `${wabaId}/subscribed_apps`, { token, method: "POST" });
  if (!sub.success) throw new MetaError("A Meta não confirmou a assinatura dos webhooks da conta.", "SUBSCRIBE_FAILED");

  const tokenExpiresAt = await tokenExpiry(app, token).catch(async (e) => { await log("warn", "Não foi possível ler a validade do token", { error: (e as Error).message }); return null; });

  const coexistence = info.is_on_biz_app === true || input.session.is_on_biz_app === true || input.session.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING";
  const onCloud = info.platform_type === "CLOUD_API";
  const status = onCloud ? "CONECTADO" : coexistence ? "ERRO" : "PENDENTE_REGISTRO";
  const now = new Date();
  const data = {
    wabaId,
    displayNumber: info.display_phone_number ?? null,
    verifiedName: info.verified_name ?? null,
    qualityRating: info.quality_rating ?? null,
    tokenEnc: encryptJson({ accessToken: token }),
    status,
    lastCheckAt: now,
    lastError: status === "ERRO" ? `Coexistência informada, mas a Meta retornou platform_type=${info.platform_type ?? "?"}. Verifique no WhatsApp Manager.` : null,
    connectionMethod: "EMBEDDED_SIGNUP",
    isOnBizApp: info.is_on_biz_app ?? (coexistence ? true : null),
    platformType: info.platform_type ?? null,
    businessId: digits(input.session.business_id) ?? null,
    wabaName: waba.name ?? null,
    connectedAt: now,
    connectedById: userId,
    lastSyncAt: now,
    tokenExpiresAt,
    disconnectedAt: null,
    disconnectReason: null,
    active: true,
    ...(coexistence ? { contactsSyncStatus: "NAO_SOLICITADA", historySyncStatus: "NAO_SOLICITADA", contactsSyncRequestId: null, historySyncRequestId: null, historyProgress: null } : {}),
  };
  const label = input.label?.trim() || info.verified_name || info.display_phone_number || "WhatsApp";
  const number = existing
    ? await prisma.whatsAppNumber.update({ where: { id: existing.id }, data: { ...data, ...(input.unitId !== undefined ? { unitId: input.unitId } : {}) } })
    : await prisma.whatsAppNumber.create({ data: { ...data, organizationId, unitId: input.unitId, label, phoneNumberId } });

  await logIntegration(organizationId, "WHATSAPP", "info", "Cadastro incorporado concluído e validado na Meta", {
    phoneNumberId, wabaId, display: info.display_phone_number ?? null, platformType: info.platform_type ?? null, isOnBizApp: info.is_on_biz_app ?? null, coexistencia: coexistence, status,
  }, number.id);
  await audit({ type: "USUARIO", userId }, "whatsapp.conectar_oficial", "WhatsAppNumber", number.id, { phoneNumberId, wabaId, coexistencia: coexistence, status }, number.unitId);

  // 4) Coexistência: a sincronização precisa começar em até 24h; iniciamos já, uma única vez cada.
  let sync: Awaited<ReturnType<typeof requestCoexistenceSync>> | null = null;
  if (coexistence && onCloud) sync = await requestCoexistenceSync(number.id, userId);

  return { number: await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: number.id } }), coexistence, needsRegistration: status === "PENDENTE_REGISTRO", sync };
}

/** Registra na Cloud API um número NOVO (não usado na coexistência — a Meta proíbe). */
export async function registerPhoneNumber(numberId: string, pin: string, userId: string) {
  if (!/^\d{6}$/.test(pin)) throw new MetaError("O PIN da verificação em duas etapas deve ter 6 dígitos.", "PIN");
  const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: numberId } });
  if (n.isOnBizApp) throw new MetaError("Números em coexistência com o app WhatsApp Business não devem ser registrados pela API.", "COEXISTENCE");
  const token = tokenOf(n);
  if (!token) throw new MetaError("Número sem token. Conecte novamente pelo botão oficial.", "NO_TOKEN");
  const app = await metaApp(n.organizationId);
  try {
    await metaFetch(app.version, `${n.phoneNumberId}/register`, { token, method: "POST", body: { messaging_product: "whatsapp", pin } });
  } catch (e) {
    await prisma.whatsAppNumber.update({ where: { id: n.id }, data: { lastError: (e as Error).message, lastCheckAt: new Date() } });
    await logIntegration(n.organizationId, "WHATSAPP", "error", "Falha ao registrar o número na Cloud API", { error: (e as Error).message }, n.id);
    throw e;
  }
  await audit({ type: "USUARIO", userId }, "whatsapp.registrar_numero", "WhatsAppNumber", n.id, undefined, n.unitId);
  return refreshNumber(n.id);
}

/** Lê o estado atual do número na Meta (sem simular nada) e atualiza o cadastro. */
export async function refreshNumber(numberId: string) {
  const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: numberId } });
  const token = tokenOf(n);
  if (!token) throw new MetaError("Número sem token salvo.", "NO_TOKEN");
  const app = await metaApp(n.organizationId);
  try {
    const info = await metaFetch<PhoneInfo>(app.version, n.phoneNumberId, { token, query: { fields: PHONE_FIELDS } });
    const tokenExpiresAt = await tokenExpiry(app, token).catch(() => n.tokenExpiresAt);
    const onCloud = info.platform_type === "CLOUD_API";
    return prisma.whatsAppNumber.update({
      where: { id: n.id },
      data: {
        status: onCloud ? "CONECTADO" : n.isOnBizApp ? "ERRO" : "PENDENTE_REGISTRO",
        lastError: onCloud ? null : `A Meta retornou platform_type=${info.platform_type ?? "?"}.`,
        displayNumber: info.display_phone_number ?? n.displayNumber, verifiedName: info.verified_name ?? n.verifiedName,
        qualityRating: info.quality_rating ?? null, isOnBizApp: info.is_on_biz_app ?? n.isOnBizApp, platformType: info.platform_type ?? null,
        lastCheckAt: new Date(), lastSyncAt: new Date(), tokenExpiresAt,
      },
    });
  } catch (e) {
    await prisma.whatsAppNumber.update({ where: { id: n.id }, data: { status: "ERRO", lastError: (e as Error).message, lastCheckAt: new Date() } });
    await logIntegration(n.organizationId, "WHATSAPP", "error", "Falha ao consultar o número na Meta", { error: (e as Error).message }, n.id);
    throw e;
  }
}

/**
 * Coexistência: pede à Meta a sincronização de contatos (smb_app_state_sync) e do histórico (history).
 * Regras oficiais: só até 24h após o cadastro e uma vez cada. O cliente pode recusar o histórico no celular.
 */
export async function requestCoexistenceSync(numberId: string, userId: string) {
  const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: numberId } });
  const result: { contacts: string; history: string } = { contacts: n.contactsSyncStatus ?? "NAO_SOLICITADA", history: n.historySyncStatus ?? "NAO_SOLICITADA" };
  if (!n.isOnBizApp) throw new MetaError("Sincronização disponível apenas para números em coexistência com o app WhatsApp Business.", "NOT_COEXISTENCE");
  if (!n.connectedAt || Date.now() - n.connectedAt.getTime() > SYNC_WINDOW_MS) {
    throw new MetaError("Prazo de 24h após a conexão encerrado: a Meta não permite iniciar a sincronização depois disso.", "SYNC_WINDOW");
  }
  const token = tokenOf(n);
  if (!token) throw new MetaError("Número sem token salvo.", "NO_TOKEN");
  const app = await metaApp(n.organizationId);
  const kinds = [
    { syncType: "smb_app_state_sync", status: "contactsSyncStatus", req: "contactsSyncRequestId", key: "contacts" },
    { syncType: "history", status: "historySyncStatus", req: "historySyncRequestId", key: "history" },
  ] as const;
  for (const k of kinds) {
    const current = n[k.status];
    if (current && !["NAO_SOLICITADA", "ERRO"].includes(current)) continue; // uma vez cada
    try {
      const r = await metaFetch<{ request_id?: string }>(app.version, `${n.phoneNumberId}/smb_app_data`, { token, method: "POST", body: { messaging_product: "whatsapp", sync_type: k.syncType } });
      await prisma.whatsAppNumber.update({ where: { id: n.id }, data: { [k.status]: "SOLICITADA", [k.req]: r.request_id ?? null, lastSyncAt: new Date() } });
      await logIntegration(n.organizationId, "WHATSAPP", "info", `Sincronização solicitada (${k.syncType})`, { requestId: r.request_id ?? null }, n.id);
      result[k.key] = "SOLICITADA";
    } catch (e) {
      await prisma.whatsAppNumber.update({ where: { id: n.id }, data: { [k.status]: "ERRO", lastError: (e as Error).message } });
      await logIntegration(n.organizationId, "WHATSAPP", "error", `Falha ao solicitar sincronização (${k.syncType})`, { error: (e as Error).message }, n.id);
      result[k.key] = "ERRO";
    }
  }
  await audit({ type: "USUARIO", userId }, "whatsapp.sincronizar", "WhatsAppNumber", n.id, result, n.unitId);
  return result;
}

/**
 * Desconecta o número desta plataforma: cancela a assinatura dos webhooks e apaga o token.
 * Não mexe no celular. Na coexistência, a desconexão definitiva é feita pelo próprio cliente no app
 * (Configurações → Conta → Plataforma comercial → Desconectar), conforme a Meta.
 */
export async function disconnectNumber(numberId: string, userId: string, reason = "Desconectado pelo painel") {
  const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: numberId } });
  const token = tokenOf(n);
  let unsubscribed = false;
  if (token && n.connectionMethod === "EMBEDDED_SIGNUP") {
    try {
      const app = await metaApp(n.organizationId);
      const r = await metaFetch<{ success?: boolean }>(app.version, `${n.wabaId}/subscribed_apps`, { token, method: "DELETE" });
      unsubscribed = Boolean(r.success);
    } catch (e) {
      await logIntegration(n.organizationId, "WHATSAPP", "warn", "Não foi possível cancelar a assinatura dos webhooks na Meta", { error: (e as Error).message }, n.id);
    }
  }
  await prisma.whatsAppNumber.update({
    where: { id: n.id },
    data: { status: "DESCONECTADO", active: false, tokenEnc: null, disconnectedAt: new Date(), disconnectReason: reason.slice(0, 300), tokenExpiresAt: null },
  });
  await logIntegration(n.organizationId, "WHATSAPP", "info", "Número desconectado da plataforma", { webhooksCancelados: unsubscribed, coexistencia: Boolean(n.isOnBizApp) }, n.id);
  await audit({ type: "USUARIO", userId }, "whatsapp.desconectar", "WhatsAppNumber", n.id, { webhooksCancelados: unsubscribed }, n.unitId);
  return { unsubscribed, coexistence: Boolean(n.isOnBizApp) };
}
