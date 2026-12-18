import { prisma } from "./db";
import { decryptJson, encryptJson } from "./crypto";
import type { Provider, Prisma } from "@prisma/client";

/** Configuração do app Meta da organização (os números ficam em WhatsAppNumber). */
/** configId = ID da configuração do Facebook Login for Business (Cadastro incorporado do WhatsApp). */
export type WhatsAppConfig = { graphVersion?: string; appId?: string; configId?: string };
export const DEFAULT_GRAPH_VERSION = "v27.0";
export type WhatsAppSecrets = { accessToken?: string; appSecret?: string; verifyToken?: string };

/** API de parceiros do AppBarber: base https://api.appbarber.com, chave no cabeçalho X-API-Key. */
export type AppBarberConfig = {
  baseUrl?: string;
  /** 0 = somente manual. Cada requisição é cobrada pelo AppBarber. */
  syncIntervalMin?: number;
};
export type AppBarberSecrets = { apiKey?: string };
export type AppBarberOperation =
  | "listClients" | "listProfessionals" | "listServices" | "listAppointments"
  | "availableSlots" | "createAppointment" | "cancelAppointment" | "clientHistory";

export type ClaudeConfig = { model?: string; effort?: "low" | "medium" | "high"; enabled?: boolean };
export type ClaudeSecrets = { apiKey?: string };

export type OpenAIConfig = { model?: string; enabled?: boolean };
export type OpenAISecrets = { apiKey?: string };

/**
 * Segredos vindos das variáveis de ambiente do servidor (Vercel). Só valem quando o campo
 * NÃO está salvo em Integrações: o que foi salvo pela tela sempre tem prioridade.
 */
const ENV_FALLBACK: Partial<Record<Provider, Record<string, string>>> = {
  WHATSAPP: { accessToken: "WHATSAPP_ACCESS_TOKEN", appSecret: "WHATSAPP_APP_SECRET", verifyToken: "WHATSAPP_VERIFY_TOKEN" },
  OPENAI: { apiKey: "OPENAI_API_KEY" },
};

export function envSecrets(provider: Provider): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, env] of Object.entries(ENV_FALLBACK[provider] ?? {})) {
    const v = process.env[env]?.trim();
    if (v) out[k] = v;
  }
  return out;
}

async function readIntegration<C, S>(organizationId: string, provider: Provider) {
  const row = await prisma.integration.findUnique({ where: { organizationId_provider: { organizationId, provider } } });
  return { row, config: (row?.config ?? {}) as C, secrets: (decryptJson<S>(row?.secretsEnc) ?? {}) as S };
}

/** Configuração e segredos da integração (segredos salvos + variáveis de ambiente para os campos vazios). */
export async function getIntegration<C = Record<string, unknown>, S = Record<string, string>>(organizationId: string, provider: Provider) {
  const r = await readIntegration<C, S>(organizationId, provider);
  const saved = r.secrets as Record<string, string | undefined>;
  const merged: Record<string, string | undefined> = { ...saved };
  for (const [k, v] of Object.entries(envSecrets(provider))) if (!saved[k]) merged[k] = v;
  return { ...r, secrets: merged as S };
}

/** Atualiza config e segredos. Segredos vazios são mantidos (não sobrescreve com ""). */
export async function saveIntegration(
  organizationId: string,
  provider: Provider,
  config: Record<string, unknown>,
  newSecrets: Record<string, string | undefined>,
) {
  const current = await readIntegration<Record<string, unknown>, Record<string, string>>(organizationId, provider); // sem as variáveis de ambiente: elas nunca são gravadas no banco
  const merged: Record<string, string> = { ...(current.secrets as Record<string, string>) };
  for (const [k, v] of Object.entries(newSecrets)) if (v && v.trim()) merged[k] = v.trim();
  return prisma.integration.upsert({
    where: { organizationId_provider: { organizationId, provider } },
    create: { organizationId, provider, config: config as Prisma.InputJsonValue, secretsEnc: encryptJson(merged) },
    update: { config: config as Prisma.InputJsonValue, secretsEnc: encryptJson(merged) },
  });
}

export async function setIntegrationStatus(organizationId: string, provider: Provider, status: "OK" | "ERRO" | "NAO_CONFIGURADA", error?: string | null, extra: { lastSyncAt?: Date } = {}) {
  await prisma.integration.upsert({
    where: { organizationId_provider: { organizationId, provider } },
    create: { organizationId, provider, status, lastError: error ?? null, lastCheckAt: new Date(), ...extra },
    update: { status, lastError: error ?? null, lastCheckAt: new Date(), ...extra },
  });
}

export async function logIntegration(
  organizationId: string | null, provider: Provider, level: "info" | "warn" | "error", message: string,
  details?: Prisma.InputJsonValue, whatsappNumberId?: string | null,
) {
  await prisma.integrationLog.create({ data: { organizationId, provider, level, message, details, whatsappNumberId: whatsappNumberId ?? null } });
}
