import { prisma } from "./db";
import type { CurrentUser } from "./auth";
import { assertUnit } from "./auth";

export async function visibleUnits(user: CurrentUser) {
  return prisma.unit.findMany({ where: user.unitIds ? { id: { in: user.unitIds } } : {}, orderBy: [{ isPilot: "desc" }, { name: "asc" }] });
}

/** Unidades efetivas a partir do filtro (?unidade=) respeitando o escopo do usuário. */
export function effectiveUnitIds(user: CurrentUser, requested?: string | null): string[] | null {
  if (requested) { assertUnit(user, requested); return [requested]; }
  return user.unitIds;
}

export const shortUnit = (name: string) => name.replace("Barbearia Seu Elizes – ", "");
