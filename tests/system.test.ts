import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { BookingError, cancelAppointment, completeAppointment, createAppointment, listAvailableSlots, rescheduleAppointment } from "@/lib/booking";
import { sendWhatsApp } from "@/lib/whatsapp";
import { handleInboundMessage, processWebhookPayload, assumeConversation, sendHumanMessage } from "@/lib/conversations";
import { findInactiveClients } from "@/lib/crm";
import { approveCampaign, prepareCampaign, startCampaign, processCampaignBatch, CampaignError } from "@/lib/campaigns";
import { executeTool } from "@/lib/ai/tools";
import { replyToConversation } from "@/lib/ai/assistant";
import { can } from "@/lib/permissions";
import { dashboardKpis, financeSummary } from "@/lib/metrics";
import { toPdf, toXlsx } from "@/lib/export";
import { encryptJson, decryptJson } from "@/lib/crypto";
import { saveIntegration, getIntegration } from "@/lib/integrations";
import { appBarber, AppBarberUnavailableError } from "@/lib/appbarber";
import { at, fixture, MON, NOW, resetDb, WED } from "./helpers";

const ADMIN_ACTOR = { type: "SISTEMA" as const };
let f: Awaited<ReturnType<typeof fixture>>;

beforeEach(async () => {
  await resetDb();
  f = await fixture();
});

const book = (startsAt: Date, extra: Partial<Parameters<typeof createAppointment>[0]> = {}) =>
  createAppointment({ unitId: f.unit.id, clientId: f.client.id, professionalId: f.pro.id, serviceId: f.service.id, startsAt, source: "PAINEL", actor: ADMIN_ACTOR, now: NOW, ...extra });

describe("Agenda e agendamentos", () => {
  it("consulta de agenda lista horários livres por profissional", async () => {
    const r = await listAvailableSlots({ unitId: f.unit.id, serviceId: f.service.id, dateStr: WED, now: NOW });
    expect(r).toHaveLength(2);
    expect(r[0].slots.map((s) => s.time)).toContain("09:00");
  });

  it("consulta de folga: segunda-feira sem jornada aparece como folga", async () => {
    const r = await listAvailableSlots({ unitId: f.unit.id, serviceId: f.service.id, dateStr: MON, now: NOW });
    expect(r.every((p) => p.status === "FOLGA" && p.slots.length === 0)).toBe(true);
  });

  it("folga pontual (TimeOff) bloqueia o dia inteiro", async () => {
    await prisma.timeOff.create({ data: { professionalId: f.pro.id, startsAt: at(WED, "00:00"), endsAt: at("2027-03-11", "00:00"), type: "FOLGA" } });
    const r = await listAvailableSlots({ unitId: f.unit.id, serviceId: f.service.id, dateStr: WED, professionalId: f.pro.id, now: NOW });
    expect(r[0].status).toBe("FOLGA");
    await expect(book(at(WED, "10:00"))).rejects.toThrow(BookingError);
  });

  it("consulta de horário de almoço: não oferece nem aceita 12:00–13:00", async () => {
    const r = await listAvailableSlots({ unitId: f.unit.id, serviceId: f.service.id, dateStr: WED, professionalId: f.pro.id, now: NOW });
    const times = r[0].slots.map((s) => s.time);
    expect(times).not.toContain("12:00");
    expect(times).not.toContain("12:45");
    await expect(book(at(WED, "12:00"))).rejects.toThrow(/almoço/);
  });

  it("cria agendamento e o horário some da disponibilidade", async () => {
    const a = await book(at(WED, "10:00"));
    expect(a.status).toBe("AGENDADO");
    expect(a.estimatedCents).toBe(4000);
    const r = await listAvailableSlots({ unitId: f.unit.id, serviceId: f.service.id, dateStr: WED, professionalId: f.pro.id, now: NOW });
    expect(r[0].slots.map((s) => s.time)).not.toContain("10:00");
    expect(r[0].slots.map((s) => s.time)).not.toContain("09:45"); // 09:45+30 invadiria 10:00
  });

  it("prevenção de agendamento duplicado (sequencial)", async () => {
    await book(at(WED, "10:00"));
    await expect(book(at(WED, "10:15"), { clientId: f.client2.id })).rejects.toThrow(/ocupado/);
  });

  it("prevenção de agendamento duplicado (simultâneo) — só um vence", async () => {
    const results = await Promise.allSettled([
      book(at(WED, "14:00")),
      book(at(WED, "14:00"), { clientId: f.client2.id }),
      book(at(WED, "14:15"), { clientId: f.client2.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.appointment.count({ where: { professionalId: f.pro.id } })).toBe(1);
  });

  it("o banco recusa sobreposição mesmo se a aplicação falhar", async () => {
    await book(at(WED, "15:00"));
    await expect(prisma.appointment.create({
      data: { unitId: f.unit.id, clientId: f.client2.id, professionalId: f.pro.id, serviceId: f.service.id, startsAt: at(WED, "15:10"), endsAt: at(WED, "15:40"), estimatedCents: 0 },
    })).rejects.toThrow();
  });

  it("outro profissional no mesmo horário é permitido", async () => {
    await book(at(WED, "10:00"));
    await expect(book(at(WED, "10:00"), { professionalId: f.pro2.id, clientId: f.client2.id })).resolves.toBeTruthy();
  });

  it("cancelamento libera o horário; remarcação valida a nova agenda", async () => {
    const a = await book(at(WED, "10:00"));
    await cancelAppointment(a.id, "teste", ADMIN_ACTOR);
    const b = await book(at(WED, "10:00"), { clientId: f.client2.id });
    await expect(rescheduleAppointment(b.id, at(WED, "12:30"), ADMIN_ACTOR, undefined, NOW)).rejects.toThrow(/almoço/);
    const moved = await rescheduleAppointment(b.id, at(WED, "16:00"), ADMIN_ACTOR, undefined, NOW);
    expect(moved.startsAt.toISOString()).toBe(at(WED, "16:00").toISOString());
  });

  it("separação por unidade: profissional de outra unidade não pode ser agendado", async () => {
    await expect(book(at(WED, "10:00"), { professionalId: f.otherPro.id })).rejects.toThrow(/inválido/);
  });

  it("agendamento NÃO é faturamento; só o atendimento concluído conta", async () => {
    const a = await book(at(WED, "10:00"));
    const period = { unitIds: [f.unit.id], from: at(WED, "00:00"), to: at("2027-03-11", "00:00") };
    let fin = await financeSummary(period);
    expect(fin.confirmedCents).toBe(0);
    expect(fin.estimatedCents).toBe(4000);
    await completeAppointment(a.id, 4500, "PIX", ADMIN_ACTOR);
    fin = await financeSummary(period);
    expect(fin.confirmedCents).toBe(4500);
    expect(fin.estimatedCents).toBe(0);
  });
});

describe("WhatsApp: envio, duplicidade e descadastramento", () => {
  it("sem WhatsApp configurado a mensagem é registrada como FALHOU (nunca simula envio)", async () => {
    await prisma.client.update({ where: { id: f.client.id }, data: { isTest: false } });
    await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "wamid.1", body: "oi", at: NOW }, NOW);
    const r = await sendWhatsApp({ organizationId: f.organizationId, phone: f.client.phone, body: "teste", kind: "REPLY", author: "SISTEMA" }, NOW);
    expect(r.status).toBe("falhou");
  });

  it("bloqueio de mensagens duplicadas (dedupeKey)", async () => {
    await prisma.client.update({ where: { id: f.client.id }, data: { isTest: false } });
    const p = { organizationId: f.organizationId, phone: f.client.phone, body: "lembrete", kind: "TRANSACTIONAL" as const, author: "SISTEMA" as const, dedupeKey: "reminder:x", template: { name: "lembrete" } };
    await sendWhatsApp(p, NOW);
    expect((await sendWhatsApp(p, NOW)).status).toBe("duplicada");
    expect(await prisma.message.count({ where: { dedupeKey: "reminder:x" } })).toBe(1);
  });

  it("fora da janela de 24h exige modelo aprovado", async () => {
    await prisma.client.update({ where: { id: f.client.id }, data: { isTest: false } });
    const r = await sendWhatsApp({ organizationId: f.organizationId, phone: f.client.phone, body: "oi", kind: "TRANSACTIONAL", author: "SISTEMA" }, NOW);
    expect(r).toMatchObject({ status: "bloqueada", reason: expect.stringContaining("24h") });
  });

  it("marketing exige consentimento", async () => {
    await prisma.client.update({ where: { id: f.client2.id }, data: { isTest: false } });
    const r = await sendWhatsApp({ organizationId: f.organizationId, phone: f.client2.phone, body: "promo", kind: "MARKETING", author: "SISTEMA", template: { name: "promo" } }, NOW);
    expect(r).toMatchObject({ status: "bloqueada", reason: expect.stringContaining("consentimento") });
  });

  it("descadastramento: 'SAIR' registra opt-out e bloqueia envios automáticos", async () => {
    await prisma.client.update({ where: { id: f.client.id }, data: { isTest: false } });
    const r = await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "wamid.2", body: "SAIR", at: NOW }, NOW);
    expect(r.action).toBe("opt_out");
    const c = await prisma.client.findUniqueOrThrow({ where: { id: f.client.id } });
    expect(c.optOutAt).not.toBeNull();
    expect(c.consentWhatsapp).toBe(false);
    const s = await sendWhatsApp({ organizationId: f.organizationId, phone: f.client.phone, body: "lembrete", kind: "TRANSACTIONAL", author: "SISTEMA", template: { name: "x" } }, NOW);
    expect(s).toMatchObject({ status: "bloqueada", reason: expect.stringContaining("descadastramento") });
  });

  it("dados de teste nunca recebem envio real", async () => {
    const s = await sendWhatsApp({ organizationId: f.organizationId, phone: f.client.phone, body: "x", kind: "REPLY", author: "SISTEMA" }, NOW);
    expect(s).toMatchObject({ status: "bloqueada", reason: expect.stringContaining("teste") });
  });

  it("identificação pelo WhatsApp: webhook liga a conversa ao cliente (com/sem 9º dígito) e é idempotente", async () => {
    const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: f.number.phoneNumberId }, messages: [{ from: "558599990001", id: "wamid.abc", type: "text", text: { body: "Oi, quero cortar" }, timestamp: String(Math.floor(NOW.getTime() / 1000)) }] } }] }] };
    const s1 = await processWebhookPayload(payload, NOW);
    const s2 = await processWebhookPayload(payload, NOW);
    expect(s1.messages).toBe(1);
    expect(s2.duplicates).toBe(1);
    const conv = await prisma.conversation.findFirstOrThrow({ where: { clientId: f.client.id } });
    expect(conv.phone).toBe(f.client.phone);
    expect(await prisma.job.count({ where: { type: "ai.reply" } })).toBe(1);
  });

  it("humano assume a conversa: IA não responde e só o responsável escreve", async () => {
    const r = await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "wamid.h", body: "oi", at: NOW }, NOW);
    const admin = await prisma.user.create({ data: { organizationId: f.organizationId, name: "A", email: "a@t.local", passwordHash: "x", role: "RECEPCAO" } });
    const other = await prisma.user.create({ data: { organizationId: f.organizationId, name: "B", email: "b@t.local", passwordHash: "x", role: "RECEPCAO" } });
    await assumeConversation(r.conversationId, admin.id);
    expect((await replyToConversation(r.conversationId, NOW)).reason).toMatch(/humano/);
    await expect(sendHumanMessage(r.conversationId, other.id, "olá")).rejects.toThrow(/Assuma/);
  });
});

describe("IA: ferramentas e regras", () => {
  const ctx = () => ({ organizationId: f.organizationId, agentId: f.agent.id, conversationId: "", phone: f.client.phone, clientId: f.client.id, now: NOW });
  beforeEach(async () => {
    const conv = await prisma.conversation.create({ data: { organizationId: f.organizationId, channelKey: `none:${f.client.phone}`, phone: f.client.phone, clientId: f.client.id, unitId: f.unit.id, agentId: f.agent.id } });
    ctx().conversationId = conv.id;
    (globalThis as { convId?: string }).convId = conv.id;
  });
  const c = () => ({ ...ctx(), conversationId: (globalThis as { convId?: string }).convId! });

  it("não agenda sem confirmação explícita do cliente", async () => {
    const r = await executeTool("criar_agendamento", { unidade_id: f.unit.id, servico_id: f.service.id, profissional_id: f.pro.id, inicio: at(WED, "10:00").toISOString(), cliente_confirmou: false }, c());
    expect(r.ok).toBe(false);
    expect(await prisma.appointment.count()).toBe(0);
  });

  it("consulta + agenda com confirmação; confirma só após sucesso do sistema", async () => {
    const q = await executeTool("consultar_horarios", { unidade_id: f.unit.id, servico_id: f.service.id, data: WED, profissional_id: f.pro.id }, c());
    const slot = (q.data as { profissionais: { horarios: { startsAt: string }[] }[] }).profissionais[0].horarios[0];
    const r = await executeTool("criar_agendamento", { unidade_id: f.unit.id, servico_id: f.service.id, profissional_id: f.pro.id, inicio: slot.startsAt, cliente_confirmou: true }, c());
    expect(r.ok).toBe(true);
    const again = await executeTool("criar_agendamento", { unidade_id: f.unit.id, servico_id: f.service.id, profissional_id: f.pro.id, inicio: slot.startsAt, cliente_confirmou: true }, c());
    expect(again.ok).toBe(false);
    expect(await prisma.appointment.count({ where: { source: "IA" } })).toBe(1);
  });

  it("não atende unidade não habilitada (piloto)", async () => {
    const r = await executeTool("listar_servicos", { unidade_id: f.other.id }, c());
    expect(r.ok).toBe(false);
  });

  it("não expõe nem cancela agendamento de outro cliente", async () => {
    const a = await book(at(WED, "10:00"), { clientId: f.client2.id });
    const list = await executeTool("meus_agendamentos", {}, c());
    expect((list.data as { agendamentos: unknown[] }).agendamentos).toHaveLength(0);
    const r = await executeTool("cancelar_agendamento", { agendamento_id: a.id, motivo: "x", cliente_confirmou: true }, c());
    expect(r.ok).toBe(false);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("AGENDADO");
  });

  it("cancelamento autorizado pelo próprio cliente", async () => {
    const a = await book(at(WED, "10:00"));
    const r = await executeTool("cancelar_agendamento", { agendamento_id: a.id, motivo: "imprevisto", cliente_confirmou: true }, c());
    expect(r.ok).toBe(true);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("CANCELADO");
  });

  it("sem chave do Claude a conversa vai para atendimento humano (não finge resposta)", async () => {
    const inbound = await handleInboundMessage({ number: f.number, phone: f.client.phone, waMessageId: "wamid.ai", body: "oi", at: NOW }, NOW);
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: inbound.conversationId } });
    expect(conv.agentId).toBe(f.agent.id); // agente ativo da empresa foi atribuído
    const prev = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const r = await replyToConversation(conv.id, NOW);
    process.env.ANTHROPIC_API_KEY = prev;
    expect(r.handoff).toBe(true);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })).status).toBe("AGUARDANDO_HUMANO");
  });
});

describe("CRM e campanhas", () => {
  async function visit(clientId: string, daysAgo: number, cents = 4000) {
    await prisma.visit.create({ data: { unitId: f.unit.id, clientId, serviceName: "Corte", performedAt: new Date(NOW.getTime() - daysAgo * 86400000), amountCents: cents, professionalId: f.pro.id } });
  }

  it("recuperação de cliente inativo: segmentação por dias", async () => {
    const c3 = await prisma.client.create({ data: { organizationId: f.organizationId, unitId: f.unit.id, name: "[TESTE] Ana", phone: "5585999990003", consentWhatsapp: true, isTest: true } });
    await visit(f.client.id, 20);
    await visit(f.client2.id, 200);
    await visit(c3.id, 5);
    const all = await findInactiveClients({ unitIds: [f.unit.id], minDays: 15, now: NOW });
    expect(all.map((x) => x.name).sort()).toEqual(["[TESTE] João Silva", "[TESTE] Pedro Souza"]);
    const over150 = await findInactiveClients({ unitIds: [f.unit.id], minDays: 150, now: NOW });
    expect(over150.map((x) => x.name)).toEqual(["[TESTE] Pedro Souza"]);
    expect(await findInactiveClients({ unitIds: [f.other.id], minDays: 15, now: NOW })).toHaveLength(0);
  });

  it("cliente com agendamento futuro não entra como inativo", async () => {
    await visit(f.client.id, 60);
    await book(at(WED, "10:00"));
    expect(await findInactiveClients({ unitIds: [f.unit.id], minDays: 15, now: NOW })).toHaveLength(0);
  });

  it("campanha SENTIMOS SUA FALTA: elegibilidade, aprovação obrigatória e sem envio duplicado", async () => {
    process.env.ALLOW_TEST_SENDS = "true";
    try {
      await visit(f.client.id, 170);
      await visit(f.client2.id, 180); // sem consentimento
      const optOut = await prisma.client.create({ data: { organizationId: f.organizationId, unitId: f.unit.id, name: "[TESTE] Saiu", phone: "5585999990009", consentWhatsapp: true, optOutAt: NOW, isTest: true } });
      await visit(optOut.id, 300);
      const admin = await prisma.user.create({ data: { organizationId: f.organizationId, name: "Adm", email: "adm@t.local", passwordHash: "x", role: "ADMIN" } });
      const camp = await prisma.campaign.create({ data: { organizationId: f.organizationId, name: "Sentimos sua falta", type: "SENTIMOS_SUA_FALTA", unitId: f.unit.id, minDaysInactive: 150, messageBody: "Olá, {{nome}}!", waTemplateName: "sentimos_sua_falta", createdById: admin.id } });
      const rep = await prepareCampaign(camp.id, ADMIN_ACTOR, NOW);
      expect(rep.eligible).toBe(1);
      expect(rep.excluded.semConsentimento).toBe(1);
      expect(rep.excluded.descadastrados).toBe(1);
      await expect(startCampaign(camp.id, ADMIN_ACTOR)).rejects.toThrow(CampaignError); // sem aprovação
      await approveCampaign(camp.id, { type: "USUARIO", userId: admin.id });
      await startCampaign(camp.id, ADMIN_ACTOR);
      await processCampaignBatch(camp.id, 25, NOW);
      const r = await prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId: camp.id } });
      expect(r.status).toBe("FALHOU"); // WhatsApp não configurado nos testes: falha registrada, nunca "enviada"
      // Repetir o envio não duplica (dedupeKey)
      await prisma.campaignRecipient.update({ where: { id: r.id }, data: { status: "PENDENTE" } });
      await prisma.campaign.update({ where: { id: camp.id }, data: { status: "ENVIANDO" } });
      await processCampaignBatch(camp.id, 25, NOW);
      expect(await prisma.message.count({ where: { dedupeKey: { contains: camp.id } } })).toBe(1);
    } finally {
      delete process.env.ALLOW_TEST_SENDS;
    }
  });

  it("retorno do cliente é atribuído à campanha e vira receita recuperada", async () => {
    const admin = await prisma.user.create({ data: { organizationId: f.organizationId, name: "Adm", email: "adm2@t.local", passwordHash: "x", role: "ADMIN" } });
    const camp = await prisma.campaign.create({ data: { organizationId: f.organizationId, name: "C", type: "RECUPERACAO", minDaysInactive: 30, messageBody: "x", createdById: admin.id, status: "CONCLUIDA" } });
    await prisma.campaignRecipient.create({ data: { campaignId: camp.id, clientId: f.client.id, status: "ENVIADA", sentAt: new Date(NOW.getTime() - 86400000), personalizedBody: "x", daysInactive: 60 } });
    const a = await book(at(WED, "10:00"));
    expect((await prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId: camp.id } })).status).toBe("AGENDOU");
    await completeAppointment(a.id, 5000, "Dinheiro", ADMIN_ACTOR);
    const rec = await prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId: camp.id } });
    expect(rec.status).toBe("RETORNOU");
    expect(rec.recoveredCents).toBe(5000);
    const k = await dashboardKpis({ unitIds: [f.unit.id], from: at(WED, "00:00"), to: at("2027-03-11", "00:00") }, NOW);
    expect(k.recoveredRevenueCents).toBe(5000);
    expect(k.revenueCents).toBe(5000);
  });
});

describe("Permissões, segurança e relatórios", () => {
  it("controle de permissões por perfil", () => {
    expect(can("ADMIN", "integrations.manage")).toBe(true);
    expect(can("GERENTE", "integrations.manage")).toBe(false);
    expect(can("GERENTE", "campaigns.approve")).toBe(true);
    expect(can("RECEPCAO", "finance.view")).toBe(false);
    expect(can("RECEPCAO", "agenda.manage")).toBe(true);
    expect(can("BARBEIRO", "clients.view")).toBe(false);
    expect(can("BARBEIRO", "agenda.view")).toBe(true);
  });

  it("segredos de integração ficam criptografados no banco", async () => {
    await saveIntegration(f.organizationId, "WHATSAPP", { phoneNumberId: "123" }, { accessToken: "EAAG-segredo-123" });
    const row = await prisma.integration.findUniqueOrThrow({ where: { organizationId_provider: { organizationId: f.organizationId, provider: "WHATSAPP" } } });
    expect(row.secretsEnc).not.toContain("EAAG");
    expect(JSON.stringify(row.config)).not.toContain("EAAG");
    expect((await getIntegration(f.organizationId, "WHATSAPP")).secrets).toMatchObject({ accessToken: "EAAG-segredo-123" });
    // salvar de novo com campo vazio mantém o segredo
    await saveIntegration(f.organizationId, "WHATSAPP", { phoneNumberId: "123" }, { accessToken: "" });
    expect((await getIntegration(f.organizationId, "WHATSAPP")).secrets).toMatchObject({ accessToken: "EAAG-segredo-123" });
    expect(decryptJson(encryptJson({ a: 1 }))).toEqual({ a: 1 });
  });

  it("AppBarber: sem documentação oficial nenhuma operação é simulada", async () => {
    await expect(appBarber.listClients()).rejects.toThrow(AppBarberUnavailableError);
    await saveIntegration(f.organizationId, "APPBARBER", { baseUrl: "https://exemplo.invalid" }, {});
    const s = await appBarber.sync(f.organizationId);
    expect(s.ran).toEqual([]);
    await prisma.unit.update({ where: { id: f.unit.id }, data: { agendaSource: "APPBARBER" } });
    await expect(book(at(WED, "10:00"))).rejects.toThrow(AppBarberUnavailableError);
    expect(await prisma.appointment.count()).toBe(0);
  });

  it("exportação de relatórios em PDF e Excel", async () => {
    const t = [{ title: "Resumo", columns: ["Indicador", "Valor"], rows: [["Faturamento", "R$ 10,00"], ["Atendimentos", 3]] }];
    const pdf = toPdf("Relatório", "teste", t);
    const xlsx = await toXlsx("Relatório", t);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(xlsx.subarray(0, 2).toString()).toBe("PK");
  });

  it("registro de quem executou cada operação (auditoria)", async () => {
    const u = await prisma.user.create({ data: { organizationId: f.organizationId, name: "R", email: "r@t.local", passwordHash: "x", role: "RECEPCAO" } });
    const a = await book(at(WED, "10:00"), { actor: { type: "USUARIO", userId: u.id } });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: a.id, action: "agendamento.criar" } });
    expect(log.userId).toBe(u.id);
    expect(log.actorType).toBe("USUARIO");
  });
});
