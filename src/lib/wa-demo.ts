// Demonstração para a análise da Meta (whatsapp_business_messaging): envio REAL pela Cloud API,
// com o wamid devolvido pela Meta e o status confirmado pelo webhook. Nada é simulado.
import crypto from "node:crypto";
import { prisma } from "./db";
import { graph, tokenFor, getOrCreateConversation, findClient, applyMessageStatus, WhatsAppError } from "./whatsapp";
import { normalizePhone } from "./phone";
import { logIntegration } from "./integrations";

export const DEMO_PREFIX = "demo:";
const WINDOW_MS = 24 * 3600 * 1000;

async function demoNumber(organizationId: string, numberId: string) {
  const n = await prisma.whatsAppNumber.findFirst({ where: { id: numberId, organizationId } });
  if (!n) throw new WhatsAppError("Número não encontrado.", "NOT_FOUND");
  if (!n.active) throw new WhatsAppError("Este número está desativado no sistema.", "INACTIVE");
  const token = await tokenFor(n);
  if (!token) throw new WhatsAppError("Este número não tem token de acesso. Cadastre o token (Números WhatsApp) ou conecte pelo cadastro incorporado.", "NOT_CONFIGURED");
  return { n, token };
}

/** Consulta somente-leitura na Meta: não altera o status salvo do número. */
export async function verifyDemoConnection(organizationId: string, numberId: string) {
  const { n, token } = await demoNumber(organizationId, numberId);
  const info = (await graph(organizationId, token, `${n.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,platform_type,status,code_verification_status`)) as Record<string, string | undefined>;
  await logIntegration(organizationId, "WHATSAPP", "info", "Demonstração: conexão verificada na Meta", { phoneNumberId: n.phoneNumberId, ...info }, n.id);
  return info;
}

export type DemoSendInput = { organizationId: string; userId: string; numberId: string; to: string; mode: "template" | "text"; text?: string; templateName?: string; templateLang?: string };

/**
 * Envia de verdade. Só grava "aceita" se a Meta devolver o wamid; "enviada/entregue/lida" só vêm do webhook.
 */
export async function sendDemoMessage(p: DemoSendInput, now = new Date()) {
  const { n, token } = await demoNumber(p.organizationId, p.numberId);
  const phone = normalizePhone(p.to);
  if (!phone) throw new WhatsAppError("Número de teste inválido. Use DDD + número, ex.: (85) 99999-9999.", "INVALID_PHONE");
  const client = await findClient(p.organizationId, phone);
  if (client?.optOutAt) throw new WhatsAppError("Este número pediu para não receber mensagens (descadastro).", "OPT_OUT");
  const conv = await getOrCreateConversation({ organizationId: p.organizationId, phone: client?.phone ?? phone, whatsappNumberId: n.id, clientId: client?.id, unitId: n.unitId });

  let body: string;
  let payload: Record<string, unknown>;
  if (p.mode === "text") {
    const text = (p.text ?? "").trim();
    if (!text) throw new WhatsAppError("Escreva o texto da mensagem.", "EMPTY");
    const inWindow = conv.lastInboundAt ? now.getTime() - conv.lastInboundAt.getTime() < WINDOW_MS : false;
    if (!inWindow) throw new WhatsAppError("Texto livre só é permitido até 24h depois de o número de teste mandar uma mensagem para este WhatsApp. Envie um \"oi\" do celular de teste ou use um modelo aprovado.", "OUT_OF_WINDOW");
    body = text.slice(0, 4000);
    payload = { messaging_product: "whatsapp", to: conv.phone, type: "text", text: { body, preview_url: false } };
  } else {
    const name = (p.templateName || "hello_world").trim();
    const lang = (p.templateLang || "en_US").trim();
    if (!/^[a-z0-9_]{1,512}$/.test(name)) throw new WhatsAppError("Nome de modelo inválido.", "INVALID_TEMPLATE");
    if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(lang)) throw new WhatsAppError("Idioma do modelo inválido (ex.: en_US, pt_BR).", "INVALID_TEMPLATE");
    body = `[modelo ${name} · ${lang}]`;
    payload = { messaging_product: "whatsapp", to: conv.phone, type: "template", template: { name, language: { code: lang } } };
  }

  const msg = await prisma.message.create({
    data: { conversationId: conv.id, direction: "OUT", author: "USUARIO", userId: p.userId, body, templateName: p.mode === "template" ? (p.templateName || "hello_world") : null, status: "pendente", dedupeKey: DEMO_PREFIX + crypto.randomUUID() },
  });
  const masked = conv.phone.slice(0, 6) + "****" + conv.phone.slice(-2);
  try {
    const r = await graph(p.organizationId, token, `${n.phoneNumberId}/messages`, { method: "POST", body: JSON.stringify(payload) });
    const waId = ((r.messages as { id: string }[] | undefined) ?? [])[0]?.id;
    if (!waId) throw new WhatsAppError("A Meta respondeu sem o identificador da mensagem (wamid): envio não confirmado.", "NO_WAMID");
    await prisma.message.update({ where: { id: msg.id }, data: { status: "aceita", waMessageId: waId } });
    await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: now } });
    await logIntegration(p.organizationId, "WHATSAPP", "info", "Demonstração: mensagem aceita pela Meta", { to: masked, waMessageId: waId, mode: p.mode }, n.id);
    // Webhook que chegou antes de gravarmos o wamid.
    const early = await prisma.integrationLog.findMany({ where: { organizationId: p.organizationId, message: "Status de mensagem recebido pelo webhook", details: { path: ["waMessageId"], equals: waId } }, orderBy: { createdAt: "asc" } });
    for (const e of early) { const d = e.details as { status: string; error?: string | null }; await applyMessageStatus(waId, d.status, d.error); }
    return { messageId: msg.id, waMessageId: waId };
  } catch (e) {
    const reason = (e as Error).message;
    await prisma.message.update({ where: { id: msg.id }, data: { status: "falhou", error: reason } });
    await logIntegration(p.organizationId, "WHATSAPP", "error", "Demonstração: envio recusado", { to: masked, error: reason, mode: p.mode }, n.id);
    throw e;
  }
}
