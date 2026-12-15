// Chaves da API REST (/api/v1). Apenas o hash SHA-256 é armazenado; a chave aparece uma única vez na criação.
import type { NextRequest } from "next/server";
import { prisma } from "./db";
import { randomToken, sha256 } from "./crypto";

export const API_SCOPES = {
  "agenda:read": "Consultar unidades, serviços, profissionais e horários livres",
  "agenda:write": "Criar e cancelar agendamentos",
  "clients:read": "Consultar clientes",
  "clients:write": "Cadastrar clientes",
} as const;
export type ApiScope = keyof typeof API_SCOPES;

export async function createApiKey(organizationId: string, name: string, scopes: ApiScope[], createdById: string) {
  const secret = `se_${randomToken()}`;
  const key = await prisma.apiKey.create({ data: { organizationId, name, scopes, createdById, prefix: secret.slice(0, 10), hash: sha256(secret) } });
  return { key, secret };
}

export class ApiAuthError extends Error {
  constructor(msg: string, public status = 401) { super(msg); }
}

/** Autentica "Authorization: Bearer se_..." e verifica o escopo. */
export async function authenticateApiKey(req: NextRequest, scope: ApiScope) {
  const h = req.headers.get("authorization") ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token.startsWith("se_")) throw new ApiAuthError("Chave de API ausente ou inválida.");
  const key = await prisma.apiKey.findUnique({ where: { hash: sha256(token) } });
  if (!key || key.revokedAt) throw new ApiAuthError("Chave de API inválida ou revogada.");
  if (!key.scopes.includes(scope)) throw new ApiAuthError(`Escopo "${scope}" não autorizado para esta chave.`, 403);
  await prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
  return key;
}
