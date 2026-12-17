"use server";
import { assertUser } from "@/lib/auth";
import { run, str, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { getIntegration, saveIntegration, setIntegrationStatus, logIntegration, type OpenAIConfig, type OpenAISecrets, DEFAULT_GRAPH_VERSION } from "@/lib/integrations";
import { appBarber } from "@/lib/appbarber";
import { MODELS } from "@/lib/agents";
import OpenAI from "openai";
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

export async function saveOpenAIAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const model = str(fd, "model");
    if (!MODELS.some((m) => m.value === model)) throw new Error("Modelo OpenAI inválido.");
    const enabled = fd.get("enabled") === "on";
    await saveIntegration(user.organizationId, "OPENAI", { model, enabled }, { apiKey: str(fd, "apiKey") });
    await audit({ type: "USUARIO", userId: user.id }, "integracao.openai.salvar", "Integration", "OPENAI", { habilitada: enabled });
    await setIntegrationStatus(user.organizationId, "OPENAI", enabled ? "NAO_CONFIGURADA" : "NAO_CONFIGURADA");
    return "Configuração da OpenAI salva. Teste a conexão antes de ativar os agentes.";
  }, "/integracoes");
}

export async function testOpenAIAction(_: ActionState) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const { config, secrets } = await getIntegration<OpenAIConfig, OpenAISecrets>(user.organizationId, "OPENAI");
    const apiKey = secrets.apiKey || process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("Cadastre a chave da API da OpenAI antes de testar.");
    try {
      const client = new OpenAI({ apiKey });
      const response = await client.responses.create({
        model: config.model || MODELS[0].value,
        input: "Responda somente com a palavra OK.",
        max_output_tokens: 16,
        reasoning: { effort: "low" },
        store: false,
      });
      const answer = response.output_text.trim();
      if (!answer) throw new Error("A API respondeu sem texto. Confira se o modelo está liberado para sua chave.");
      await setIntegrationStatus(user.organizationId, "OPENAI", "OK");
      await logIntegration(user.organizationId, "OPENAI", "info", "Teste de conexão OpenAI concluído", { model: config.model || MODELS[0].value });
      return `Conexão OpenAI OK. Modelo: ${config.model || MODELS[0].value}. Resposta de teste: ${answer}`;
    } catch (e) {
      const message = (e as Error).message;
      await setIntegrationStatus(user.organizationId, "OPENAI", "ERRO", message);
      await logIntegration(user.organizationId, "OPENAI", "error", "Teste de conexão OpenAI falhou", { error: message });
      throw new Error(`Falha na OpenAI: ${message}`);
    }
  }, "/integracoes");
}

export async function saveAppBarberAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const baseUrl = str(fd, "baseUrl");
    if (baseUrl && !/^https:\/\//.test(baseUrl)) throw new Error("A URL deve usar HTTPS.");
    const syncIntervalMin = [0, 360, 720, 1440].includes(Number(str(fd, "syncIntervalMin"))) ? Number(str(fd, "syncIntervalMin")) : 0;
    await saveIntegration(user.organizationId, "APPBARBER", { baseUrl: baseUrl || undefined, syncIntervalMin }, { apiKey: str(fd, "apiKey") });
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
