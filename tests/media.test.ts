// Áudio do cliente (transcrição) e envio da foto do profissional — Meta e OpenAI simuladas por fetch mock.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { processWebhookPayload } from "@/lib/conversations";
import { executeTool, toolsFor } from "@/lib/ai/tools";
import { saveIntegration } from "@/lib/integrations";
import { getOrCreateConversation } from "@/lib/whatsapp";
import { fixture, NOW, resetDb, setupWhatsApp } from "./helpers";

let f: Awaited<ReturnType<typeof fixture>>;
const calls: { url: string; body?: unknown }[] = [];
beforeEach(async () => {
  await resetDb();
  f = await fixture();
  calls.length = 0;
  await prisma.agent.update({ where: { id: f.agent.id }, data: { active: false } }); // a IA não responde nestes testes
});
afterEach(() => vi.unstubAllGlobals());

function mockFetch(transcript: string | null) {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/audio/transcriptions")) return transcript ? json({ text: transcript }) : json({ error: { message: "falhou" } }, 500);
    if (url.endsWith("/v21.0/777000111")) return json({ url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=777000111", mime_type: "audio/ogg", file_size: 1200 });
    if (url.startsWith("https://lookaside.fbsbx.com/")) return new Response(new Uint8Array([79, 103, 103, 83, 0, 1, 2, 3]), { status: 200 });
    if (url.endsWith("/messages")) return json({ messages: [{ id: "wamid.OUT" + calls.length }] });
    return json({ error: { message: "rota inesperada " + url } }, 404);
  }));
}
const audioMsg = (pnid: string) => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: pnid }, messages: [{ from: "5585988880000", id: "wamid.AUDIO1", type: "audio", audio: { id: "777000111", mime_type: "audio/ogg; codecs=opus", voice: true } }] } }] }] });

describe("Áudio do cliente", () => {
  it("baixa pela Meta, transcreve e grava o texto para a IA", async () => {
    const n = await setupWhatsApp(f.organizationId, f.unit.id);
    await saveIntegration(f.organizationId, "OPENAI", {}, { apiKey: "sk-test" });
    mockFetch("quero cortar amanhã às 15h");
    await processWebhookPayload(audioMsg(n.phoneNumberId), NOW);
    const m = await prisma.message.findFirstOrThrow({ where: { waMessageId: "wamid.AUDIO1" } });
    expect(m.body).toBe("🎤 [Áudio transcrito]: quero cortar amanhã às 15h");
    const dl = calls.find((c) => c.url.startsWith("https://lookaside.fbsbx.com/"));
    expect(dl).toBeTruthy();
  });

  it("se a transcrição falhar, não inventa: fica como áudio e pede texto", async () => {
    const n = await setupWhatsApp(f.organizationId, f.unit.id);
    await saveIntegration(f.organizationId, "OPENAI", {}, { apiKey: "sk-test" });
    mockFetch(null);
    await processWebhookPayload(audioMsg(n.phoneNumberId), NOW);
    const m = await prisma.message.findFirstOrThrow({ where: { waMessageId: "wamid.AUDIO1" } });
    expect(m.body).toContain("[Áudio]");
    expect(m.body).toContain("peça para o cliente escrever");
  });
});

async function openConv(numberId: string) {
  const c = await getOrCreateConversation({ organizationId: f.organizationId, phone: "5585988880000", whatsappNumberId: numberId, unitId: f.unit.id });
  return prisma.conversation.update({ where: { id: c.id }, data: { lastInboundAt: NOW } });
}

describe("Foto do profissional", () => {
  it("envia a foto do AppBarber como imagem no WhatsApp", async () => {
    const n = await setupWhatsApp(f.organizationId, f.unit.id);
    await prisma.professional.update({ where: { id: f.pro.id }, data: { photoUrl: "https://cdn.appbarber.com.br/fotos/b1.jpg" } });
    const conv = await openConv(n.id);
    mockFetch(null);
    const r = await executeTool("enviar_foto_profissional", { unidade_id: f.unit.id, profissional: "barbeiro 1" }, { organizationId: f.organizationId, conversationId: conv.id, phone: conv.phone, clientId: null, now: NOW });
    expect(r.ok).toBe(true);
    const sent = calls.filter((c) => c.url.endsWith("/messages"));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ type: "image", image: { link: "https://cdn.appbarber.com.br/fotos/b1.jpg", caption: "💈 [TESTE] Barbeiro 1" } });
    const out = await prisma.message.findFirstOrThrow({ where: { conversationId: conv.id, direction: "OUT" } });
    expect(out.body).toBe("[Foto] 💈 [TESTE] Barbeiro 1");
  });

  it("sem foto no AppBarber: não envia nada e avisa", async () => {
    const n = await setupWhatsApp(f.organizationId, f.unit.id);
    const conv = await openConv(n.id);
    mockFetch(null);
    const r = await executeTool("enviar_foto_profissional", { unidade_id: f.unit.id, profissional: "Barbeiro 2" }, { organizationId: f.organizationId, conversationId: conv.id, phone: conv.phone, clientId: null, now: NOW });
    expect(r.ok).toBe(false);
    expect(r.data).toMatchObject({ sem_foto_no_appbarber: ["[TESTE] Barbeiro 2"] });
    expect(calls.filter((c) => c.url.endsWith("/messages"))).toHaveLength(0);
  });

  it("agentes que já listam profissionais ganham a ferramenta da foto", () => {
    expect(toolsFor(["listar_profissionais"]).map((t) => t.name)).toContain("enviar_foto_profissional");
  });
});
