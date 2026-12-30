// WhatsApp Business Platform (Cloud API oficial da Meta). Nenhuma automação não-oficial.
// Vários números por organização/unidade (WhatsAppNumber). Credenciais criptografadas.
import crypto from "node:crypto";
import { Prisma, type WhatsAppNumber } from "@prisma/client";
import { prisma } from "./db";
import { getIntegration, envSecrets, logIntegration, DEFAULT_GRAPH_VERSION, type WhatsAppConfig, type WhatsAppSecrets } from "./integrations";
import { decryptJson, timingSafeEqualStr } from "./crypto";
import { phoneVariants } from "./phone";

const GRAPH = "https://graph.facebook.com";
const WINDOW_MS = 24 * 3600 * 1000;
export const MARKETING_MIN_INTERVAL_DAYS = 7;

export class WhatsAppError extends Error {
  constructor(msg: string, public code = "WHATSAPP") {
    super(msg);
    this.name = "WhatsAppError";
  }
}

async function orgApp(organizationId: string) {
  const { config, secrets } = await getIntegration<WhatsAppConfig, WhatsAppSecrets>(organizationId, "WHATSAPP");
  return { config, secrets, version: config.graphVersion || DEFAULT_GRAPH_VERSION };
}

export async function tokenFor(n: Pick<WhatsAppNumber, "organizationId" | "tokenEnc">) {
  const own = decryptJson<{ accessToken?: string }>(n.tokenEnc)?.accessToken;
  if (own) return own;
  return (await orgApp(n.organizationId)).secrets.accessToken;
}

export async function graph(organizationId: string, token: string | undefined, path: string, init: RequestInit = {}) {
  if (!token) throw new WhatsAppError("Token de acesso do WhatsApp não configurado.", "NOT_CONFIGURED");
  const { version } = await orgApp(organizationId);
  const res = await fetch(`${GRAPH}/${version}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (body as { error?: { message?: string; code?: number } }).error;
    throw new WhatsAppError(`Meta API ${res.status}: ${err?.message ?? "erro desconhecido"}`, String(err?.code ?? res.status));
  }
  return body as Record<string, unknown>;
}

/** Verifica o número na Meta (chamada real) e atualiza status/qualidade. */
export async function checkNumberStatus(numberId: string) {
  const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: numberId } });
  try {
    const info = (await graph(n.organizationId, await tokenFor(n), `${n.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status`)) as {
      display_phone_number?: string; verified_name?: string; quality_rating?: string;
    };
    await prisma.whatsAppNumber.update({
      where: { id: n.id },
      data: { status: "CONECTADO", lastCheckAt: new Date(), lastError: null, displayNumber: info.display_phone_number ?? n.displayNumber, verifiedName: info.verified_name ?? null, qualityRating: info.quality_rating ?? null },
    });
    await logIntegration(n.organizationId, "WHATSAPP", "info", `Número ${n.label} verificado`, info as Prisma.InputJsonValue, n.id);
    return info;
  } catch (e) {
    await prisma.whatsAppNumber.update({ where: { id: n.id }, data: { status: "ERRO", lastCheckAt: new Date(), lastError: (e as Error).message } });
    await logIntegration(n.organizationId, "WHATSAPP", "error", `Falha ao verificar ${n.label}`, { error: (e as Error).message }, n.id);
    throw e;
  }
}

export type WaTemplate = { name: string; status: string; language: string; category: string; body?: string };

/** Modelos de mensagem da conta empresarial (WABA) do número. */
export async function listTemplates(numberId: string): Promise<WaTemplate[]> {
  const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: numberId } });
  const r = await graph(n.organizationId, await tokenFor(n), `${n.wabaId}/message_templates?fields=name,status,language,category,components&limit=200`);
  const data = (r.data ?? []) as { name: string; status: string; language: string; category: string; components?: { type: string; text?: string }[] }[];
  return data.map((t) => ({ name: t.name, status: t.status, language: t.language, category: t.category, body: t.components?.find((c) => c.type === "BODY")?.text }));
}

/** Verifica a assinatura X-Hub-Signature-256 com o App Secret da organização. */
export async function verifyWebhookSignature(organizationId: string, rawBody: string, header: string | null) {
  const { secrets } = await orgApp(organizationId);
  if (!secrets.appSecret || !header) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", secrets.appSecret).update(rawBody, "utf8").digest("hex");
  return timingSafeEqualStr(expected, header);
}

/** Organização cujo verify token confere (handshake GET do webhook). */
export async function orgByVerifyToken(token: string) {
  const rows = await prisma.integration.findMany({ where: { provider: "WHATSAPP" } });
  for (const r of rows) {
    const v = decryptJson<WhatsAppSecrets>(r.secretsEnc)?.verifyToken;
    if (v && timingSafeEqualStr(v, token)) return r.organizationId;
  }
  // Token da variável WHATSAPP_VERIFY_TOKEN: só vale para uma empresa que não salvou token próprio em Integrações.
  const envToken = envSecrets("WHATSAPP").verifyToken;
  if (envToken && timingSafeEqualStr(envToken, token)) {
    const withToken = new Set(rows.filter((r) => decryptJson<WhatsAppSecrets>(r.secretsEnc)?.verifyToken).map((r) => r.organizationId));
    const orgs = (await prisma.organization.findMany({ select: { id: true } })).filter((o) => !withToken.has(o.id));
    if (orgs.length === 1) return orgs[0].id;
  }
  return null;
}

/** Número que fala em nome da unidade (próprio da unidade, senão um número geral da empresa). */
export async function numberForUnit(organizationId: string, unitId: string | null | undefined) {
  const where = { organizationId, active: true };
  return (
    (unitId ? await prisma.whatsAppNumber.findFirst({ where: { ...where, unitId }, orderBy: { status: "asc" } }) : null) ??
    (await prisma.whatsAppNumber.findFirst({ where: { ...where, unitId: null } })) ??
    null
  );
}

export async function findClient(organizationId: string, phone: string) {
  return prisma.client.findFirst({ where: { organizationId, phone: { in: phoneVariants(phone) } } });
}

export async function getOrCreateConversation(p: { organizationId: string; phone: string; whatsappNumberId: string | null; clientId?: string | null; unitId?: string | null }) {
  const channelKey = `${p.whatsappNumberId ?? "none"}:${p.phone}`;
  return prisma.conversation.upsert({
    where: { channelKey },
    create: { organizationId: p.organizationId, channelKey, phone: p.phone, whatsappNumberId: p.whatsappNumberId, clientId: p.clientId ?? null, unitId: p.unitId ?? null, status: "NOVA" },
    update: { ...(p.clientId ? { clientId: p.clientId } : {}), ...(p.unitId ? { unitId: p.unitId } : {}) },
  });
}

export type SendKind = "REPLY" | "TRANSACTIONAL" | "MARKETING";

export type SendParams = {
  organizationId: string;
  phone: string;
  body: string;
  kind: SendKind;
  author: "IA" | "USUARIO" | "SISTEMA";
  userId?: string | null;
  agentId?: string | null;
  /** Envia uma imagem (link https público) com `body` como legenda. Só dentro da janela de 24h. */
  imageUrl?: string | null;
  /** Conversa existente (resposta). Senão, usa o número da unidade. */
  conversationId?: string | null;
  /** Fora da janela de 24h é obrigatório um modelo aprovado. */
  template?: { name: string; lang?: string; params?: string[] } | null;
  /** Envios MARKETING usam prefixo "mkt:" (limite de frequência). */
  dedupeKey?: string | null;
  unitId?: string | null;
  clientId?: string | null;
};

export type SendResult =
  | { status: "enviada"; messageId: string; waMessageId: string }
  | { status: "duplicada" }
  | { status: "bloqueada"; reason: string; messageId?: string }
  | { status: "falhou"; reason: string; messageId: string };

/**
 * Envia (de verdade) uma mensagem pelo WhatsApp e registra no histórico.
 * Regras: descadastro, consentimento (marketing), limite de frequência, janela de 24h, anti-duplicidade.
 */
export async function sendWhatsApp(p: SendParams, now = new Date()): Promise<SendResult> {
  const client = p.clientId ? await prisma.client.findUnique({ where: { id: p.clientId } }) : await findClient(p.organizationId, p.phone);

  if (p.kind !== "REPLY" && client?.optOutAt) return { status: "bloqueada", reason: "Cliente pediu descadastramento." };
  if (p.kind === "MARKETING" && !client?.consentWhatsapp) return { status: "bloqueada", reason: "Cliente sem consentimento para mensagens promocionais." };
  if (client?.isTest && process.env.ALLOW_TEST_SENDS !== "true") {
    return { status: "bloqueada", reason: "Cliente de teste (dados fictícios): envio real bloqueado." };
  }

  let conv = p.conversationId ? await prisma.conversation.findUnique({ where: { id: p.conversationId } }) : null;
  if (!conv) {
    const unitId = p.unitId ?? client?.unitId ?? null;
    const number = await numberForUnit(p.organizationId, unitId);
    conv = await getOrCreateConversation({ organizationId: p.organizationId, phone: client?.phone ?? p.phone, whatsappNumberId: number?.id ?? null, clientId: client?.id, unitId });
  }

  if (p.kind === "MARKETING") {
    const since = new Date(now.getTime() - MARKETING_MIN_INTERVAL_DAYS * 86400000);
    const recent = await prisma.message.findFirst({
      where: { conversation: { phone: conv.phone, organizationId: p.organizationId }, direction: "OUT", status: { in: ["enviada", "entregue", "lida"] }, dedupeKey: { startsWith: "mkt:" }, createdAt: { gte: since } },
    });
    if (recent) return { status: "bloqueada", reason: `Cliente já recebeu mensagem promocional nos últimos ${MARKETING_MIN_INTERVAL_DAYS} dias.` };
  }

  const inWindow = conv.lastInboundAt ? now.getTime() - conv.lastInboundAt.getTime() < WINDOW_MS : false;
  if (!inWindow && !p.template) {
    return { status: "bloqueada", reason: "Fora da janela de 24h do WhatsApp: é obrigatório usar um modelo de mensagem aprovado." };
  }

  const dedupeKey = p.kind === "MARKETING" && p.dedupeKey && !p.dedupeKey.startsWith("mkt:") ? "mkt:" + p.dedupeKey : p.dedupeKey ?? null;
  let msg;
  try {
    msg = await prisma.message.create({
      data: {
        conversationId: conv.id, direction: "OUT", author: p.author, userId: p.userId ?? null, agentId: p.agentId ?? null, body: p.imageUrl ? `[Foto] ${p.body}` : p.body,
        templateName: inWindow ? null : p.template?.name ?? null, status: "pendente", dedupeKey,
      },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { status: "duplicada" };
    throw e;
  }

  const number = conv.whatsappNumberId ? await prisma.whatsAppNumber.findUnique({ where: { id: conv.whatsappNumberId } }) : null;
  const token = number ? await tokenFor(number) : undefined;
  if (!number || !number.active || !token) {
    const reason = !number ? "Nenhum número de WhatsApp conectado para esta unidade: mensagem registrada, mas NÃO enviada." : "Número sem token de acesso ou desativado: mensagem NÃO enviada.";
    await prisma.message.update({ where: { id: msg.id }, data: { status: "falhou", error: reason } });
    return { status: "falhou", reason, messageId: msg.id };
  }

  const payload = inWindow
    ? p.imageUrl
      ? { messaging_product: "whatsapp", to: conv.phone, type: "image", image: { link: p.imageUrl, caption: p.body } }
      : { messaging_product: "whatsapp", to: conv.phone, type: "text", text: { body: p.body, preview_url: false } }
    : {
        messaging_product: "whatsapp", to: conv.phone, type: "template",
        template: {
          name: p.template!.name,
          language: { code: p.template!.lang || "pt_BR" },
          components: p.template!.params?.length ? [{ type: "body", parameters: p.template!.params.map((t) => ({ type: "text", text: t })) }] : undefined,
        },
      };
  try {
    const r = await graph(p.organizationId, token, `${number.phoneNumberId}/messages`, { method: "POST", body: JSON.stringify(payload) });
    const waId = ((r.messages as { id: string }[] | undefined) ?? [])[0]?.id;
    await prisma.message.update({ where: { id: msg.id }, data: { status: "enviada", waMessageId: waId ?? null } });
    await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: now } });
    return { status: "enviada", messageId: msg.id, waMessageId: waId ?? "" };
  } catch (e) {
    const reason = (e as Error).message;
    await prisma.message.update({ where: { id: msg.id }, data: { status: "falhou", error: reason } });
    await logIntegration(p.organizationId, "WHATSAPP", "error", "Falha no envio", { to: conv.phone.slice(0, 6) + "****", error: reason }, number.id);
    return { status: "falhou", reason, messageId: msg.id };
  }
}

export const OPT_OUT_WORDS = ["sair", "parar", "pare", "descadastrar", "cancelar inscrição", "stop"];
export function isOptOutMessage(text: string) {
  const t = text.trim().toLowerCase();
  return OPT_OUT_WORDS.some((w) => t === w || t.startsWith(w + " ")) || t.includes("não quero mais receber") || t.includes("nao quero mais receber");
}

export function renderTemplate(body: string, vars: Record<string, string | undefined>) {
  return body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

/** Link oficial "clique para conversar" (wa.me) — usado para gerar QR Code para clientes. */
export function clickToChatLink(displayNumber: string, text?: string) {
  const digits = displayNumber.replace(/\D/g, "");
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/** Ordem do ciclo de vida: um status mais antigo que chega atrasado não rebaixa a mensagem. "falhou" sempre vale. */
const STATUS_RANK: Record<string, number> = { registrada: 0, pendente: 0, aceita: 1, enviada: 2, entregue: 3, lida: 4 };
export const WEBHOOK_STATUS: Record<string, string> = { sent: "enviada", delivered: "entregue", read: "lida", failed: "falhou" };

/** Aplica um status vindo do webhook da Meta à mensagem com esse wamid. Retorna false se a mensagem não existe. */
export async function applyMessageStatus(waMessageId: string, metaStatus: string, error?: string | null) {
  const msg = await prisma.message.findUnique({ where: { waMessageId } });
  if (!msg) return false;
  const next = WEBHOOK_STATUS[metaStatus] ?? metaStatus;
  if (next !== "falhou" && msg.status !== "falhou" && (STATUS_RANK[next] ?? 0) <= (STATUS_RANK[msg.status] ?? 0)) return true;
  if (next !== "falhou" && msg.status === "falhou") return true;
  await prisma.message.update({ where: { id: msg.id }, data: { status: next, ...(error ? { error } : {}) } });
  return true;
}
