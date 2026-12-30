// Webhooks específicos da Coexistência (app WhatsApp Business + Cloud API), conforme a documentação da Meta:
//   smb_message_echoes  → mensagens enviadas pelo app no celular
//   history             → histórico de até 180 dias (fases 0/1/2, progresso 0–100)
//   smb_app_state_sync  → contatos da agenda do app
//   account_update      → desconexão (PARTNER_REMOVED / ACCOUNT_OFFBOARDED) e reconexão
// Nada aqui dispara a IA: o histórico e os ecos são apenas registrados.
import type { Prisma, WhatsAppNumber } from "@prisma/client";
import { prisma } from "./db";
import { audit } from "./audit";
import { normalizePhone } from "./phone";
import { getOrCreateConversation, findClient } from "./whatsapp";
import { logIntegration } from "./integrations";

type MediaLike = { id?: string; mime_type?: string; caption?: string; filename?: string; voice?: boolean };
export type WaContentMessage = {
  from?: string; from_user_id?: string; to?: string; to_user_id?: string; id: string; timestamp?: string; type: string;
  text?: { body: string }; image?: MediaLike; video?: MediaLike; document?: MediaLike; audio?: MediaLike; sticker?: MediaLike;
  location?: { name?: string; address?: string }; contacts?: unknown[]; reaction?: { emoji?: string };
  button?: { text: string }; interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
  history_context?: { status?: string };
  errors?: { code?: number; title?: string; message?: string }[];
};
export type HistoryItem = {
  metadata?: { phase?: number; chunk_order?: number; progress?: number };
  threads?: { id?: string; context?: { wa_id?: string; user_id?: string; username?: string }; messages?: WaContentMessage[] }[];
  errors?: { code?: number; title?: string; message?: string }[];
};
export type StateSyncItem = {
  type?: string; action?: string; metadata?: { timestamp?: string };
  contact?: { full_name?: string; first_name?: string; phone_number?: string; user_id?: string; username?: string };
};
export type AccountUpdate = {
  event?: string;
  waba_info?: { waba_id?: string; owner_business_id?: string };
  disconnection_info?: { reason?: string; initiated_by?: string };
};

/** Texto legível de qualquer tipo de mensagem (mídia não é baixada; fica a indicação). */
export function describeMessage(m: WaContentMessage) {
  if (m.text?.body) return m.text.body;
  if (m.button?.text) return m.button.text;
  const it = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
  if (it) return it;
  const label: Record<string, string> = { image: "Imagem", video: "Vídeo", audio: "Áudio", document: "Documento", sticker: "Figurinha", location: "Localização", contacts: "Contato", reaction: "Reação" };
  const media = (m as Record<string, unknown>)[m.type] as MediaLike | undefined;
  if (m.type === "reaction") return `[Reação ${m.reaction?.emoji ?? ""}]`.trim();
  if (m.type === "location") return `[Localização${m.location?.name ? `: ${m.location.name}` : ""}]`;
  if (label[m.type]) return `[${label[m.type]}${media?.caption ? `: ${media.caption}` : media?.filename ? `: ${media.filename}` : ""}]`;
  if (m.type === "media_placeholder") return "[Mídia não sincronizada pela Meta]";
  if (m.type === "unsupported") return "[Tipo de mensagem não suportado pela API do WhatsApp]";
  return `[Mensagem do tipo ${m.type}]`;
}

const STATUS_MAP: Record<string, string> = { sent: "enviada", delivered: "entregue", read: "lida", played: "lida", pending: "registrada", error: "falhou", failed: "falhou" };
const tsDate = (ts: string | undefined, fallback: Date) => (ts && /^\d+$/.test(ts) ? new Date(Number(ts) * 1000) : fallback);

/** Mensagem enviada pelo app WhatsApp Business no celular: registra e pausa a IA na conversa. */
export async function handleMessageEcho(number: WhatsAppNumber, echo: WaContentMessage, now: Date) {
  if (await prisma.message.findUnique({ where: { waMessageId: echo.id } })) return "duplicate" as const;
  const phone = echo.to ? normalizePhone(echo.to) ?? echo.to : null;
  if (!phone) {
    await logIntegration(number.organizationId, "WHATSAPP", "warn", "Eco do app sem telefone do destinatário (apenas ID de usuário da Meta); não registrado", { id: echo.id }, number.id);
    return "skipped" as const;
  }
  const client = await findClient(number.organizationId, phone);
  const conv = await getOrCreateConversation({ organizationId: number.organizationId, phone: client?.phone ?? phone, whatsappNumberId: number.id, clientId: client?.id, unitId: client?.unitId ?? number.unitId });
  const at = tsDate(echo.timestamp, now);
  await prisma.message.create({ data: { conversationId: conv.id, direction: "OUT", author: "USUARIO", body: describeMessage(echo).slice(0, 4000), waMessageId: echo.id, status: "enviada", origin: "APP_CELULAR", createdAt: at } });
  // Alguém respondeu pelo celular: a IA para de responder nesta conversa até ser devolvida.
  await prisma.conversation.update({
    where: { id: conv.id },
    data: {
      lastMessageAt: at,
      ...(conv.humanControl ? {} : { humanControl: true, status: "EM_ATENDIMENTO", handoffReason: "Respondido pelo app WhatsApp Business no celular" }),
    },
  });
  if (!conv.humanControl) await audit({ type: "WEBHOOK" }, "conversa.pausar_ia_celular", "Conversation", conv.id, undefined, conv.unitId);
  return "stored" as const;
}

/** Histórico da coexistência: registra mensagens antigas sem acionar IA nem abrir janela de 24h. */
export async function handleHistory(number: WhatsAppNumber, item: HistoryItem, now: Date) {
  const stats = { stored: 0, duplicates: 0, skipped: 0 };
  const declined = item.errors?.some((e) => e.code === 2593109);
  if (declined) {
    await prisma.whatsAppNumber.update({ where: { id: number.id }, data: { historySyncStatus: "RECUSADA", lastSyncAt: now } });
    await logIntegration(number.organizationId, "WHATSAPP", "warn", "O cliente recusou o compartilhamento do histórico no app (código 2593109)", undefined, number.id);
    return stats;
  }
  if (item.errors?.length) {
    await prisma.whatsAppNumber.update({ where: { id: number.id }, data: { historySyncStatus: "ERRO", lastError: item.errors.map((e) => e.message ?? e.title).join("; ").slice(0, 500) } });
    await logIntegration(number.organizationId, "WHATSAPP", "error", "Erro na sincronização do histórico", item.errors as Prisma.InputJsonValue, number.id);
    return stats;
  }
  for (const thread of item.threads ?? []) {
    const phone = thread.context?.wa_id ? normalizePhone(thread.context.wa_id) ?? thread.context.wa_id : null;
    if (!phone) { stats.skipped += thread.messages?.length ?? 0; continue; } // contato só com ID de usuário (BSUID)
    const client = await findClient(number.organizationId, phone);
    const conv = await getOrCreateConversation({ organizationId: number.organizationId, phone: client?.phone ?? phone, whatsappNumberId: number.id, clientId: client?.id, unitId: client?.unitId ?? number.unitId });
    let last: Date | null = null;
    for (const m of thread.messages ?? []) {
      if (await prisma.message.findUnique({ where: { waMessageId: m.id } })) { stats.duplicates++; continue; }
      const fromClient = m.from ? (normalizePhone(m.from) ?? m.from) === phone || m.from === thread.context?.wa_id : false;
      const at = tsDate(m.timestamp, now);
      await prisma.message.create({
        data: {
          conversationId: conv.id, direction: fromClient ? "IN" : "OUT", author: fromClient ? "CLIENTE" : "USUARIO",
          body: describeMessage(m).slice(0, 4000), waMessageId: m.id, origin: "HISTORICO", createdAt: at,
          status: fromClient ? "recebida" : STATUS_MAP[(m.history_context?.status ?? "").toLowerCase()] ?? "enviada",
        },
      });
      stats.stored++;
      if (!last || at > last) last = at;
    }
    if (last && (!conv.lastMessageAt || last > conv.lastMessageAt)) await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: last } });
  }
  const progress = item.metadata?.progress;
  if (typeof progress === "number") {
    await prisma.whatsAppNumber.update({
      where: { id: number.id },
      data: { historyProgress: Math.max(number.historyProgress ?? 0, progress), historySyncStatus: progress >= 100 ? "CONCLUIDA" : "EM_ANDAMENTO", lastSyncAt: now },
    });
  }
  return stats;
}

/** Contatos da agenda do app: atualiza o nome exibido nas conversas existentes. */
export async function handleStateSync(number: WhatsAppNumber, items: StateSyncItem[], now: Date) {
  let updated = 0;
  for (const it of items) {
    if (it.type !== "contact" || !it.contact?.phone_number) continue;
    const phone = normalizePhone(it.contact.phone_number) ?? it.contact.phone_number.replace(/\D/g, "");
    const name = it.action === "remove" ? null : (it.contact.full_name ?? it.contact.first_name ?? null);
    const r = await prisma.conversation.updateMany({ where: { whatsappNumberId: number.id, phone }, data: { contactName: name?.slice(0, 120) ?? null } });
    updated += r.count;
  }
  await prisma.whatsAppNumber.update({ where: { id: number.id }, data: { contactsSyncStatus: "CONCLUIDA", lastSyncAt: now } });
  return updated;
}

/** Eventos de conta: desconexão feita pelo cliente no app ou pela Meta. */
export async function handleAccountUpdate(numbers: WhatsAppNumber[], value: AccountUpdate, now: Date) {
  const ev = value.event ?? "";
  for (const n of numbers) {
    if (ev === "PARTNER_REMOVED" || ev === "ACCOUNT_OFFBOARDED") {
      const reason = [ev === "PARTNER_REMOVED" ? "Desconectado no app WhatsApp Business" : "Conta desligada da plataforma", value.disconnection_info?.reason, value.disconnection_info?.initiated_by && `por ${value.disconnection_info.initiated_by}`].filter(Boolean).join(" · ");
      await prisma.whatsAppNumber.update({ where: { id: n.id }, data: { status: "DESCONECTADO", active: false, tokenEnc: null, disconnectedAt: now, disconnectReason: reason.slice(0, 300) } });
      await logIntegration(n.organizationId, "WHATSAPP", "warn", `Meta informou desconexão (${ev})`, value as Prisma.InputJsonValue, n.id);
      await audit({ type: "WEBHOOK" }, "whatsapp.desconectado_meta", "WhatsAppNumber", n.id, { evento: ev }, n.unitId);
    } else {
      await logIntegration(n.organizationId, "WHATSAPP", "info", `Atualização de conta: ${ev || "sem evento"}`, value as Prisma.InputJsonValue, n.id);
    }
  }
}
