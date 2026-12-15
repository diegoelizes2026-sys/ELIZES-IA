// Testes dos módulos da plataforma SEU ELIZES IA: vários números, agentes, fluxos e etiquetas.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { handleInboundMessage, processWebhookPayload } from "@/lib/conversations";
import { runFlows } from "@/lib/flows";
import { replyToConversation, withinBusinessHours, buildAgentPrompt, FIXED_RULES } from "@/lib/ai/assistant";
import { toolsFor } from "@/lib/ai/tools";
import { createAppointment, cancelAppointment } from "@/lib/booking";
import { at, fixture, NOW, resetDb, WED } from "./helpers";

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  await resetDb();
  f = await fixture();
});

describe("Vários números de WhatsApp", () => {
  it("cada número direciona a conversa para a sua unidade; número desconhecido é ignorado", async () => {
    const numB = await prisma.whatsAppNumber.create({ data: { organizationId: f.organizationId, unitId: f.other.id, phoneNumberId: "1000000002", wabaId: "w", label: "[TESTE] B" } });
    const msg = (pnid: string, id: string) => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: pnid }, messages: [{ from: "5585988887777", id, type: "text", text: { body: "oi" } }] } }] }] });
    await processWebhookPayload(msg(f.number.phoneNumberId, "w1"), NOW);
    await processWebhookPayload(msg(numB.phoneNumberId, "w2"), NOW);
    const s = await processWebhookPayload(msg("999", "w3"), NOW);
    expect(s.unknownNumber).toBe(1);
    const convs = await prisma.conversation.findMany({ where: { phone: "5585988887777" }, orderBy: { createdAt: "asc" } });
    expect(convs).toHaveLength(2); // uma conversa por número
    expect(convs.map((c) => c.unitId)).toEqual([f.unit.id, f.other.id]);
  });

  it("unidade com IA desabilitada: conversa vai direto para humano", async () => {
    const numB = await prisma.whatsAppNumber.create({ data: { organizationId: f.organizationId, unitId: f.other.id, phoneNumberId: "1000000003", wabaId: "w", label: "[TESTE] B" } });
    const r = await handleInboundMessage({ number: numB, phone: "5585988880000", waMessageId: "x1", body: "oi", at: NOW }, NOW);
    expect(r.action).toBe("human");
    expect(await prisma.job.count({ where: { type: "ai.reply" } })).toBe(0);
  });
});

describe("Agentes de IA", () => {
  it("palavra-chave de transferência leva ao atendimento humano sem chamar a IA", async () => {
    await prisma.agent.update({ where: { id: f.agent.id }, data: { handoffKeywords: ["gerente"] } });
    const r = await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "k1", body: "Quero falar com o GERENTE", at: NOW }, NOW);
    const out = await replyToConversation(r.conversationId, NOW);
    expect(out.handoff).toBe(true);
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: r.conversationId } });
    expect(conv.humanControl).toBe(true);
    const run = await prisma.agentRun.findFirstOrThrow({ where: { agentId: f.agent.id } });
    expect(run.outcome).toBe("transferiu");
  });

  it("fora do horário do agente não chama a IA", async () => {
    await prisma.agent.update({ where: { id: f.agent.id }, data: { businessHours: { "2": ["14:00", "18:00"] } } }); // terça à tarde
    const r = await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "h1", body: "oi", at: NOW }, NOW);
    const out = await replyToConversation(r.conversationId, NOW); // terça 09:00
    expect(out.reason).toMatch(/Fora do horário/);
    expect(withinBusinessHours({ "2": ["08:00", "10:00"] }, NOW)).toBe(true);
    expect(withinBusinessHours({}, NOW)).toBe(true);
  });

  it("agente desativado não responde", async () => {
    const r = await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "d1", body: "oi", at: NOW }, NOW);
    await prisma.agent.update({ where: { id: f.agent.id }, data: { active: false } });
    expect((await replyToConversation(r.conversationId, NOW)).handoff).toBe(true);
  });

  it("só as ferramentas habilitadas são enviadas ao modelo (transferência sempre disponível)", () => {
    const names = toolsFor(["listar_servicos"]).map((t) => t.name);
    expect(names.sort()).toEqual(["listar_servicos", "transferir_para_atendente"]);
  });

  it("regras fixas sempre presentes no prompt, junto com a base de conhecimento", async () => {
    await prisma.knowledgeItem.create({ data: { agentId: f.agent.id, title: "Estacionamento", content: "[TESTE] Há estacionamento em frente." } });
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: f.agent.id }, include: { knowledge: true } });
    const p = buildAgentPrompt(agent);
    expect(p).toContain(FIXED_RULES);
    expect(p).toContain("Há estacionamento");
  });
});

describe("Fluxos de automação", () => {
  it("Nova mensagem com palavra-chave: etiqueta e transfere (IA não é acionada)", async () => {
    const tag = await prisma.tag.create({ data: { organizationId: f.organizationId, name: "Reclamação" } });
    await prisma.flow.create({
      data: {
        organizationId: f.organizationId, name: "[TESTE] Reclamações", trigger: "NOVA_MENSAGEM", active: true, triggerConfig: { contem: "reclamação, péssimo" },
        actions: [{ type: "ADICIONAR_ETIQUETA", tagId: tag.id }, { type: "TRANSFERIR", motivo: "Reclamação" }],
      },
    });
    const r = await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "f1", body: "Atendimento péssimo", at: NOW }, NOW);
    expect(r.action).toBe("human");
    expect(await prisma.conversationTag.count({ where: { conversationId: r.conversationId, tagId: tag.id } })).toBe(1);
    expect(await prisma.job.count({ where: { type: "ai.reply" } })).toBe(0);
    // mensagem sem a palavra-chave não dispara
    const r2 = await handleInboundMessage({ number: f.number, phone: "5585977776666", waMessageId: "f2", body: "oi", at: NOW }, NOW);
    expect(r2.action).toBe("ai");
  });

  it("cada fluxo executa no máximo uma vez por evento", async () => {
    await prisma.flow.create({ data: { organizationId: f.organizationId, name: "x", trigger: "NOVO_CLIENTE", active: true, actions: [{ type: "REGISTRAR_CLIENTE" }] } });
    const ev = { trigger: "NOVO_CLIENTE" as const, organizationId: f.organizationId, clientId: f.client.id, eventKey: "e1" };
    expect((await runFlows(ev, NOW)).executed).toBe(1);
    expect((await runFlows(ev, NOW)).executed).toBe(0);
  });

  it("agendamento confirmado e cancelado enfileiram eventos de fluxo", async () => {
    const a = await createAppointment({ unitId: f.unit.id, clientId: f.client.id, professionalId: f.pro.id, serviceId: f.service.id, startsAt: at(WED, "10:00"), source: "PAINEL", actor: { type: "SISTEMA" }, now: NOW });
    await cancelAppointment(a.id, "teste", { type: "SISTEMA" });
    const jobs = await prisma.job.findMany({ where: { type: "flow.event" } });
    expect(jobs.map((j) => (j.payload as { trigger: string }).trigger).sort()).toEqual(["AGENDAMENTO_CANCELADO", "AGENDAMENTO_CONFIRMADO"]);
  });

  it("mensagem do fluxo sem WhatsApp configurado é registrada como falha (não finge envio)", async () => {
    await prisma.client.update({ where: { id: f.client.id }, data: { isTest: false } });
    await prisma.flow.create({ data: { organizationId: f.organizationId, name: "y", trigger: "NOVA_MENSAGEM", active: true, actions: [{ type: "ENVIAR_MENSAGEM", body: "Olá {{nome}}" }] } });
    const r = await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "m1", body: "oi", at: NOW }, NOW);
    const run = await prisma.flowRun.findFirstOrThrow();
    expect(run.status).toBe("erro");
    expect(await prisma.message.count({ where: { conversationId: r.conversationId, direction: "OUT", status: "falhou" } })).toBe(1);
  });
});
