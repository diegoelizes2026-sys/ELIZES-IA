"use server";
import { z } from "zod";
import { assertUser, assertUnit } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { run, str, optStr, cents, type ActionState } from "@/lib/action";
import { listAvailableSlots, listAppBarberSlots, createAppointment, cancelAppointment, completeAppointment, setAppointmentStatus, rescheduleAppointment, type AvailableSlots } from "@/lib/booking";
import { normalizePhone } from "@/lib/phone";
import { audit } from "@/lib/audit";

export async function getSlotsAction(input: { unitId: string; serviceId: string; date: string; professionalId?: string | null }): Promise<{ ok: true; data: AvailableSlots[] } | { ok: false; message: string }> {
  try {
    const user = await assertUser("agenda.manage");
    assertUnit(user, input.unitId);
    const unit = await prisma.unit.findUniqueOrThrow({ where: { id: input.unitId }, select: { agendaSource: true } });
    const params = { unitId: input.unitId, serviceId: input.serviceId, dateStr: input.date, professionalId: input.professionalId || null };
    const data = unit.agendaSource === "APPBARBER"
      ? await listAppBarberSlots(params)
      : await listAvailableSlots(params);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function searchClientsAction(q: string) {
  const user = await assertUser("agenda.manage");
  const digits = q.replace(/\D/g, "");
  if (q.trim().length < 2) return [];
  return prisma.client.findMany({
    where: {
      ...(user.unitIds ? { unitId: { in: user.unitIds } } : {}),
      OR: [{ name: { contains: q.trim(), mode: "insensitive" } }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])],
    },
    select: { id: true, name: true, phone: true }, take: 8, orderBy: { name: "asc" },
  });
}

const bookSchema = z.object({
  unitId: z.string().uuid(), serviceId: z.string().uuid({ message: "Escolha o serviço." }), professionalId: z.string().uuid({ message: "Escolha um horário." }),
  startsAt: z.string().min(10, "Escolha um horário."), clientId: z.string().optional(), newName: z.string().optional(), newPhone: z.string().optional(), notes: z.string().optional(),
});

export async function createAppointmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await assertUser("agenda.manage");
    const d = bookSchema.parse(Object.fromEntries(fd));
    assertUnit(user, d.unitId);
    let clientId = d.clientId;
    if (!clientId) {
      const phone = normalizePhone(d.newPhone ?? "");
      if (!d.newName?.trim() || !phone) throw new Error("Selecione um cliente ou informe nome e telefone válidos.");
      const existing = await prisma.client.findUnique({ where: { organizationId_phone: { organizationId: user.organizationId, phone } } });
      clientId = existing?.id ?? (await prisma.client.create({ data: { organizationId: user.organizationId, name: d.newName.trim(), phone, unitId: d.unitId, consentSource: "painel" } })).id;
      if (!existing) await audit({ type: "USUARIO", userId: user.id }, "cliente.cadastrar", "Client", clientId, { nome: d.newName }, d.unitId);
    }
    const a = await createAppointment({
      unitId: d.unitId, clientId, professionalId: d.professionalId, serviceId: d.serviceId, startsAt: new Date(d.startsAt),
      source: "PAINEL", actor: { type: "USUARIO", userId: user.id }, notes: d.notes || null,
    });
    return `Agendamento registrado: ${a.client.name} com ${a.professional.name}.`;
  }, "/agenda");
}

async function guardAppt(id: string) {
  const user = await assertUser("agenda.manage");
  const a = await prisma.appointment.findUniqueOrThrow({ where: { id } });
  assertUnit(user, a.unitId);
  return { user, a };
}

export async function confirmAction(_: ActionState, fd: FormData) {
  return run(async () => { const { user } = await guardAppt(str(fd, "id")); await setAppointmentStatus(str(fd, "id"), "CONFIRMADO", { type: "USUARIO", userId: user.id }); return "Confirmado."; }, "/agenda");
}
export async function noShowAction(_: ActionState, fd: FormData) {
  return run(async () => { const { user } = await guardAppt(str(fd, "id")); await setAppointmentStatus(str(fd, "id"), "NAO_COMPARECEU", { type: "USUARIO", userId: user.id }); return "Marcado como não compareceu."; }, "/agenda");
}
export async function cancelAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user } = await guardAppt(str(fd, "id"));
    const reason = str(fd, "reason");
    if (!reason) throw new Error("Informe o motivo do cancelamento.");
    await cancelAppointment(str(fd, "id"), reason, { type: "USUARIO", userId: user.id });
    return "Cancelado.";
  }, "/agenda");
}
export async function completeAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user } = await guardAppt(str(fd, "id"));
    await completeAppointment(str(fd, "id"), cents(fd, "amount"), optStr(fd, "payment"), { type: "USUARIO", userId: user.id });
    return "Atendimento concluído e faturamento registrado.";
  }, "/agenda");
}
export async function rescheduleAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user } = await guardAppt(str(fd, "id"));
    const startsAt = str(fd, "startsAt");
    if (!startsAt) throw new Error("Escolha o novo horário.");
    await rescheduleAppointment(str(fd, "id"), new Date(startsAt), { type: "USUARIO", userId: user.id }, optStr(fd, "professionalId") ?? undefined);
    return "Remarcado.";
  }, "/agenda");
}
