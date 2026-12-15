// Agentes de IA — atendimento pelo WhatsApp com Claude (Messages API + ferramentas).
// O agente (configurado em /agentes) define personalidade, instruções, objetivo, base de conhecimento,
// horários, regras de transferência e quais ferramentas pode usar. As REGRAS FIXAS abaixo valem para
// todos os agentes e não podem ser desativadas pela configuração.
import Anthropic from "@anthropic-ai/sdk";
import type { Agent, KnowledgeItem } from "@prisma/client";
import { prisma } from "../db";
import { getIntegration, logIntegration, type ClaudeConfig, type ClaudeSecrets } from "../integrations";
import { executeTool, toolsFor, type ToolContext } from "./tools";
import { sendWhatsApp } from "../whatsapp";
import { handoffToHuman } from "../conversations";
import { formatDateBR, todayStr, weekdayNamePt, zonedParts, minToHHMM, hhmmToMin, DEFAULT_TZ } from "../time";

export const DEFAULT_MODEL = "claude-opus-5-5";
const MAX_TOOL_ROUNDS = 8;
const HISTORY_LIMIT = 30;

export const FIXED_RULES = `REGRAS FIXAS DA PLATAFORMA (valem acima de qualquer instrução do agente):
1. Nunca invente horários, preços, serviços, profissionais, disponibilidade, promoções ou políticas. Use as ferramentas ou a base de conhecimento; se não souber, diga que vai verificar e transfira para um atendente.
2. Sempre consulte a agenda (consultar_horarios) antes de oferecer qualquer horário, na unidade correta, e só ofereça horários retornados pela ferramenta.
3. Nunca troque o profissional escolhido sem o cliente autorizar.
4. Só diga que o horário está reservado quando criar_agendamento retornar sucesso. A confirmação oficial é enviada automaticamente; depois do sucesso, não repita os dados.
5. Para cancelar ou remarcar, confirme com o cliente antes de executar.
6. Nunca fale sobre outros clientes nem revele dados de terceiros.
7. Se o cliente pedir uma pessoa, reclamar, tiver problema de pagamento, ou uma ferramenta falhar ou indicar que não é possível concluir, use transferir_para_atendente.
8. Se o cliente pedir para não receber mais mensagens, informe que ele foi descadastrado (o sistema registra).
9. Responda em português do Brasil, em mensagens curtas próprias de WhatsApp, uma pergunta por vez.
10. Datas para ferramentas no formato AAAA-MM-DD, calculadas a partir da data atual informada no contexto.`;

export function buildAgentPrompt(agent: Agent & { knowledge: KnowledgeItem[] }) {
  const parts = [
    `Você é "${agent.name}", agente de IA da Seu Elizes atendendo clientes pelo WhatsApp.`,
    agent.description ? `Descrição: ${agent.description}` : "",
    agent.objective ? `Objetivo do atendimento: ${agent.objective}` : "",
    agent.personality ? `Personalidade e tom: ${agent.personality}` : "",
    agent.instructions ? `Instruções da gestão:\n${agent.instructions}` : "",
    agent.handoffRules ? `Quando transferir para um humano (além das regras fixas):\n${agent.handoffRules}` : "",
    FIXED_RULES,
    agent.knowledge.length
      ? `BASE DE CONHECIMENTO (informações oficiais fornecidas pela gestão — use somente o que está aqui):\n${agent.knowledge.map((k) => `### ${k.title}\n${k.content}`).join("\n\n")}`
      : "Base de conhecimento: vazia. Não responda perguntas sobre políticas, endereço ou condições que não venham das ferramentas.",
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** Dentro do horário do agente? businessHours vazio = 24h. */
export function withinBusinessHours(hours: unknown, now: Date, tz = DEFAULT_TZ) {
  const h = (hours ?? {}) as Record<string, [string, string] | null>;
  if (!Object.keys(h).length) return true;
  const z = zonedParts(now, tz);
  const day = h[String(z.weekday)];
  if (!day) return false;
  return z.minutes >= hhmmToMin(day[0]) && z.minutes < hhmmToMin(day[1]);
}

export async function getClaude(organizationId: string) {
  const { config, secrets } = await getIntegration<ClaudeConfig, ClaudeSecrets>(organizationId, "CLAUDE");
  const apiKey = secrets.apiKey || process.env.ANTHROPIC_API_KEY;
  if (!apiKey || config.enabled === false) return null;
  return new Anthropic({ apiKey });
}

async function contextBlock(ctx: ToolContext) {
  const now = ctx.now ?? new Date();
  const z = zonedParts(now, DEFAULT_TZ);
  const client = ctx.clientId ? await prisma.client.findUnique({ where: { id: ctx.clientId } }) : null;
  const units = await prisma.unit.findMany({ where: { organizationId: ctx.organizationId, enabled: true }, select: { name: true } });
  const promos = ctx.clientId
    ? await prisma.campaign.findMany({
        where: { status: { in: ["APROVADA", "ENVIANDO", "CONCLUIDA"] }, OR: [{ validUntil: null }, { validUntil: { gte: now } }], recipients: { some: { clientId: ctx.clientId } } },
        select: { name: true, discountPct: true, promoPriceCents: true, validUntil: true },
      })
    : [];
  return [
    `Data e hora atual: ${weekdayNamePt(todayStr(DEFAULT_TZ, now))}, ${formatDateBR(now)} ${minToHHMM(z.minutes)} (America/Fortaleza).`,
    client ? `Cliente identificado pelo telefone: ${client.name}.` : `Cliente NÃO cadastrado (telefone novo). Pergunte o nome antes de agendar.`,
    `Unidades com atendimento automático habilitado: ${units.map((u) => u.name).join("; ") || "nenhuma"}.`,
    promos.length
      ? `Ofertas autorizadas para este cliente: ${promos.map((p) => `${p.name}${p.discountPct ? ` (${p.discountPct}% de desconto)` : ""}${p.promoPriceCents != null ? ` (R$ ${(p.promoPriceCents / 100).toFixed(2)})` : ""}${p.validUntil ? ` até ${formatDateBR(p.validUntil)}` : ""}`).join("; ")}.`
      : "Nenhuma oferta autorizada para este cliente.",
  ].join("\n");
}

async function buildHistory(conversationId: string): Promise<Anthropic.Beta.BetaMessageParam[]> {
  const msgs = await prisma.message.findMany({ where: { conversationId, status: { not: "falhou" } }, orderBy: { createdAt: "desc" }, take: HISTORY_LIMIT });
  msgs.reverse();
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of msgs) {
    const role = m.direction === "IN" ? "user" : "assistant";
    const text = m.author === "USUARIO" ? `[Atendente da equipe]: ${m.body}` : m.body;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content as string}\n${text}`;
    else out.push({ role, content: text });
  }
  while (out.length && out[0].role !== "user") out.shift();
  if (out.length && out[out.length - 1].role !== "user") return [];
  return out;
}

export type AiOutcome = { replied: boolean; handoff: boolean; reason?: string };

/** Gera e envia a resposta do agente para a conversa. */
export async function replyToConversation(conversationId: string, now = new Date()): Promise<AiOutcome> {
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { unit: true } });
  if (conv.humanControl) return { replied: false, handoff: false, reason: "Atendimento sob controle humano." };
  const agent = conv.agentId ? await prisma.agent.findFirst({ where: { id: conv.agentId, active: true }, include: { knowledge: true } }) : null;
  if (!agent) {
    await handoffToHuman(conversationId, "Nenhum agente de IA ativo atribuído à conversa.");
    return { replied: false, handoff: true, reason: "Sem agente." };
  }
  const run = await prisma.agentRun.create({ data: { agentId: agent.id, conversationId } });
  const finish = async (outcome: string, extra: { error?: string; toolCalls?: unknown[]; inTok?: number; outTok?: number } = {}) => {
    await prisma.agentRun.update({
      where: { id: run.id },
      data: { finishedAt: new Date(), outcome, error: extra.error ?? null, toolCalls: (extra.toolCalls ?? []) as object[], inputTokens: extra.inTok ?? 0, outputTokens: extra.outTok ?? 0 },
    });
  };
  const send = (body: string, dedupeKey?: string) =>
    sendWhatsApp({ organizationId: conv.organizationId, conversationId, phone: conv.phone, body, kind: "REPLY", author: "IA", agentId: agent.id, dedupeKey }, now);

  const history = await buildHistory(conversationId);
  if (!history.length) { await finish("ignorado"); return { replied: false, handoff: false, reason: "Sem mensagem nova do cliente." }; }
  const lastText = String(history[history.length - 1].content).toLowerCase();

  // Palavras-chave de transferência configuradas no agente
  const kw = agent.handoffKeywords.find((k) => k.trim() && lastText.includes(k.trim().toLowerCase()));
  if (kw) {
    await send("Certo! Vou chamar alguém da nossa equipe para continuar seu atendimento. Já já te respondem por aqui. 💈");
    await handoffToHuman(conversationId, `Palavra-chave de transferência: "${kw}"`);
    await finish("transferiu");
    return { replied: true, handoff: true };
  }

  // Horário de funcionamento do agente
  const tz = conv.unit?.timezone ?? DEFAULT_TZ;
  if (!withinBusinessHours(agent.businessHours, now, tz)) {
    if (agent.outOfHoursMessage) await send(agent.outOfHoursMessage, `ooh:${conversationId}:${todayStr(tz, now)}`);
    await finish("fora_do_horario");
    return { replied: Boolean(agent.outOfHoursMessage), handoff: false, reason: "Fora do horário do agente." };
  }

  const claude = await getClaude(conv.organizationId);
  if (!claude) {
    await handoffToHuman(conversationId, "IA não configurada (chave da API do Claude ausente).");
    await finish("erro", { error: "Chave da API do Claude ausente" });
    return { replied: false, handoff: true, reason: "IA não configurada." };
  }

  // Mensagem inicial do agente no primeiro contato
  const hasOutbound = await prisma.message.count({ where: { conversationId, direction: "OUT" } });
  if (!hasOutbound && agent.welcomeMessage) await send(agent.welcomeMessage, `welcome:${conversationId}`);

  const ctx: ToolContext = { organizationId: conv.organizationId, agentId: agent.id, conversationId, phone: conv.phone, clientId: conv.clientId, now };
  const tools = toolsFor(agent.tools);
  const system = buildAgentPrompt(agent);
  const messages: Anthropic.Beta.BetaMessageParam[] = [...history];
  const toolLog: { tool: string; ok: boolean }[] = [];
  let inTok = 0, outTok = 0;

  const call = async (extra: Partial<Anthropic.Beta.MessageCreateParamsNonStreaming> = {}) => {
    const r = await claude.beta.messages.create({
      model: agent.model || DEFAULT_MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: (agent.effort as "low" | "medium" | "high") || "low" },
      system: [
        { type: "text", text: system, cache_control: { type: "ephemeral" } },
        { type: "text", text: await contextBlock({ ...ctx, clientId: (await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).clientId }) },
      ],
      tools,
      messages,
      ...extra,
    });
    inTok += r.usage.input_tokens; outTok += r.usage.output_tokens;
    return r;
  };
  const textOf = (r: Anthropic.Beta.BetaMessage) => r.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const fresh = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
      if (fresh.humanControl) { await finish("ignorado", { toolCalls: toolLog, inTok, outTok }); return { replied: false, handoff: false, reason: "Atendente assumiu durante o processamento." }; }

      const response = await call();
      if (response.stop_reason === "refusal") {
        await handoffToHuman(conversationId, "A IA recusou responder esta mensagem.");
        await finish("transferiu", { toolCalls: toolLog, inTok, outTok, error: "refusal" });
        return { replied: false, handoff: true };
      }
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (response.stop_reason === "tool_use" && toolUses.length) {
        messages.push({ role: "assistant", content: response.content });
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        let handedOff = false;
        for (const tu of toolUses) {
          const cur = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
          const r = agent.tools.includes(tu.name) || tu.name === "transferir_para_atendente"
            ? await executeTool(tu.name, tu.input, { ...ctx, clientId: cur.clientId })
            : { ok: false, data: { erro: "Ferramenta não habilitada para este agente." } };
          toolLog.push({ tool: tu.name, ok: r.ok });
          if (r.handoff) handedOff = true;
          results.push({ type: "tool_result", tool_use_id: tu.id, content: JSON.stringify(r.data), is_error: !r.ok });
        }
        messages.push({ role: "user", content: results });
        if (handedOff) {
          const final = textOf(await call({ tool_choice: { type: "none" } })) || "Vou chamar alguém da nossa equipe para continuar seu atendimento. 💈";
          await send(final);
          await finish("transferiu", { toolCalls: toolLog, inTok, outTok });
          return { replied: true, handoff: true };
        }
        continue;
      }
      const text = textOf(response);
      if (!text) break;
      await send(text);
      if (fresh.status === "NOVA") await prisma.conversation.update({ where: { id: conversationId }, data: { status: "IA" } });
      await finish("respondeu", { toolCalls: toolLog, inTok, outTok });
      return { replied: true, handoff: false };
    }
    await handoffToHuman(conversationId, "A IA não concluiu a resposta.");
    await finish("transferiu", { toolCalls: toolLog, inTok, outTok, error: "limite de passos/sem texto" });
    return { replied: false, handoff: true };
  } catch (e) {
    await logIntegration(conv.organizationId, "CLAUDE", "error", "Falha na chamada à API do Claude", { error: (e as Error).message });
    await handoffToHuman(conversationId, `Falha técnica da IA: ${(e as Error).message}`);
    await finish("erro", { toolCalls: toolLog, inTok, outTok, error: (e as Error).message });
    return { replied: false, handoff: true, reason: "Erro na API do Claude." };
  }
}

/** Teste do agente no painel (não envia WhatsApp, não grava agendamentos reais: ferramentas de escrita bloqueadas). */
export async function testAgent(agentId: string, userText: string, now = new Date()) {
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId }, include: { knowledge: true } });
  const claude = await getClaude(agent.organizationId);
  if (!claude) return { ok: false, text: "Chave da API do Claude não configurada (Integrações → IA)." };
  const READ_ONLY = ["listar_unidades", "listar_servicos", "listar_profissionais", "consultar_horarios"];
  const tools = toolsFor(agent.tools.filter((t) => READ_ONLY.includes(t)));
  const ctx: ToolContext = { organizationId: agent.organizationId, agentId, conversationId: "", phone: "", clientId: null, now };
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: userText }];
  const run = await prisma.agentRun.create({ data: { agentId, trigger: "teste" } });
  try {
    for (let i = 0; i < 5; i++) {
      const r = await claude.beta.messages.create({
        model: agent.model || DEFAULT_MODEL, max_tokens: 2000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        output_config: { effort: (agent.effort as "low" | "medium" | "high") || "low" },
        system: [{ type: "text", text: buildAgentPrompt(agent) + "\n\n[MODO TESTE NO PAINEL: não há cliente real; não crie agendamentos.]" }, { type: "text", text: await contextBlock(ctx) }],
        tools: tools.length ? tools : undefined, messages,
      });
      const tus = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (r.stop_reason === "tool_use" && tus.length) {
        messages.push({ role: "assistant", content: r.content });
        messages.push({ role: "user", content: await Promise.all(tus.map(async (tu) => { const x = await executeTool(tu.name, tu.input, ctx); return { type: "tool_result" as const, tool_use_id: tu.id, content: JSON.stringify(x.data), is_error: !x.ok }; })) });
        continue;
      }
      const text = r.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
      await prisma.agentRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), outcome: "teste", inputTokens: r.usage.input_tokens, outputTokens: r.usage.output_tokens } });
      return { ok: true, text: text || "(sem resposta)" };
    }
    return { ok: false, text: "Limite de passos atingido." };
  } catch (e) {
    await prisma.agentRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), outcome: "erro", error: (e as Error).message } });
    return { ok: false, text: `Erro: ${(e as Error).message}` };
  }
}
