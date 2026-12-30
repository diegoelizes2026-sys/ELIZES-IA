// Envio de teste da campanha: só o número informado recebe, com o modelo da Meta; a campanha não muda.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { sendCampaignTest } from "@/lib/campaigns";
import { fixture, resetDb, setupWhatsApp } from "./helpers";

let f: Awaited<ReturnType<typeof fixture>>;
let userId = "";
beforeEach(async () => {
  await resetDb(); f = await fixture();
  userId = (await prisma.user.create({ data: { organizationId: f.organizationId, name: "[TESTE] Gestor", email: "gestor@teste.local", passwordHash: "x", role: "ADMIN" } })).id;
});
afterEach(() => vi.unstubAllGlobals());

describe("Teste de campanha", () => {
  it("manda o modelo só para o número de teste, sem mexer na campanha", async () => {
    await prisma.whatsAppNumber.delete({ where: { id: f.number.id } });
    await setupWhatsApp(f.organizationId, f.unit.id);
    const c = await prisma.campaign.create({ data: { organizationId: f.organizationId, unitId: f.unit.id, name: "[TESTE] Volta", type: "SENTIMOS_SUA_FALTA", minDaysInactive: 30, messageBody: "Olá {{nome}}, sentimos sua falta!", waTemplateName: "sentimos_sua_falta", createdById: userId } });
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ messages: [{ id: "wamid.T1" }] }), { status: 200 }); }));
    const r = await sendCampaignTest(c.id, "(85) 98888-7777", { type: "SISTEMA" });
    expect(r.waMessageId).toBe("wamid.T1");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "5585988887777", type: "template", template: { name: "sentimos_sua_falta", language: { code: "pt_BR" } } });
    const after = await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.status).toBe("RASCUNHO");
    expect(await prisma.campaignRecipient.count({ where: { campaignId: c.id } })).toBe(0);
  });

  it("modelo recusado pela Meta: mostra o erro real", async () => {
    await prisma.whatsAppNumber.delete({ where: { id: f.number.id } });
    await setupWhatsApp(f.organizationId, f.unit.id);
    const c = await prisma.campaign.create({ data: { organizationId: f.organizationId, unitId: f.unit.id, name: "[TESTE] Volta", type: "SENTIMOS_SUA_FALTA", minDaysInactive: 30, messageBody: "Olá {{nome}}!", waTemplateName: "nao_existe", createdById: userId } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Template name does not exist in the translation", code: 132001 } }), { status: 404 })));
    await expect(sendCampaignTest(c.id, "85988887777", { type: "SISTEMA" })).rejects.toThrow(/Template name does not exist/);
  });
});
