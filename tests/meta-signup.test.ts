// Testes do Cadastro incorporado (Embedded Signup) e da Coexistência.
// As respostas da Graph API são SIMULADAS aqui (somente em teste), no formato da documentação oficial da Meta;
// em produção nada é simulado.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { saveIntegration } from "@/lib/integrations";
import { completeEmbeddedSignup, registerPhoneNumber, requestCoexistenceSync, disconnectNumber, MetaError } from "@/lib/meta-signup";
import { processWebhookPayload } from "@/lib/conversations";
import { fixture, NOW, resetDb } from "./helpers";

type Call = { method: string; path: string; query: URLSearchParams; body: unknown; auth: string | null };
let calls: Call[] = [];
let routes: Record<string, unknown | ((c: Call) => { status: number; json: unknown })> = {};

function mockGraph() {
  vi.stubGlobal("fetch", vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    const call: Call = { method: init?.method ?? "GET", path, query: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : null, auth: (init?.headers as Record<string, string> | undefined)?.Authorization ?? null };
    calls.push(call);
    const r = routes[`${call.method} ${path}`];
    if (r === undefined) return new Response(JSON.stringify({ error: { message: `rota não simulada: ${call.method} ${path}`, code: 100 } }), { status: 400 });
    const out = typeof r === "function" ? (r as (c: Call) => { status: number; json: unknown })(call) : { status: 200, json: r };
    return new Response(JSON.stringify(out.json), { status: out.status });
  }));
}

const PNID = "106540352242922", WABA = "102290129340398";
const coexRoutes = (platform = "CLOUD_API", onApp = true) => ({
  "GET oauth/access_token": { access_token: "EAAG-token-do-cliente", token_type: "bearer" },
  [`GET ${PNID}`]: { display_phone_number: "+55 85 98888-7777", verified_name: "Seu Elizes Aquiraz", quality_rating: "GREEN", is_on_biz_app: onApp, platform_type: platform, id: PNID },
  [`GET ${WABA}`]: { name: "Seu Elizes", id: WABA },
  [`POST ${WABA}/subscribed_apps`]: { success: true },
  "GET debug_token": { data: { is_valid: true, expires_at: 0 } },
  [`POST ${PNID}/smb_app_data`]: (c: Call) => ({ status: 200, json: { messaging_product: "whatsapp", request_id: `req-${(c.body as { sync_type: string }).sync_type}` } }),
});

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  await resetDb();
  f = await fixture();
  calls = [];
  routes = {};
  mockGraph();
});
afterEach(() => vi.unstubAllGlobals());

const admin = async () => prisma.user.create({ data: { organizationId: f.organizationId, name: "[TESTE] Admin", email: `adm${Date.now()}@teste.local`, passwordHash: "x", role: "ADMIN" } });
const configure = () => saveIntegration(f.organizationId, "WHATSAPP", { appId: "123456789", configId: "987654321", graphVersion: "v27.0" }, { appSecret: "app-secret", verifyToken: "verify" });

describe("Cadastro incorporado — coexistência", () => {
  it("só marca CONECTADO após a Meta confirmar; guarda token criptografado e pede a sincronização uma vez", async () => {
    await configure();
    const u = await admin();
    routes = coexRoutes();
    const r = await completeEmbeddedSignup({ organizationId: f.organizationId, userId: u.id, unitId: f.unit.id, code: "codigo-de-uso-unico", session: { event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", phone_number_id: PNID, messaging_account_ids: [WABA], business_id: "555555", is_on_biz_app: true } });
    expect(r.coexistence).toBe(true);
    expect(r.number.status).toBe("CONECTADO");
    expect(r.number.isOnBizApp).toBe(true);
    expect(r.number.wabaId).toBe(WABA);
    expect(r.number.wabaName).toBe("Seu Elizes");
    expect(r.number.tokenEnc).toBeTruthy();
    expect(r.number.tokenEnc).not.toContain("EAAG");
    expect(r.number.contactsSyncStatus).toBe("SOLICITADA");
    expect(r.number.historySyncStatus).toBe("SOLICITADA");
    expect(r.number.historySyncRequestId).toBe("req-history");
    expect(calls.find((c) => c.path === "oauth/access_token")!.query.get("client_secret")).toBe("app-secret");
    expect(calls.some((c) => c.path.endsWith("/register"))).toBe(false); // proibido na coexistência
    expect(calls.filter((c) => c.path.endsWith("/smb_app_data")).map((c) => (c.body as { sync_type: string }).sync_type)).toEqual(["smb_app_state_sync", "history"]);
    const logs = await prisma.integrationLog.findMany({ where: { organizationId: f.organizationId } });
    expect(JSON.stringify(logs)).not.toContain("EAAG"); // token nunca vai para log

    // Segunda solicitação não chama a Meta de novo (uma vez cada).
    const before = calls.length;
    await requestCoexistenceSync(r.number.id, u.id);
    expect(calls.length).toBe(before);
  });

  it("após 24h da conexão a sincronização é recusada sem chamar a Meta", async () => {
    await configure();
    const u = await admin();
    routes = coexRoutes();
    const r = await completeEmbeddedSignup({ organizationId: f.organizationId, userId: u.id, unitId: null, code: "c".repeat(12), session: { event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", phone_number_id: PNID, waba_id: WABA } });
    await prisma.whatsAppNumber.update({ where: { id: r.number.id }, data: { connectedAt: new Date(Date.now() - 25 * 3600000), contactsSyncStatus: "ERRO" } });
    const before = calls.length;
    await expect(requestCoexistenceSync(r.number.id, u.id)).rejects.toThrow(/24h/);
    expect(calls.length).toBe(before);
  });

  it("sem App ID/App Secret/Configuração não chama a Meta e explica o que falta", async () => {
    const u = await admin();
    await expect(completeEmbeddedSignup({ organizationId: f.organizationId, userId: u.id, unitId: null, code: "c".repeat(12), session: { event: "FINISH", phone_number_id: PNID, waba_id: WABA } })).rejects.toBeInstanceOf(MetaError);
    expect(calls).toHaveLength(0);
  });

  it("falha na assinatura dos webhooks: nada é gravado como conectado", async () => {
    await configure();
    const u = await admin();
    routes = { ...coexRoutes(), [`POST ${WABA}/subscribed_apps`]: () => ({ status: 403, json: { error: { message: "Permissions error", code: 200, fbtrace_id: "AbC" } } }) };
    await expect(completeEmbeddedSignup({ organizationId: f.organizationId, userId: u.id, unitId: null, code: "c".repeat(12), session: { event: "FINISH", phone_number_id: PNID, waba_id: WABA } })).rejects.toThrow(/Permissions error/);
    expect(await prisma.whatsAppNumber.count({ where: { phoneNumberId: PNID } })).toBe(0);
  });
});

describe("Cadastro incorporado — número novo (somente API)", () => {
  it("fica PENDENTE_REGISTRO até o registro com PIN; depois a Meta confirma CLOUD_API", async () => {
    await configure();
    const u = await admin();
    routes = coexRoutes("NOT_APPLICABLE", false);
    const r = await completeEmbeddedSignup({ organizationId: f.organizationId, userId: u.id, unitId: f.unit.id, code: "c".repeat(12), session: { event: "FINISH", phone_number_id: PNID, waba_id: WABA } });
    expect(r.number.status).toBe("PENDENTE_REGISTRO");
    expect(r.needsRegistration).toBe(true);
    expect(calls.some((c) => c.path.endsWith("/smb_app_data"))).toBe(false);

    await expect(registerPhoneNumber(r.number.id, "12", u.id)).rejects.toThrow(/6 dígitos/);
    routes[`POST ${PNID}/register`] = { success: true };
    routes[`GET ${PNID}`] = { display_phone_number: "+55 85 98888-7777", verified_name: "Seu Elizes Aquiraz", platform_type: "CLOUD_API", is_on_biz_app: false };
    const after = await registerPhoneNumber(r.number.id, "123456", u.id);
    expect(after.status).toBe("CONECTADO");
    expect(calls.find((c) => c.path === `${PNID}/register`)!.body).toEqual({ messaging_product: "whatsapp", pin: "123456" });
  });

  it("desconectar cancela a assinatura na Meta e apaga o token", async () => {
    await configure();
    const u = await admin();
    routes = { ...coexRoutes(), [`DELETE ${WABA}/subscribed_apps`]: { success: true } };
    const r = await completeEmbeddedSignup({ organizationId: f.organizationId, userId: u.id, unitId: null, code: "c".repeat(12), session: { event: "FINISH", phone_number_id: PNID, waba_id: WABA } });
    const d = await disconnectNumber(r.number.id, u.id);
    expect(d.unsubscribed).toBe(true);
    const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: r.number.id } });
    expect(n.status).toBe("DESCONECTADO");
    expect(n.tokenEnc).toBeNull();
    expect(n.active).toBe(false);
  });
});

describe("Webhooks da coexistência", () => {
  async function coexNumber() {
    return prisma.whatsAppNumber.update({ where: { id: f.number.id }, data: { isOnBizApp: true, status: "CONECTADO", connectionMethod: "EMBEDDED_SIGNUP", historySyncStatus: "SOLICITADA", contactsSyncStatus: "SOLICITADA" } });
  }
  const wrap = (field: string, value: Record<string, unknown>) => ({ object: "whatsapp_business_account", entry: [{ id: f.number.wabaId, changes: [{ field, value: { messaging_product: "whatsapp", metadata: { phone_number_id: f.number.phoneNumberId }, ...value } }] }] });

  it("eco do celular: registra a mensagem como enviada pelo app e pausa a IA (sem duplicar)", async () => {
    await coexNumber();
    const echo = wrap("smb_message_echoes", { message_echoes: [{ from: "558532220000", to: "5585999990001", id: "wamid.ECHO1", timestamp: String(NOW.getTime() / 1000), type: "text", text: { body: "Oi João, tudo certo pra amanhã?" } }] });
    const s1 = await processWebhookPayload(echo, NOW);
    const s2 = await processWebhookPayload(echo, NOW);
    expect(s1.echoes).toBe(1);
    expect(s2.duplicates).toBe(1);
    const m = await prisma.message.findUniqueOrThrow({ where: { waMessageId: "wamid.ECHO1" }, include: { conversation: true } });
    expect(m.direction).toBe("OUT");
    expect(m.origin).toBe("APP_CELULAR");
    expect(m.conversation.humanControl).toBe(true);
    expect(m.conversation.clientId).toBe(f.client.id);
    expect(m.conversation.lastInboundAt).toBeNull(); // eco não abre janela de 24h
    expect(await prisma.job.count({ where: { type: "ai.reply" } })).toBe(0);
  });

  it("histórico: grava mensagens antigas sem acionar a IA e acompanha o progresso", async () => {
    await coexNumber();
    const ts = String(Math.floor(NOW.getTime() / 1000) - 30 * 86400);
    await processWebhookPayload(wrap("history", { history: [{ metadata: { phase: 0, chunk_order: 1, progress: 55 }, threads: [{ id: "5585999990002", context: { wa_id: "5585999990002" }, messages: [
      { from: "5585999990002", id: "wamid.H1", timestamp: ts, type: "text", text: { body: "Tem horário sábado?" }, history_context: { status: "READ" } },
      { from: "558532220000", id: "wamid.H2", timestamp: String(Number(ts) + 60), type: "text", text: { body: "Tem sim, 10h." }, history_context: { status: "DELIVERED" } },
      { from: "5585999990002", id: "wamid.H3", timestamp: String(Number(ts) + 120), type: "media_placeholder" },
    ] }] }] }), NOW);
    const msgs = await prisma.message.findMany({ where: { origin: "HISTORICO" }, orderBy: { createdAt: "asc" } });
    expect(msgs.map((m) => [m.direction, m.status])).toEqual([["IN", "recebida"], ["OUT", "entregue"], ["IN", "recebida"]]);
    expect(msgs[2].body).toMatch(/Mídia não sincronizada/);
    const conv = await prisma.conversation.findFirstOrThrow({ where: { phone: "5585999990002" } });
    expect(conv.lastInboundAt).toBeNull();
    expect(conv.unread).toBe(0);
    expect(await prisma.job.count({ where: { type: "ai.reply" } })).toBe(0);
    expect((await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: f.number.id } })).historyProgress).toBe(55);

    await processWebhookPayload(wrap("history", { history: [{ metadata: { phase: 2, chunk_order: 3, progress: 100 }, threads: [] }] }), NOW);
    expect((await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: f.number.id } })).historySyncStatus).toBe("CONCLUIDA");
  });

  it("histórico recusado no celular (2593109) fica registrado como RECUSADA", async () => {
    await coexNumber();
    await processWebhookPayload(wrap("history", { history: [{ errors: [{ code: 2593109, title: "History sync declined" }] }] }), NOW);
    expect((await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: f.number.id } })).historySyncStatus).toBe("RECUSADA");
  });

  it("contatos do app atualizam o nome exibido; mensagem sem telefone (só ID de usuário) não é processada", async () => {
    await coexNumber();
    await processWebhookPayload(wrap("messages", { contacts: [{ wa_id: "5585977776666", profile: { name: "Carlos" } }], messages: [{ from: "5585977776666", id: "wamid.IN1", type: "text", text: { body: "oi" } }] }), NOW);
    await processWebhookPayload(wrap("smb_app_state_sync", { state_sync: [{ type: "contact", action: "add", contact: { full_name: "Carlos Mendes", phone_number: "5585977776666" }, metadata: { timestamp: "1" } }] }), NOW);
    expect((await prisma.conversation.findFirstOrThrow({ where: { phone: "5585977776666" } })).contactName).toBe("Carlos Mendes");
    const s = await processWebhookPayload(wrap("messages", { messages: [{ from_user_id: "BR.123abc", id: "wamid.NOPHONE", type: "text", text: { body: "oi" } }] }), NOW);
    expect(s.skipped).toBe(1);
  });

  it("PARTNER_REMOVED (desconectado no app) marca DESCONECTADO e apaga o token", async () => {
    await prisma.whatsAppNumber.update({ where: { id: f.number.id }, data: { tokenEnc: "x.y.z", status: "CONECTADO" } });
    await processWebhookPayload({ entry: [{ id: "999", changes: [{ field: "account_update", value: { event: "PARTNER_REMOVED", waba_info: { waba_id: f.number.wabaId }, disconnection_info: { reason: "user_action", initiated_by: "BUSINESS_USER" } } }] }] }, NOW);
    const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id: f.number.id } });
    expect(n.status).toBe("DESCONECTADO");
    expect(n.tokenEnc).toBeNull();
    expect(n.disconnectReason).toMatch(/app WhatsApp Business/);
  });
});
