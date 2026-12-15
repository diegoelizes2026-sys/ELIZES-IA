// API REST (chaves/escopos) e webhook oficial do WhatsApp (assinatura).
import crypto from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { createApiKey } from "@/lib/apikeys";
import { saveIntegration } from "@/lib/integrations";
import { GET as units } from "@/app/api/v1/units/route";
import { POST as createAppt } from "@/app/api/v1/appointments/route";
import { GET as verify, POST as webhook } from "@/app/api/webhooks/whatsapp/route";
import { fixture, resetDb, at, WED } from "./helpers";

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => { await resetDb(); f = await fixture(); });

const req = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new NextRequest(new URL(url, "http://localhost"), init);

describe("API REST", () => {
  it("rejeita sem chave, com chave revogada e sem escopo", async () => {
    expect((await units(req("/api/v1/units"))).status).toBe(401);
    const { key, secret } = await createApiKey(f.organizationId, "t", ["clients:read"], (await prisma.user.create({ data: { organizationId: f.organizationId, name: "A", email: "a@t.local", passwordHash: "x", role: "ADMIN" } })).id);
    expect((await units(req("/api/v1/units", { headers: { authorization: `Bearer ${secret}` } }))).status).toBe(403);
    await prisma.apiKey.update({ where: { id: key.id }, data: { revokedAt: new Date(), scopes: ["agenda:read"] } });
    expect((await units(req("/api/v1/units", { headers: { authorization: `Bearer ${secret}` } }))).status).toBe(401);
  });

  it("só enxerga dados da própria empresa e agenda com as mesmas regras (sem conflito)", async () => {
    const u = await prisma.user.create({ data: { organizationId: f.organizationId, name: "A", email: "a@t.local", passwordHash: "x", role: "ADMIN" } });
    const { secret } = await createApiKey(f.organizationId, "t", ["agenda:read", "agenda:write"], u.id);
    const other = await prisma.organization.create({ data: { name: "Outra", slug: "outra" } });
    await prisma.unit.create({ data: { organizationId: other.id, name: "Outra unidade", slug: "x" } });
    const r = await units(req("/api/v1/units", { headers: { authorization: `Bearer ${secret}` } }));
    const body = await r.json();
    expect(body.data.map((x: { name: string }) => x.name).sort()).toEqual(["[TESTE] Unidade A", "[TESTE] Unidade B"]);
    const payload = JSON.stringify({ unitId: f.unit.id, clientId: f.client.id, professionalId: f.pro.id, serviceId: f.service.id, startsAt: at(WED, "10:00").toISOString() });
    const h = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
    const r1 = await createAppt(req("/api/v1/appointments", { method: "POST", headers: h, body: payload }));
    expect(r1.status).toBe(200);
    const r2 = await createAppt(req("/api/v1/appointments", { method: "POST", headers: h, body: payload }));
    expect(r2.status).toBe(409);
    const lunch = JSON.stringify({ unitId: f.unit.id, clientId: f.client.id, professionalId: f.pro.id, serviceId: f.service.id, startsAt: at(WED, "12:00").toISOString() });
    expect((await createAppt(req("/api/v1/appointments", { method: "POST", headers: h, body: lunch }))).status).toBe(409);
  });
});

describe("Webhook do WhatsApp", () => {
  const body = () => JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: f.number.phoneNumberId }, messages: [{ from: "5585911112222", id: "wamid.wh1", type: "text", text: { body: "oi" } }] } }] }] });

  it("verificação: só responde o challenge com o token correto", async () => {
    await saveIntegration(f.organizationId, "WHATSAPP", {}, { verifyToken: "tok-123", appSecret: "s" });
    expect((await verify(req("/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=42"))).status).toBe(403);
    const ok = await verify(req("/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=tok-123&hub.challenge=42"));
    expect(await ok.text()).toBe("42");
  });

  it("rejeita assinatura inválida e aceita a assinatura HMAC correta", async () => {
    await saveIntegration(f.organizationId, "WHATSAPP", {}, { appSecret: "segredo-app" });
    const b = body();
    const bad = await webhook(req("/api/webhooks/whatsapp", { method: "POST", body: b, headers: { "x-hub-signature-256": "sha256=deadbeef" } }));
    expect(bad.status).toBe(401);
    expect(await prisma.message.count()).toBe(0);
    const sig = "sha256=" + crypto.createHmac("sha256", "segredo-app").update(b).digest("hex");
    const good = await webhook(req("/api/webhooks/whatsapp", { method: "POST", body: b, headers: { "x-hub-signature-256": sig } }));
    expect(good.status).toBe(200);
    expect(await prisma.message.count({ where: { direction: "IN" } })).toBe(1);
  });
});
