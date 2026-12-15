"use server";
import { assertUser, assertUnit } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { hhmmToMin, zonedToUtc, addDaysStr, isValidDateStr } from "@/lib/time";
import type { TimeOffType } from "@prisma/client";

async function guardPro(id: string, perm: "professionals.manage" | "professionals.transfer" = "professionals.manage") {
  const user = await assertUser(perm);
  const pro = await prisma.professional.findUniqueOrThrow({ where: { id }, include: { unit: true } });
  assertUnit(user, pro.unitId);
  return { user, pro };
}

export async function createProfessionalAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("professionals.manage");
    const unitId = str(fd, "unitId"), name = str(fd, "name");
    assertUnit(user, unitId);
    if (name.length < 2) throw new Error("Informe o nome.");
    const p = await prisma.professional.create({ data: { unitId, name, phone: optStr(fd, "phone") } });
    await audit({ type: "USUARIO", userId: user.id }, "profissional.criar", "Professional", p.id, { nome: name }, unitId);
    return "Profissional cadastrado.";
  }, "/profissionais");
}

export async function updateProfessionalAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, pro } = await guardPro(str(fd, "id"));
    const name = str(fd, "name");
    if (name.length < 2) throw new Error("Informe o nome.");
    await prisma.professional.update({ where: { id: pro.id }, data: { name, phone: optStr(fd, "phone"), active: fd.get("active") === "on", appbarberId: optStr(fd, "appbarberId") } });
    const serviceIds = fd.getAll("services").map(String);
    await prisma.$transaction([
      prisma.professionalService.deleteMany({ where: { professionalId: pro.id } }),
      prisma.professionalService.createMany({ data: serviceIds.map((serviceId) => ({ professionalId: pro.id, serviceId })) }),
    ]);
    await audit({ type: "USUARIO", userId: user.id }, "profissional.editar", "Professional", pro.id, { nome: name, ativo: fd.get("active") === "on", servicos: serviceIds.length }, pro.unitId);
    return "Dados atualizados.";
  }, "/profissionais");
}

export async function saveScheduleAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, pro } = await guardPro(str(fd, "id"));
    const rows = [];
    for (let wd = 0; wd < 7; wd++) {
      if (fd.get(`on_${wd}`) !== "on") continue;
      const startMin = hhmmToMin(str(fd, `start_${wd}`)), endMin = hhmmToMin(str(fd, `end_${wd}`));
      const bs = str(fd, `bstart_${wd}`), be = str(fd, `bend_${wd}`);
      const breakStartMin = bs ? hhmmToMin(bs) : null, breakEndMin = be ? hhmmToMin(be) : null;
      if (endMin <= startMin) throw new Error("Fim do expediente deve ser depois do início.");
      if ((breakStartMin == null) !== (breakEndMin == null)) throw new Error("Informe início e fim do almoço/intervalo.");
      if (breakStartMin != null && (breakStartMin < startMin || breakEndMin! > endMin || breakEndMin! <= breakStartMin)) throw new Error("Almoço/intervalo deve estar dentro do expediente.");
      rows.push({ professionalId: pro.id, weekday: wd, startMin, endMin, breakStartMin, breakEndMin });
    }
    await prisma.$transaction([prisma.workSchedule.deleteMany({ where: { professionalId: pro.id } }), prisma.workSchedule.createMany({ data: rows })]);
    await audit({ type: "USUARIO", userId: user.id }, "profissional.jornada", "Professional", pro.id, { dias: rows.length }, pro.unitId);
    return "Jornada salva. Dias sem marcação são folga semanal.";
  }, "/profissionais");
}

export async function addTimeOffAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, pro } = await guardPro(str(fd, "id"));
    const from = str(fd, "from"), to = str(fd, "to") || from;
    if (!isValidDateStr(from) || !isValidDateStr(to) || to < from) throw new Error("Período inválido.");
    const st = str(fd, "startTime"), et = str(fd, "endTime");
    const startsAt = zonedToUtc(from, st ? hhmmToMin(st) : 0, pro.unit.timezone);
    const endsAt = et ? zonedToUtc(to, hhmmToMin(et), pro.unit.timezone) : zonedToUtc(addDaysStr(to, 1), 0, pro.unit.timezone);
    if (endsAt <= startsAt) throw new Error("Período inválido.");
    const conflicts = await prisma.appointment.count({ where: { professionalId: pro.id, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } } });
    await prisma.timeOff.create({ data: { professionalId: pro.id, startsAt, endsAt, type: (str(fd, "type") || "FOLGA") as TimeOffType, reason: optStr(fd, "reason") } });
    await audit({ type: "USUARIO", userId: user.id }, "profissional.folga", "Professional", pro.id, { de: from, ate: to }, pro.unitId);
    return conflicts ? `Folga registrada. Atenção: há ${conflicts} agendamento(s) ativo(s) nesse período — remarque-os na agenda.` : "Folga registrada.";
  }, "/profissionais");
}

export async function removeTimeOffAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const off = await prisma.timeOff.findUniqueOrThrow({ where: { id: str(fd, "offId") } });
    const { user, pro } = await guardPro(off.professionalId);
    await prisma.timeOff.delete({ where: { id: off.id } });
    await audit({ type: "USUARIO", userId: user.id }, "profissional.folga_removida", "Professional", pro.id, undefined, pro.unitId);
    return "Removida.";
  }, "/profissionais");
}

export async function transferProfessionalAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, pro } = await guardPro(str(fd, "id"), "professionals.transfer");
    const toUnitId = str(fd, "toUnitId");
    if (toUnitId === pro.unitId) throw new Error("Escolha outra unidade.");
    const future = await prisma.appointment.count({ where: { professionalId: pro.id, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gt: new Date() } } });
    if (future) throw new Error(`Há ${future} agendamento(s) futuro(s) deste profissional. Remarque-os antes da transferência.`);
    await prisma.$transaction([
      prisma.professional.update({ where: { id: pro.id }, data: { unitId: toUnitId } }),
      prisma.professionalService.deleteMany({ where: { professionalId: pro.id } }), // serviços são por unidade
      prisma.professionalTransfer.create({ data: { professionalId: pro.id, fromUnitId: pro.unitId, toUnitId, authorizedById: user.id, reason: optStr(fd, "reason") } }),
    ]);
    await audit({ type: "USUARIO", userId: user.id }, "profissional.transferir", "Professional", pro.id, { de: pro.unitId, para: toUnitId }, toUnitId);
    return "Profissional transferido. Vincule os serviços na nova unidade.";
  }, "/profissionais");
}
