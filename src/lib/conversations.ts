import type { Prisma, WhatsAppNumber } from "@prisma/client";
import { prisma } from "./db";
import { audit } from "./audit";
import { normalizePhone } from "./phone";
import { enqueueJob } from "./jobs";
import { ackAudio, transcribeWhatsAppAudio } from "./wa-media";
import { isOptOutMessage, sendWhatsApp, getOrCreateConversation, findClient, applyMessageStatus } from "./whatsapp";
import { formatTimeBR, formatDateBR } from "./time";
import { logIntegration } from "./integrations";
import { runFlows } from "./flows";
import { handleMessageEcho, handleHistory, handleStateSync, handleAccountUpdate, describeMessage, type WaContentMessage, type HistoryItem, type StateSyncItem, type AccountUpdate } from "./wa-coexistence";

export async function handoffToHuman(conversationId: string, reason: string) {
  const c = await prisma.conversation.update({
    where: { id: conversationId },
    data: { status: "AGUARDANDO_HUMANO", humanControl: true, handoffReason: reason.slice(0, 500) },
  });
  await audit({ type: "IA" }, "conversa.transferir_humano", "Conversation", conversationId, { motivo: reason.slice(0, 500) }, c.unitId);
}

type WaStatus = { id: string; status: string; errors?: { title?: string; message?: string }[] };
type WaValue = {
  messaging_product?: string;
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  messages?: WaContentMessage[];
  statuses?: WaStatus[];
  contacts?: { wa_id?: string; user_id?: string; profile?: { name?: string } }[];
  message_echoes?: WaContentMessage[];
  history?: HistoryItem[];
  state_sync?: StateSyncItem[];
} & AccountUpdate;
export type WaPayload = { object?: string; entry?: { id?: string; changes?: { field?: string; value?: WaValue }[] }[] };

export function payloadNumberIds(payload: WaPayload) {
  const ids = new Set<string>();
  for (const e of payload.entry ?? []) for (const c of e.changes ?? []) if (c.value?.metadata?.phone_number_id) ids.add(c.value.metadata.phone_number_id);
  return [...ids];
}

/** IDs de WABA presentes no payload (account_update pode vir sem phone_number_id). */
export function payloadWabaIds(payload: WaPayload) {
  const ids = new Set<string>();
  for (const e of payload.entry ?? []) {
    if (e.id) ids.add(e.id);
    for (const c of e.changes ?? []) if (c.value?.waba_info?.waba_id) ids.add(c.value.waba_info.waba_id);
  }
  return [...ids];
}

/** Processa o payload do webhook da Meta. Idempotente (waMessageId é único). */
export async function processWebhookPayload(payload: WaPayload, now = new Date()) {
  const stats = { messages: 0, statuses: 0, duplicates: 0, unknownNumber: 0, echoes: 0, history: 0, contacts: 0, skipped: 0, accountEvents: 0 };
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      for (const st of v.statuses ?? []) {
        const error = st.errors?.map((e) => e.message ?? e.title).join("; ") || null;
        if (await applyMessageStatus(st.id, st.status, error)) { stats.statuses++; continue; }
        // O webhook pode chegar antes de o envio gravar o wamid: guarda para conciliar depois.
        const n = v.metadata?.phone_number_id ? await prisma.whatsAppNumber.findFirst({ where: { phoneNumberId: v.metadata.phone_number_id } }) : null;
        if (n) await logIntegration(n.organizationId, "WHATSAPP", st.status === "failed" ? "warn" : "info", "Status de mensagem recebido pelo webhook", { waMessageId: st.id, status: st.status, error }, n.id);
      }

      if (change.field === "account_update" || v.event) {
        const wabaId = v.waba_info?.waba_id ?? entry.id;
        const numbers = wabaId ? await prisma.whatsAppNumber.findMany({ where: { wabaId } }) : [];
        if (numbers.length) { await handleAccountUpdate(numbers, v, now); stats.accountEvents++; }
        continue;
      }

      const hasContent = v.messages?.length || v.message_echoes?.length || v.history?.length || v.state_sync?.length;
      if (!hasContent) continue;
      const number = v.metadata?.phone_number_id ? await prisma.whatsAppNumber.findUnique({ where: { phoneNumberId: v.metadata.phone_number_id } }) : null;
      if (!number || !number.active) { stats.unknownNumber += (v.messages?.length ?? 0) + (v.message_echoes?.length ?? 0); continue; }

      for (const echo of v.message_echoes ?? []) {
        const r = await handleMessageEcho(number, echo, now);
        if (r === "stored") stats.echoes++; else if (r === "duplicate") stats.duplicates++; else stats.skipped++;
      }
      for (const h of v.history ?? []) {
        const r = await handleHistory(number, h, now);
        stats.history += r.stored; stats.duplicates += r.duplicates; stats.skipped += r.skipped;
      }
      if (v.state_sync?.length) stats.contacts += await handleStateSync(number, v.state_sync, now);

      for (const m of v.messages ?? []) {
        if (await prisma.message.findUnique({ where: { waMessageId: m.id } })) { stats.duplicates++; continue; }
        const phone = m.from ? normalizePhone(m.from) ?? m.from : null;
        if (!phone) {
          // Usuário identificado apenas pelo ID de usuário da Meta (sem telefone): não há como responder pela Cloud API com segurança.
          await logIntegration(number.organizationId, "WHATSAPP", "warn", "Mensagem recebida sem telefone (apenas ID de usuário da Meta); não processada", { id: m.id }, number.id);
          stats.skipped++; continue;
        }
        const unsupported = m.type === "unsupported" || m.errors?.some((e) => e.code === 131051 || e.code === 131060);
        // Áudio: baixa da Meta e transcreve, para a IA entender como se fosse texto.
        if (m.type === "audio" && m.audio?.id) await ackAudio(number, phone, m.id, m.timestamp ? new Date(Number(m.timestamp) * 1000) : now, now);
        const heard = m.type === "audio" && m.audio?.id ? await transcribeWhatsAppAudio(number, m.audio.id, m.audio.mime_type) : null;
        await handleInboundMessage({
          number,
          phone,
          waMessageId: m.id,
          body: (heard ? `🎤 [Áudio transcrito]: ${heard}` : null) ?? m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title
            ?? (unsupported ? "[Tipo de mensagem não suportado pela API do WhatsApp]" : `${describeMessage(m)} — peça para o cliente escrever em texto`),
          profileName: v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name,
          at: m.timestamp ? new Date(Number(m.timestamp) * 1000) : now,
        }, now);
        stats.messages++;
      }
    }
  }
  return stats;
}

/** Agente responsável: o da conversa, o padrão do número, ou o agente ativo da unidade. */
export async function resolveAgent(organizationId: string, conv: { agentId: string | null; unitId: string | null }, number: WhatsAppNumber | null) {
  const ids = [conv.agentId, number?.defaultAgentId].filter(Boolean) as string[];
  for (const id of ids) {
    const a = await prisma.agent.findFirst({ where: { id, organizationId, active: true } });
    if (a) return a;
  }
  return prisma.agent.findFirst({
    where: { organizationId, active: true, kind: { in: ["ATENDIMENTO", "AGENDAMENTO"] }, OR: [{ unitId: conv.unitId ?? undefined }, { unitId: null }] },
    orderBy: [{ unitId: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
  });
}

export async function handleInboundMessage(
  m: { number: WhatsAppNumber; phone: string; waMessageId: string | null; body: string; profileName?: string; at: Date },
  now = new Date(),
) {
  const organizationId = m.number.organizationId;
  const client = await findClient(organizationId, m.phone);
  const conv = await getOrCreateConversation({ organizationId, phone: client?.phone ?? m.phone, whatsappNumberId: m.number.id, clientId: client?.id, unitId: client?.unitId ?? m.number.unitId });
  await prisma.message.create({
    data: { conversationId: conv.id, direction: "IN", author: "CLIENTE", body: m.body.slice(0, 4000), waMessageId: m.waMessageId, status: "recebida", createdAt: m.at },
  });
  const reopened = conv.status === "FINALIZADA";
  await prisma.conversation.update({
    where: { id: conv.id },
    data: {
      lastInboundAt: m.at, lastMessageAt: m.at, unread: { increment: 1 },
      ...(m.profileName && !conv.contactName ? { contactName: m.profileName.slice(0, 120) } : {}),
      ...(!conv.unitId && m.number.unitId ? { unitId: m.number.unitId } : {}),
      ...(reopened ? { status: "NOVA", humanControl: false, assignedUserId: null, handoffReason: null } : {}),
    },
  });

  if (client) {
    await prisma.campaignRecipient.updateMany({
      where: { clientId: client.id, status: "ENVIADA", sentAt: { gte: new Date(now.getTime() - 30 * 86400000) } },
      data: { status: "RESPONDEU", respondedAt: now },
    });
  }

  // Descadastramento — tratado pelo sistema, não depende da IA.
  if (isOptOutMessage(m.body)) {
    if (client) {
      await prisma.client.update({ where: { id: client.id }, data: { optOutAt: now, consentWhatsapp: false } });
      await audit({ type: "WEBHOOK" }, "cliente.descadastro", "Client", client.id, { via: "WhatsApp" }, client.unitId);
    }
    await sendWhatsApp({ organizationId, conversationId: conv.id, phone: conv.phone, body: "Pronto! Você não vai mais receber mensagens automáticas da Seu Elizes. Se quiser agendar, é só chamar por aqui. 💈", kind: "REPLY", author: "SISTEMA" }, now);
    return { conversationId: conv.id, action: "opt_out" as const };
  }

  // Confirmação rápida de lembrete
  if (client && /^\s*confirm(ar|o|ado)?\s*!?\s*$/i.test(m.body)) {
    const appt = await prisma.appointment.findFirst({
      where: { clientId: client.id, status: "AGENDADO", startsAt: { gt: now, lte: new Date(now.getTime() + 48 * 3600000) } },
      include: { unit: true }, orderBy: { startsAt: "asc" },
    });
    if (appt) {
      await prisma.appointment.update({ where: { id: appt.id }, data: { status: "CONFIRMADO", confirmedAt: now } });
      await audit({ type: "WEBHOOK" }, "agendamento.confirmado", "Appointment", appt.id, { via: "WhatsApp" }, appt.unitId);
      await enqueueJob("flow.event", { trigger: "AGENDAMENTO_CONFIRMADO", organizationId, unitId: appt.unitId, clientId: client.id, conversationId: conv.id, appointmentId: appt.id, eventKey: `${appt.id}:confirmado` }, { uniqueKey: `flow:conf:${appt.id}` });
      await sendWhatsApp({ organizationId, conversationId: conv.id, phone: conv.phone, body: `Presença confirmada para ${formatDateBR(appt.startsAt, appt.unit.timezone)} às ${formatTimeBR(appt.startsAt, appt.unit.timezone)}. Até lá! 💈`, kind: "REPLY", author: "SISTEMA" }, now);
      return { conversationId: conv.id, action: "confirmed" as const };
    }
  }

  // Fluxos "Nova mensagem" (podem etiquetar, responder, acionar agente ou transferir).
  const flow = await runFlows({
    trigger: "NOVA_MENSAGEM", organizationId, unitId: conv.unitId ?? m.number.unitId, clientId: client?.id, conversationId: conv.id,
    phone: conv.phone, text: m.body, profileName: m.profileName, eventKey: m.waMessageId ?? `${conv.id}:${m.at.getTime()}`,
  }, now);
  if (flow.agentTriggered) return { conversationId: conv.id, action: "ai" as const };

  const fresh = await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
  if (fresh.humanControl) return { conversationId: conv.id, action: "human" as const };

  const agent = await resolveAgent(organizationId, fresh, m.number);
  const unit = fresh.unitId ? await prisma.unit.findUnique({ where: { id: fresh.unitId } }) : null;
  if (!agent || (unit && !unit.enabled)) {
    await handoffToHuman(conv.id, !agent ? "Nenhum agente de IA ativo para este número/unidade." : "Unidade ainda não habilitada para atendimento automático.");
    return { conversationId: conv.id, action: "human" as const };
  }
  if (fresh.agentId !== agent.id) await prisma.conversation.update({ where: { id: conv.id }, data: { agentId: agent.id } });
  await enqueueJob("ai.reply", { conversationId: conv.id }, { uniqueKey: m.waMessageId ? `ai:${m.waMessageId}` : undefined }); // roda já pelo webhook (sem depender do agendador)
  return { conversationId: conv.id, action: "ai" as const };
}

export async function assumeConversation(conversationId: string, userId: string) {
  await prisma.conversation.update({ where: { id: conversationId }, data: { humanControl: true, assignedUserId: userId, status: "EM_ATENDIMENTO", unread: 0 } });
  await audit({ type: "USUARIO", userId }, "conversa.assumir", "Conversation", conversationId);
}

export async function transferConversation(conversationId: string, fromUserId: string, toUserId: string | null) {
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { humanControl: true, assignedUserId: toUserId, status: toUserId ? "EM_ATENDIMENTO" : "AGUARDANDO_HUMANO" },
  });
  await audit({ type: "USUARIO", userId: fromUserId }, "conversa.transferir", "Conversation", conversationId, { para: toUserId ?? "fila" });
}

export async function releaseToAI(conversationId: string, userId: string, agentId?: string | null) {
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { humanControl: false, assignedUserId: null, status: "IA", handoffReason: null, ...(agentId ? { agentId } : {}) },
  });
  await audit({ type: "USUARIO", userId }, "conversa.devolver_ia", "Conversation", conversationId);
}

export async function finishConversation(conversationId: string, userId: string) {
  await prisma.conversation.update({ where: { id: conversationId }, data: { status: "FINALIZADA", humanControl: false, assignedUserId: null, unread: 0 } });
  await audit({ type: "USUARIO", userId }, "conversa.finalizar", "Conversation", conversationId);
}

export async function sendHumanMessage(conversationId: string, userId: string, body: string) {
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  if (!conv.humanControl || conv.assignedUserId !== userId) {
    throw new Error("Assuma a conversa antes de responder (evita respostas simultâneas com a IA).");
  }
  const r = await sendWhatsApp({ organizationId: conv.organizationId, conversationId: conv.id, phone: conv.phone, body, kind: "REPLY", author: "USUARIO", userId });
  await audit({ type: "USUARIO", userId }, "conversa.mensagem", "Conversation", conversationId, { status: r.status } as Prisma.InputJsonValue, conv.unitId);
  if (r.status !== "enviada") await logIntegration(conv.organizationId, "WHATSAPP", "warn", "Mensagem do atendente não enviada", { motivo: "reason" in r ? r.reason : r.status });
  return r;
}
