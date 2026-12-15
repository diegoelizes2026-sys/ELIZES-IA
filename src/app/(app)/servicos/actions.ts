"use server";
import { assertUser, assertUnit } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { run, str, int, cents, optStr, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";

export async function saveServiceAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("services.manage");
    const id = optStr(fd, "id");
    const name = str(fd, "name"), durationMin = int(fd, "durationMin"), priceCents = cents(fd, "price");
    if (name.length < 2) throw new Error("Informe o nome do serviço.");
    if (!(durationMin > 0 && durationMin <= 600)) throw new Error("Duração inválida (minutos).");
    if (id) {
      const s = await prisma.service.findUniqueOrThrow({ where: { id } });
      assertUnit(user, s.unitId);
      await prisma.service.update({ where: { id }, data: { name, durationMin, priceCents, active: fd.get("active") === "on", appbarberId: optStr(fd, "appbarberId") } });
      await audit({ type: "USUARIO", userId: user.id }, "servico.editar", "Service", id, { nome: name, duracao: durationMin, preco: priceCents, precoAnterior: s.priceCents }, s.unitId);
      return "Serviço atualizado.";
    }
    const unitIds = fd.getAll("unitIds").map(String);
    if (!unitIds.length) throw new Error("Selecione ao menos uma unidade.");
    for (const unitId of unitIds) {
      assertUnit(user, unitId);
      const s = await prisma.service.create({ data: { unitId, name, durationMin, priceCents } });
      await audit({ type: "USUARIO", userId: user.id }, "servico.criar", "Service", s.id, { nome: name, duracao: durationMin, preco: priceCents }, unitId);
    }
    return "Serviço cadastrado.";
  }, "/servicos");
}
