import { prisma } from "./db";
import type { Prisma } from "@prisma/client";

export type Actor =
  | { type: "USUARIO"; userId: string }
  | { type: "IA" }
  | { type: "SISTEMA" }
  | { type: "WEBHOOK" }
  | { type: "API"; apiKeyId: string };

export async function audit(
  actor: Actor,
  action: string,
  entity: string,
  entityId?: string | null,
  details?: Prisma.InputJsonValue,
  unitId?: string | null,
  tx: Prisma.TransactionClient = prisma,
) {
  let organizationId: string | null = null;
  if (unitId) organizationId = (await tx.unit.findUnique({ where: { id: unitId }, select: { organizationId: true } }))?.organizationId ?? null;
  if (!organizationId && actor.type === "USUARIO") organizationId = (await tx.user.findUnique({ where: { id: actor.userId }, select: { organizationId: true } }))?.organizationId ?? null;
  await tx.auditLog.create({
    data: {
      organizationId,
      actorType: actor.type,
      userId: actor.type === "USUARIO" ? actor.userId : null,
      action,
      entity,
      entityId: entityId ?? null,
      details: details ?? undefined,
      unitId: unitId ?? null,
    },
  });
}
