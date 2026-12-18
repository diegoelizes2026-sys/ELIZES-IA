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
    await setIntegrationStatus(user.organizationId, "OPENAI", "NAO_CONFIGURADA");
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

/**
 * Diagnóstico real do webhook: chama a própria URL pública como a Meta chama (GET hub.challenge)
 * usando o token salvo, e confere se o desafio volta. Não mexe em nada na Meta.
 */
export async function testWebhookAction(_: ActionState, _fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const { secrets } = await getIntegration<Record<string, unknown>, { verifyToken?: string; appSecret?: string }>(user.organizationId, "WHATSAPP");
    const appUrl = process.env.APP_URL;
    const problems: string[] = [];
    if (!appUrl || !appUrl.startsWith("https://")) problems.push("APP_URL do servidor não é um endereço HTTPS público.");
    if (!secrets.verifyToken) problems.push("Token de verificação do webhook não está salvo aqui (preencha ou marque \"Gerar um token\" e clique em Salvar WhatsApp).");
    if (!secrets.appSecret) problems.push("App Secret não está salvo: as mensagens da Meta serão recusadas por assinatura inválida.");
    if (problems.length) throw new Error(problems.join(" "));
    const url = `${appUrl}/api/webhooks/whatsapp`;
    const challenge = String(Math.floor(Math.random() * 1e9));
    const res = await fetch(`${url}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(secrets.verifyToken!)}&hub.challenge=${challenge}`, { cache: "no-store", signal: AbortSignal.timeout(10000) });
    const body = (await res.text()).trim();
    if (res.status !== 200 || body !== challenge) {
      await logIntegration(user.organizationId, "WHATSAPP", "error", "Teste do webhook falhou", { status: res.status });
      throw new Error(`O webhook respondeu ${res.status} em vez de devolver o desafio. Confira se ${url} é o endereço deste painel.`);
    }
    await logIntegration(user.organizationId, "WHATSAPP", "info", "Teste do webhook OK");
    return `Webhook OK: ${url} devolveu o desafio com o token salvo. No painel da Meta use exatamente esta URL e o mesmo token de verificação.`;
  }, "/integracoes");
}
