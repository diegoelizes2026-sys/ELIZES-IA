// Demonstração para a análise da Meta. As respostas da Graph API são SIMULADAS só aqui (teste),
// no formato oficial; em produção o envio é real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { saveIntegration } from "@/lib/integrations";
import { encryptJson } from "@/lib/crypto";
import { sendDemoMessage, verifyDemoConnection } from "@/lib/wa-demo";
import { processWebhookPayload } from "@/lib/conversations";
import { fixture, resetDb } from "./helpers";

const PNID = "109999999999999";
type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let respond: (c: Call) => { status: number; json: unknown } = () => ({ status: 500, json: {} });

let f: Awaited<ReturnType<typeof fixture>>;
let numberId: string;
let userId: string;
beforeEach(async () => {
  await resetDb();
  f = await fixture();
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const c = { method: init?.method ?? "GET", path: url.pathname.replace(/^\/v\d+\.\d+\//, ""), body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    const r = respond(c);
    return new Response(JSON.stringify(r.json), { status: r.status });
  }));
  await saveIntegration(f.organizationId, "WHATSAPP", { graphVersion: "v27.0" }, { appSecret: "s", verifyToken: "v" });
  const n = await prisma.whatsAppNumber.create({ data: { organizationId: f.organizationId, unitId: f.unit.id, label: "Número de teste Meta", phoneNumberId: PNID, wabaId: "209999999999999", tokenEnc: encryptJson({ accessToken: "EAAG-teste" }), status: "CONECTADO" } });
  numberId = n.id;
  userId = (await prisma.user.create({ data: { organizationId: f.organizationId, name: "[TESTE] Admin", email: `demo${Date.now()}@teste.local`, passwordHash: "x", role: "ADMIN" } })).id;
});
afterEach(() => vi.unstubAllGlobals());

const status = (id: string, s: string, errors?: unknown) => processWebhookPayload({ entry: [{ id: "209999999999999", changes: [{ field: "messages", value: { metadata: { phone_number_id: PNID }, statuses: [{ id, status: s, ...(errors ? { errors } : {}) }] } }] }] } as never);

describe("Demonstração WhatsApp (análise da Meta)", () => {
  it("envia modelo de verdade, guarda o wamid e só avança o status pelo webhook (sem rebaixar)", async () => {
    respond = () => ({ status: 200, json: { messaging_product: "whatsapp", contacts: [{ wa_id: "5585999990000" }], messages: [{ id: "wamid.DEMO1" }] } });
    const r = await sendDemoMessage({ organizationId: f.organizationId, userId, numberId, to: "(85) 99999-0000", mode: "template" });
    expect(r.waMessageId).toBe("wamid.DEMO1");
    expect(calls[0].path).toBe(`${PNID}/messages`);
    expect(calls[0].body).toMatchObject({ type: "template", to: "5585999990000", template: { name: "hello_world", language: { code: "en_US" } } });
    expect((await prisma.message.findUnique({ where: { id: r.messageId } }))!.status).toBe("aceita");

    await status("wamid.DEMO1", "delivered");
    expect((await prisma.message.findUnique({ where: { id: r.messageId } }))!.status).toBe("entregue");
    await status("wamid.DEMO1", "sent"); // chegou atrasado: não rebaixa
    expect((await prisma.message.findUnique({ where: { id: r.messageId } }))!.status).toBe("entregue");
    await status("wamid.DEMO1", "read");
    expect((await prisma.message.findUnique({ where: { id: r.messageId } }))!.status).toBe("lida");
  });

  it("erro da Meta: grava como falhou, não mostra sucesso", async () => {
    respond = () => ({ status: 400, json: { error: { message: "Recipient phone number not in allowed list", code: 131030 } } });
    await expect(sendDemoMessage({ organizationId: f.organizationId, userId, numberId, to: "85999990000", mode: "template" })).rejects.toThrow(/not in allowed list/);
    const m = await prisma.message.findFirst({ where: { dedupeKey: { startsWith: "demo:" } } });
    expect(m!.status).toBe("falhou");
    expect(m!.waMessageId).toBeNull();
  });

  it("resposta sem wamid não conta como enviada", async () => {
    respond = () => ({ status: 200, json: { messaging_product: "whatsapp" } });
    await expect(sendDemoMessage({ organizationId: f.organizationId, userId, numberId, to: "85999990000", mode: "template" })).rejects.toThrow(/wamid/);
    expect((await prisma.message.findFirst({ where: { dedupeKey: { startsWith: "demo:" } } }))!.status).toBe("falhou");
  });

  it("texto livre fora da janela de 24h é recusado sem chamar a Meta", async () => {
    await expect(sendDemoMessage({ organizationId: f.organizationId, userId, numberId, to: "85999990000", mode: "text", text: "oi" })).rejects.toThrow(/24h/);
    expect(calls).toHaveLength(0);
  });

  it("webhook que chega antes de o wamid ser gravado é conciliado", async () => {
    respond = () => ({ status: 200, json: { messages: [{ id: "wamid.EARLY" }] } });
    // o webhook "failed" chega antes de a resposta da API ser gravada
    await status("wamid.EARLY", "failed", [{ title: "Message undeliverable" }]);
    const r = await sendDemoMessage({ organizationId: f.organizationId, userId, numberId, to: "85999990000", mode: "template" });
    const m = await prisma.message.findUnique({ where: { id: r.messageId } });
    expect(m!.status).toBe("falhou");
    expect(m!.error).toMatch(/undeliverable/);
  });

  it("verificar conexão é só leitura: não altera o status do número", async () => {
    respond = () => ({ status: 200, json: { display_phone_number: "+1 555-0100", verified_name: "Test Number", platform_type: "CLOUD_API", status: "CONNECTED" } });
    await prisma.whatsAppNumber.update({ where: { id: numberId }, data: { status: "PENDENTE" } });
    const info = await verifyDemoConnection(f.organizationId, numberId);
    expect(info.platform_type).toBe("CLOUD_API");
    expect(calls[0].method).toBe("GET");
    expect((await prisma.whatsAppNumber.findUnique({ where: { id: numberId } }))!.status).toBe("PENDENTE");
  });
});
