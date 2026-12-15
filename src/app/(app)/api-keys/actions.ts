"use server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertUser } from "@/lib/auth";
import { run, str, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { createApiKey, API_SCOPES, type ApiScope } from "@/lib/apikeys";
import { ForbiddenError } from "@/lib/permissions";

export async function createKeyAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const name = z.string().trim().min(3, "Dê um nome à chave (ex.: site, n8n).").max(60).parse(fd.get("name"));
    const scopes = fd.getAll("scopes").map(String).filter((s): s is ApiScope => s in API_SCOPES);
    if (!scopes.length) throw new Error("Selecione ao menos um escopo.");
    const { key, secret } = await createApiKey(user.organizationId, name, scopes, user.id);
    await audit({ type: "USUARIO", userId: user.id }, "api.chave_criar", "ApiKey", key.id, { nome: name, escopos: scopes });
    return `Chave criada. Copie agora, ela não será exibida novamente: ${secret}`;
  }, "/api-keys");
}

export async function revokeKeyAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const k = await prisma.apiKey.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (k.organizationId !== user.organizationId) throw new ForbiddenError();
    await prisma.apiKey.update({ where: { id: k.id }, data: { revokedAt: new Date() } });
    await audit({ type: "USUARIO", userId: user.id }, "api.chave_revogar", "ApiKey", k.id, { nome: k.name });
    return "Chave revogada.";
  }, "/api-keys");
}
