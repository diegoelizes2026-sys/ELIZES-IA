"use server";
import { z } from "zod";
import { redirect } from "next/navigation";
import type { AgentKind } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertUser, assertUnit } from "@/lib/auth";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { DEFAULT_AGENT_TOOLS, MODELS, EFFORTS } from "@/lib/agents";
import { ALL_TOOL_NAMES } from "@/lib/ai/tools";
import { testAgent } from "@/lib/ai/assistant";
import { ForbiddenError } from "@/lib/permissions";
import { getIntegration, type OpenAIConfig, type OpenAISecrets } from "@/lib/integrations";

async function own(id: string) {
  const user = await assertUser("agents.manage");
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id } });
  if (agent.organizationId !== user.organizationId) throw new ForbiddenError();
  if (agent.unitId) assertUnit(user, agent.unitId);
  return { user, agent };
}

export async function createAgentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await assertUser("agents.manage");
  const kind = z.enum(["ATENDIMENTO", "AGENDAMENTO", "RECUPERACAO", "PERSONALIZADO"]).parse(fd.get("kind")) as AgentKind;
  const name = str(fd, "name");
  if (name.length < 3) return { ok: false, message: "Informe um nome." };
  const a = await prisma.agent.create({ data: { organizationId: user.organizationId, kind, name, tools: DEFAULT_AGENT_TOOLS[kind], active: false } });
  await audit({ type: "USUARIO", userId: user.id }, "agente.criar", "Agent", a.id, { nome: name });
  redirect(`/agentes/${a.id}`);
}

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);

export async function saveAgentAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, agent } = await own(str(fd, "id"));
    const unitId = optStr(fd, "unitId");
    if (unitId) assertUnit(user, unitId);
    const hours: Record<string, [string, string]> = {};
    if (fd.get("always") !== "on") {
      for (let d = 0; d < 7; d++) {
        if (fd.get(`d${d}`) !== "on") continue;
        const s = hhmm.parse(fd.get(`s${d}`)), e = hhmm.parse(fd.get(`e${d}`));
        if (s >= e) throw new Error("Horário de início deve ser antes do fim.");
        hours[String(d)] = [s, e];
      }
      if (!Object.keys(hours).length) throw new Error("Marque ao menos um dia ou 'Atende 24h'.");
    }
    const tools = fd.getAll("tools").map(String).filter((t) => ALL_TOOL_NAMES.includes(t));
    const model = str(fd, "model");
    const effort = str(fd, "effort");
    const informationSource = z.enum(["SYSTEM_AND_KNOWLEDGE", "INTERNAL_ONLY", "KNOWLEDGE_FIRST"]).parse(fd.get("informationSource"));
    const reasoningPolicy = z.enum(["CONSULT_AND_VALIDATE", "FAST", "CAREFUL"]).parse(fd.get("reasoningPolicy"));
    const unknownAnswerPolicy = z.enum(["ASK_OR_HANDOFF", "HANDOFF"]).parse(fd.get("unknownAnswerPolicy"));
    if (!MODELS.some((m) => m.value === model) || !EFFORTS.some((e) => e.value === effort)) throw new Error("Modelo ou esforço inválido.");
    await prisma.agent.update({
      where: { id: agent.id },
      data: {
        name: z.string().trim().min(3).max(80).parse(fd.get("name")),
        description: optStr(fd, "description"),
        kind: z.enum(["ATENDIMENTO", "AGENDAMENTO", "RECUPERACAO", "PERSONALIZADO"]).parse(fd.get("kind")),
        unitId,
        personality: str(fd, "personality").slice(0, 2000),
        instructions: str(fd, "instructions").slice(0, 8000),
        reasoningInstructions: str(fd, "reasoningInstructions").slice(0, 12000),
        informationSource,
        reasoningPolicy,
        unknownAnswerPolicy,
        objective: str(fd, "objective").slice(0, 1000),
        welcomeMessage: optStr(fd, "welcomeMessage"),
        outOfHoursMessage: optStr(fd, "outOfHoursMessage"),
        handoffRules: str(fd, "handoffRules").slice(0, 2000),
        handoffKeywords: str(fd, "handoffKeywords").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 30),
        businessHours: hours,
        tools, model, effort,
      },
    });
    await audit({ type: "USUARIO", userId: user.id }, "agente.editar", "Agent", agent.id, { ferramentas: tools });
    return "Agente salvo.";
  }, "/agentes");
}

export async function toggleAgentAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, agent } = await own(str(fd, "id"));
    const active = !agent.active;
    if (active) {
      if (!agent.instructions.trim() && !agent.objective.trim()) throw new Error("Defina objetivo ou instruções antes de ativar.");
      const ai = await getIntegration<OpenAIConfig, OpenAISecrets>(user.organizationId, "OPENAI");
      if (ai.config.enabled === false || (!ai.secrets.apiKey && !process.env.OPENAI_API_KEY)) throw new Error("Configure a chave da API da OpenAI e habilite a integração em Integrações antes de ativar.");
    }
    await prisma.agent.update({ where: { id: agent.id }, data: { active } });
    await audit({ type: "USUARIO", userId: user.id }, active ? "agente.ativar" : "agente.desativar", "Agent", agent.id);
    return active ? "Agente ativado." : "Agente desativado.";
  }, "/agentes");
}

export async function duplicateAgentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { user, agent } = await own(str(fd, "id"));
  const knowledge = await prisma.knowledgeItem.findMany({ where: { agentId: agent.id } });
  const { id: _id, createdAt: _c, updatedAt: _u, businessHours, ...rest } = agent;
  const copy = await prisma.agent.create({
    data: { ...rest, businessHours: businessHours ?? {}, name: `${agent.name} (cópia)`, active: false, knowledge: { create: knowledge.map((k) => ({ title: k.title, content: k.content })) } },
  });
  await audit({ type: "USUARIO", userId: user.id }, "agente.duplicar", "Agent", copy.id, { origem: agent.id });
  redirect(`/agentes/${copy.id}`);
}

export async function deleteAgentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { user, agent } = await own(str(fd, "id"));
  await prisma.$transaction([
    prisma.conversation.updateMany({ where: { agentId: agent.id }, data: { agentId: null } }),
    prisma.whatsAppNumber.updateMany({ where: { defaultAgentId: agent.id }, data: { defaultAgentId: null } }),
    prisma.agent.delete({ where: { id: agent.id } }),
  ]);
  await audit({ type: "USUARIO", userId: user.id }, "agente.excluir", "Agent", agent.id, { nome: agent.name });
  redirect("/agentes");
}

export async function saveKnowledgeAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, agent } = await own(str(fd, "agentId"));
    const title = z.string().trim().min(2, "Título curto demais.").max(120).parse(fd.get("title"));
    const content = z.string().trim().min(2, "Conteúdo vazio.").max(10000).parse(fd.get("content"));
    const id = optStr(fd, "id");
    if (id) await prisma.knowledgeItem.updateMany({ where: { id, agentId: agent.id }, data: { title, content } });
    else await prisma.knowledgeItem.create({ data: { agentId: agent.id, title, content } });
    await audit({ type: "USUARIO", userId: user.id }, "agente.conhecimento", "Agent", agent.id, { titulo: title });
    return "Base de conhecimento atualizada.";
  }, "/agentes");
}

export async function deleteKnowledgeAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { agent } = await own(str(fd, "agentId"));
    await prisma.knowledgeItem.deleteMany({ where: { id: str(fd, "id"), agentId: agent.id } });
    return "Item removido.";
  }, "/agentes");
}

export async function testAgentAction(_: { ok: boolean; message: string } | null, fd: FormData) {
  const { agent } = await own(str(fd, "id"));
  const text = str(fd, "text");
  if (!text) return { ok: false, message: "Escreva uma mensagem de teste." };
  const r = await testAgent(agent.id, text.slice(0, 2000));
  return { ok: r.ok, message: r.text };
}
