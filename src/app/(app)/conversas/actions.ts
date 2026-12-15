"use server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertUser, assertUnit } from "@/lib/auth";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { assumeConversation, transferConversation, releaseToAI, finishConversation, sendHumanMessage } from "@/lib/conversations";
import { audit } from "@/lib/audit";
import { ForbiddenError } from "@/lib/permissions";

async function guard(conversationId: string) {
  const user = await assertUser("conversations.view");
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  if (conv.organizationId !== user.organizationId) throw new ForbiddenError();
  if (conv.unitId) assertUnit(user, conv.unitId);
  return { user, conv };
}

export async function assumeAction(_: ActionState, fd: FormData) {
  return run(async () => { const { user, conv } = await guard(str(fd, "id")); await assumeConversation(conv.id, user.id); return "Você assumiu o atendimento. A IA não responderá esta conversa."; }, "/conversas");
}

export async function transferAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, conv } = await guard(str(fd, "id"));
    const to = optStr(fd, "userId");
    if (to) {
      const target = await prisma.user.findFirst({ where: { id: to, organizationId: user.organizationId, active: true } });
      if (!target) throw new Error("Atendente inválido.");
    }
    await transferConversation(conv.id, user.id, to);
    return to ? "Conversa transferida." : "Conversa devolvida para a fila de atendimento humano.";
  }, "/conversas");
}

export async function releaseAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, conv } = await guard(str(fd, "id"));
    const agentId = optStr(fd, "agentId");
    if (agentId && !(await prisma.agent.findFirst({ where: { id: agentId, organizationId: user.organizationId, active: true } }))) throw new Error("Agente inválido ou desativado.");
    await releaseToAI(conv.id, user.id, agentId);
    return "Conversa devolvida para a IA.";
  }, "/conversas");
}

export async function finishAction(_: ActionState, fd: FormData) {
  return run(async () => { const { user, conv } = await guard(str(fd, "id")); await finishConversation(conv.id, user.id); return "Conversa finalizada."; }, "/conversas");
}

export async function sendAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, conv } = await guard(str(fd, "id"));
    const body = z.string().trim().min(1, "Escreva a mensagem.").max(4000).parse(fd.get("body"));
    const r = await sendHumanMessage(conv.id, user.id, body);
    if (r.status === "enviada") return "Mensagem enviada.";
    throw new Error(`Mensagem NÃO enviada: ${"reason" in r ? r.reason : r.status}`);
  }, "/conversas");
}

export async function tagAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, conv } = await guard(str(fd, "id"));
    const tagId = str(fd, "tagId");
    const tag = await prisma.tag.findFirst({ where: { id: tagId, organizationId: user.organizationId } });
    if (!tag) throw new Error("Escolha uma etiqueta.");
    if (fd.get("mode") === "remove") {
      await prisma.conversationTag.deleteMany({ where: { conversationId: conv.id, tagId } });
    } else {
      await prisma.conversationTag.upsert({ where: { conversationId_tagId: { conversationId: conv.id, tagId } }, create: { conversationId: conv.id, tagId }, update: {} });
    }
    await audit({ type: "USUARIO", userId: user.id }, "conversa.etiqueta", "Conversation", conv.id, { etiqueta: tag.name, modo: str(fd, "mode") || "add" }, conv.unitId);
    return "Etiquetas atualizadas.";
  }, "/conversas");
}

export async function saveTagAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("conversations.view");
    const name = z.string().trim().min(2, "Nome da etiqueta muito curto.").max(40).parse(fd.get("name"));
    await prisma.tag.upsert({
      where: { organizationId_name: { organizationId: user.organizationId, name } },
      create: { organizationId: user.organizationId, name, category: str(fd, "category") || "Geral", color: str(fd, "color") || "orange" },
      update: { category: str(fd, "category") || "Geral", color: str(fd, "color") || "orange" },
    });
    return "Etiqueta salva.";
  }, "/conversas");
}

export async function saveQuickReplyAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("conversations.view");
    const shortcut = "/" + z.string().trim().min(2).max(30).regex(/^\/?[a-z0-9_-]+$/i, "Atalho: letras, números, - ou _.").parse(fd.get("shortcut")).replace(/^\//, "").toLowerCase();
    const title = z.string().trim().min(2).max(60).parse(fd.get("title"));
    const body = z.string().trim().min(2).max(2000).parse(fd.get("body"));
    await prisma.quickReply.upsert({
      where: { organizationId_shortcut: { organizationId: user.organizationId, shortcut } },
      create: { organizationId: user.organizationId, shortcut, title, body },
      update: { title, body },
    });
    await audit({ type: "USUARIO", userId: user.id }, "resposta_rapida.salvar", "QuickReply", shortcut);
    return "Resposta rápida salva.";
  }, "/conversas");
}

export async function deleteQuickReplyAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("conversations.view");
    await prisma.quickReply.deleteMany({ where: { id: str(fd, "id"), organizationId: user.organizationId } });
    return "Resposta rápida removida.";
  }, "/conversas");
}
