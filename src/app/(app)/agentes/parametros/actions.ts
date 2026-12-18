"use server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertUser, assertUnit } from "@/lib/auth";
import { run, str, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { ForbiddenError } from "@/lib/permissions";
import { AI_PARAM_FIELDS, cleanAiParams } from "@/lib/ai/unit-params";

/** Salva os "Parâmetros da IA" de uma unidade (Unit.settings.aiParams), preservando as demais configurações. */
export async function saveUnitAiParamsAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("agents.manage");
    const unitId = str(fd, "unitId");
    const unit = await prisma.unit.findUniqueOrThrow({ where: { id: unitId } });
    if (unit.organizationId !== user.organizationId) throw new ForbiddenError();
    assertUnit(user, unit.id);
    const aiParams = cleanAiParams(Object.fromEntries(AI_PARAM_FIELDS.map((f) => [f.key, fd.get(f.key)])));
    await prisma.unit.update({
      where: { id: unit.id },
      data: { settings: { ...((unit.settings ?? {}) as object), aiParams } as Prisma.InputJsonValue },
    });
    await audit({ type: "USUARIO", userId: user.id }, "agente.parametros_unidade", "Unit", unit.id, { campos: Object.keys(aiParams) }, unit.id);
    return "Parâmetros da IA salvos.";
  }, "/agentes");
}
