"use server";
import { assertUser } from "@/lib/auth";
import { run, str, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { getIntegration, saveIntegration, setIntegrationStatus, logIntegration, type ClaudeSecrets, DEFAULT_GRAPH_VERSION } from "@/lib/integrations";
import { appBarber } from "@/lib/appbarber";
import { MODELS } from "@/lib/agents";
import Anthropic from "@anthropic-ai/sdk";
import { randomToken } from "@/lib/crypto";

export async function saveWhatsAppAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const graphVersion = str(fd, "graphVersion") || DEFAULT_GRAPH_VERSION;
    if (!/^v\d+\.\d+$/.test(graphVersion)) throw new Error("Versão da Graph API inválida (ex.: v27.0).");
    const appId = str(fd, "appId"), configId = str(fd, "configId");
    if (appId && !/^\d{5,30}$/.test(appId)) throw new Error("App ID inválido (somente números, copiado do painel do app na Meta).");
    if (configId && !/^\d{5,30}$/.test(configId)) throw new Error("ID de configuração inválido (somente números: Facebook Login for Business → Configurações).");
    const verifyToken = fd.get("genVerify") === "on" ? randomToken().slice(0, 32) : str(fd, "verifyToken");
    await saveIntegration(user.organizationId, "WHATSAPP", { graphVersion, appId: appId || undefined, configId: configId || undefined }, {
      accessToken: str(fd, "accessToken"), appSecret: str(fd, "appSecret"), verifyToken,
    });
    const { secrets } = await getIntegration<Record<string, unknown>, Record<string, string>>(user.organizationId, "WHATSAPP");
    await setIntegrationStatus(user.organizationId, "WHATSAPP", secrets.appSecret && secrets.verifyToken && (secrets.accessToken || (appId && configId)) ? "OK" : "NAO_CONFIGURADA");
    await audit({ type: "USUARIO", userId: user.id }, "integracao.whatsapp.salvar", "Integration", "WHATSAPP");
    return fd.get("genVerify") === "on" ? `Salvo. Novo token de verificação: ${verifyToken} (copie agora para o painel da Meta; ele não será exibido novamente).` : "Configuração do WhatsApp salva.";
  }, "/integracoes");
}

export async function saveClaudeAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const model = str(fd, "model");
    if (!MODELS.some((m) => m.value === model)) throw new Error("Modelo inválido.");
    await saveIntegration(user.organizationId, "CLAUDE", { model, enabled: fd.get("enabled") === "on" }, { apiKey: str(fd, "apiKey") });
    await audit({ type: "USUARIO", userId: user.id }, "integracao.ia.salvar", "Integration", "CLAUDE", { habilitada: fd.get("enabled") === "on" });
    return "Configuração da IA salva.";
  }, "/integracoes");
}

export async function testClaudeAction(_: ActionState) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const { secrets } = await getIntegration<Record<string, unknown>, ClaudeSecrets>(user.organizationId, "CLAUDE");
    const apiKey = secrets.apiKey || process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("Nenhuma chave configurada.");
    try {
      const client = new Anthropic({ apiKey });
      const m = await client.models.list({ limit: 1 });
      await setIntegrationStatus(user.organizationId, "CLAUDE", "OK");
      await logIntegration(user.organizationId, "CLAUDE", "info", "Teste de conexão OK");
      return `Conexão OK com a API da Anthropic (${m.data.length ? "modelos disponíveis" : "sem modelos listados"}).`;
    } catch (e) {
      await setIntegrationStatus(user.organizationId, "CLAUDE", "ERRO", (e as Error).message);
      await logIntegration(user.organizationId, "CLAUDE", "error", "Teste de conexão falhou", { error: (e as Error).message });
      throw new Error(`Falha: ${(e as Error).message}`);
    }
  }, "/integracoes");
}

export async function saveAppBarberAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const baseUrl = str(fd, "baseUrl");
    if (baseUrl && !/^https:\/\//.test(baseUrl)) throw new Error("A URL deve usar HTTPS.");
    const syncIntervalMin = Math.max(15, Number(str(fd, "syncIntervalMin")) || 60);
    await saveIntegration(user.organizationId, "APPBARBER", {
      baseUrl: baseUrl || undefined, healthPath: str(fd, "healthPath") || undefined, authHeader: str(fd, "authHeader") || undefined,
      authPrefix: str(fd, "authPrefix") || undefined, syncIntervalMin,
    }, { apiKey: str(fd, "apiKey"), username: str(fd, "username"), password: str(fd, "password") });
    await audit({ type: "USUARIO", userId: user.id }, "integracao.appbarber.salvar", "Integration", "APPBARBER");
    return "Configuração do AppBarber salva.";
  }, "/integracoes");
}

export async function testAppBarberAction(_: ActionState) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const r = await appBarber.testConnection(user.organizationId);
    if (!r.ok) throw new Error(r.message);
    return r.message;
  }, "/integracoes");
}

export async function syncAppBarberAction(_: ActionState) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const r = await appBarber.sync(user.organizationId);
    return r.message;
  }, "/integracoes");
}
