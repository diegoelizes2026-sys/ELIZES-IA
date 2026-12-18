"use server";
import { assertUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { run, str, optStr, int, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import type { AgendaSource } from "@prisma/client";

export async function saveUnitAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("units.manage");
    const id = str(fd, "id");
    const before = await prisma.unit.findUniqueOrThrow({ where: { id }, include: { _count: { select: { services: { where: { active: true } } } } } });
    const enabled = fd.get("enabled") === "on";
    if (enabled && !before._count.services) throw new Error("Cadastre os serviços da unidade antes de habilitá-la para IA e automações.");
    const minLeadMin = int(fd, "minLeadMin"), maxDaysAhead = int(fd, "maxDaysAhead"), slotStepMin = int(fd, "slotStepMin");
    if (![5, 10, 15, 20, 30, 60].includes(slotStepMin)) throw new Error("Intervalo entre horários inválido.");
    const codeStr = str(fd, "appbarberCode");
    if (codeStr && !/^\d{1,9}$/.test(codeStr)) throw new Error("Código do AppBarber inválido (somente números).");
    const appbarberCode = codeStr ? Number(codeStr) : null;
    if (str(fd, "agendaSource") === "APPBARBER" && !appbarberCode) throw new Error("Informe o código do estabelecimento no AppBarber para usar a agenda do AppBarber.");
    const makePilot = fd.get("isPilot") === "on";
    if (makePilot && !before.isPilot) await prisma.unit.updateMany({ where: { organizationId: before.organizationId, NOT: { id } }, data: { isPilot: false } });
    await prisma.unit.update({
      where: { id },
      data: {
        name: str(fd, "name"), address: optStr(fd, "address"), phone: optStr(fd, "phone"), googleReviewUrl: optStr(fd, "googleReviewUrl"),
        enabled, isPilot: makePilot, agendaSource: str(fd, "agendaSource") as AgendaSource, slotStepMin, appbarberCode,
        settings: { ...(before.settings as object), minLeadMin: Math.max(0, minLeadMin || 0), maxDaysAhead: Math.max(1, maxDaysAhead || 60) },
      },
    });
    await audit({ type: "USUARIO", userId: user.id }, "unidade.configurar", "Unit", id, { habilitada: enabled, piloto: makePilot, agenda: str(fd, "agendaSource") }, id);
    return "Unidade salva.";
  }, "/unidades");
}
