// Segredos do WhatsApp vindos das variáveis de ambiente (Vercel) quando não estão salvos em Integrações.
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getIntegration, saveIntegration } from "@/lib/integrations";
import { decryptJson } from "@/lib/crypto";
import { GET as verify, POST as webhook } from "@/app/api/webhooks/whatsapp/route";
import { fixture, resetDb } from "./helpers";

let f: Awaited<ReturnType<typeof fixture>>;
const ENV = { WHATSAPP_VERIFY_TOKEN: "env-verify", WHATSAPP_APP_SECRET: "env-secret", WHATSAPP_ACCESS_TOKEN: "env-token" };
beforeEach(async () => { await resetDb(); f = await fixture(); Object.assign(process.env, ENV); });
afterEach(() => { for (const k of Object.keys(ENV)) delete process.env[k]; });

const req = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new NextRequest(new URL(url, "http://localhost"), init);
const challenge = (token: string) => verify(req(`/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=42`));

describe("Variáveis de ambiente do WhatsApp", () => {
  it("usa as variáveis só nos campos vazios e nunca as grava no banco", async () => {
    expect((await getIntegration(f.organizationId, "WHATSAPP")).secrets).toMatchObject({ verifyToken: "env-verify", appSecret: "env-secret", accessToken: "env-token" });
    await saveIntegration(f.organizationId, "WHATSAPP", {}, { appSecret: "salvo" });
    expect((await getIntegration(f.organizationId, "WHATSAPP")).secrets).toMatchObject({ appSecret: "salvo", verifyToken: "env-verify" });
    const row = await prisma.integration.findUniqueOrThrow({ where: { organizationId_provider: { organizationId: f.organizationId, provider: "WHATSAPP" } } });
    expect(decryptJson(row.secretsEnc)).toEqual({ appSecret: "salvo" });
  });

  it("verifica o webhook com WHATSAPP_VERIFY_TOKEN quando há uma só empresa", async () => {
    const ok = await challenge("env-verify");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("42");
    expect((await challenge("errado")).status).toBe(403);
    await prisma.organization.create({ data: { name: "Outra", slug: "outra" } });
    expect((await challenge("env-verify")).status).toBe(403); // ambíguo: não escolhe empresa
  });

  it("o token salvo em Integrações tem prioridade sobre a variável", async () => {
    await saveIntegration(f.organizationId, "WHATSAPP", {}, { verifyToken: "salvo-verify" });
    expect((await challenge("salvo-verify")).status).toBe(200);
    expect((await challenge("env-verify")).status).toBe(403);
  });

  it("valida a assinatura com WHATSAPP_APP_SECRET", async () => {
    // Número "1000000009" já vem do fixture, sem App Secret salvo na empresa.
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1000000009" }, statuses: [{ id: "wamid.x", status: "sent" }] } }] }] });
    const bad = await webhook(req("/api/webhooks/whatsapp", { method: "POST", body: raw, headers: { "x-hub-signature-256": "sha256=00" } }));
    expect(bad.status).toBe(401);
    const sig = "sha256=" + crypto.createHmac("sha256", "env-secret").update(raw, "utf8").digest("hex");
    expect((await webhook(req("/api/webhooks/whatsapp", { method: "POST", body: raw, headers: { "x-hub-signature-256": sig } }))).status).toBe(200);
  });
});
