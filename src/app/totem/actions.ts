"use server";
import { cookies } from "next/headers";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AppBarberApiError, AppBarberUnavailableError } from "@/lib/appbarber";
import { MercadoPagoError, type TotemMethod } from "@/lib/mercadopago";
import { BookingError, createAppointment, listAppBarberSlots } from "@/lib/booking";
import { todayStr, addDaysStr } from "@/lib/time";
import {
  TOTEM_COOKIE, TotemError, deviceFromToken, pairDevice, lookupClient, checkIn, requestCancellation,
  startPayment, refreshPayment, cancelPayment, parseKioskPhone, firstName, type TotemDeviceCtx,
} from "@/lib/totem";

export type KioskResult<T> = { ok: true; data: T } | { ok: false; message: string; unpaired?: boolean };

async function device(): Promise<TotemDeviceCtx> {
  const d = await deviceFromToken((await cookies()).get(TOTEM_COOKIE)?.value);
  if (!d) throw Object.assign(new TotemError("Este tablet não está ativado. Peça à gestão um código de ativação."), { unpaired: true });
  return d;
}

async function kiosk<T>(fn: (d: TotemDeviceCtx) => Promise<T>): Promise<KioskResult<T>> {
  try {
    return { ok: true, data: await fn(await device()) };
  } catch (e) {
    const err = e as Error & { unpaired?: boolean };
    if (err instanceof TotemError || err instanceof BookingError || err instanceof AppBarberUnavailableError) return { ok: false, message: err.message, unpaired: (e as { unpaired?: boolean }).unpaired };
    if (err instanceof z.ZodError) return { ok: false, message: "Dados inválidos." };
    console.error("[totem]", err instanceof AppBarberApiError || err instanceof MercadoPagoError ? err.message : err);
    if (err instanceof AppBarberApiError) return { ok: false, message: "O sistema da barbearia não respondeu agora. Tente de novo ou fale com a recepção." };
    if (err instanceof MercadoPagoError) return { ok: false, message: "O Mercado Pago não respondeu agora. Tente de novo ou fale com a recepção." };
    return { ok: false, message: "Algo deu errado. Fale com a recepção, por favor." };
  }
}

export async function pairAction(code: string): Promise<KioskResult<{ unitName: string }>> {
  try {
    const { token, device: d } = await pairDevice(String(code ?? ""));
    (await cookies()).set(TOTEM_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/totem", maxAge: 60 * 60 * 24 * 365 });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { id: d.unitId }, select: { name: true } });
    return { ok: true, data: { unitName: unit.name } };
  } catch (e) {
    return { ok: false, message: e instanceof TotemError ? e.message : "Não foi possível ativar. Tente de novo." };
  }
}

const code = z.string().regex(/^\d{1,15}$/);

export async function lookupAction(phone: string) {
  return kiosk((d) => lookupClient(d, String(phone ?? "")));
}

export async function checkInAction(phone: string, appointmentCode: string) {
  return kiosk((d) => checkIn(d, String(phone ?? ""), code.parse(appointmentCode)));
}

export async function cancelRequestAction(phone: string, appointmentCode: string, name: string) {
  return kiosk((d) => requestCancellation(d, String(phone ?? ""), code.parse(appointmentCode), firstName(String(name ?? "").slice(0, 60)) || null));
}

export async function startPaymentAction(phone: string, invoiceCode: string, method: TotemMethod) {
  return kiosk((d) => startPayment(d, String(phone ?? ""), code.parse(invoiceCode), z.enum(["PIX", "CREDITO", "DEBITO"]).parse(method)));
}

export async function paymentStatusAction(paymentId: string) {
  return kiosk((d) => refreshPayment(z.string().uuid().parse(paymentId), d.id));
}

export async function cancelPaymentAction(paymentId: string) {
  return kiosk((d) => cancelPayment(z.string().uuid().parse(paymentId), d.id));
}

/** Serviços da unidade já ligados ao AppBarber (sem isso não dá para agendar lá). */
export async function servicesAction() {
  return kiosk(async (d) => {
    const services = await prisma.service.findMany({ where: { unitId: d.unitId, active: true, appbarberId: { not: null } }, orderBy: { name: "asc" }, select: { id: true, name: true, durationMin: true, priceCents: true } });
    const today = todayStr(d.unit.timezone);
    return { services, days: Array.from({ length: 7 }, (_, i) => addDaysStr(today, i)) };
  });
}

export async function slotsAction(serviceId: string, dateStr: string) {
  return kiosk(async (d) => {
    const rows = await listAppBarberSlots({ unitId: d.unitId, serviceId: z.string().uuid().parse(serviceId), dateStr: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(dateStr) });
    return rows.filter((r) => r.slots.length).map((r) => ({ professionalId: r.professionalId, professionalName: r.professionalName, slots: r.slots.slice(0, 40) }));
  });
}

/** Agenda no AppBarber. Só responde sucesso depois que o AppBarber devolve o código do agendamento. */
export async function bookAction(input: { phone: string; name: string; serviceId: string; professionalId: string; startsAt: string }) {
  return kiosk(async (d) => {
    const phone = parseKioskPhone(String(input.phone ?? ""));
    const serviceId = z.string().uuid().parse(input.serviceId);
    const professionalId = z.string().uuid().parse(input.professionalId);
    const startsAt = new Date(z.string().datetime().parse(input.startsAt));
    const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    const e164 = `55${phone}`;
    let client = await prisma.client.findFirst({ where: { organizationId: d.organizationId, OR: [{ phone: e164 }, { phone }] } });
    if (!client) {
      if (name.length < 2) throw new TotemError("Digite seu nome para agendar.");
      client = await prisma.client.create({ data: { organizationId: d.organizationId, unitId: d.unitId, name, phone: e164 } });
    }
    const appt = await createAppointment({ unitId: d.unitId, clientId: client.id, professionalId, serviceId, startsAt, source: "TOTEM", actor: { type: "SISTEMA" }, notes: "agendado no tablet da unidade" });
    return { professional: appt.professional.name, service: appt.service.name, startsAt: appt.startsAt.toISOString(), code: appt.appbarberId };
  });
}
