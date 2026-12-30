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

const setDeviceCookie = async (token: string) =>
  (await cookies()).set(TOTEM_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/totem", maxAge: 60 * 60 * 24 * 400 });

/**
 * Ativa o tablet. Devolve também o token para o tablet guardar uma cópia (localStorage):
 * alguns navegadores de tablet apagam cookies ao fechar, e sem a cópia o tablet pediria código de novo.
 * O token só vale para o totem desta unidade e é invalidado ao gerar novo código ou desativar no painel.
 */
export async function pairAction(code: string): Promise<KioskResult<{ unitName: string; token: string }>> {
  try {
    const { token, device: d } = await pairDevice(String(code ?? ""));
    await setDeviceCookie(token);
    const unit = await prisma.unit.findUniqueOrThrow({ where: { id: d.unitId }, select: { name: true } });
    return { ok: true, data: { unitName: unit.name, token } };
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

/** Catálogo da unidade já ligado ao AppBarber: serviços, profissionais (com foto) e próximos 7 dias. */
/** Reativa o tablet com a cópia guardada, se ela ainda valer (sem pedir código). */
export async function restoreAction(token: string): Promise<KioskResult<{ unitName: string }>> {
  const d = await deviceFromToken(typeof token === "string" ? token.slice(0, 200) : null);
  if (!d) return { ok: false, message: "", unpaired: true };
  await setDeviceCookie(token);
  return { ok: true, data: { unitName: d.unit.name } };
}

/** Promoções ativas para a tela de descanso deste totem (as da unidade e as marcadas para todas). */
export async function slidesAction() {
  return kiosk(async (d) => {
    const rows = await prisma.totemSlide.findMany({
      where: { organizationId: d.organizationId, active: true, OR: [{ unitId: null }, { unitId: d.unitId }] },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, title: true, mime: true, durationSec: true },
    });
    return rows.map((r) => ({ id: r.id, title: r.title, src: `/api/totem/slides/${r.id}`, video: r.mime.startsWith("video/"), durationSec: r.durationSec }));
  });
}

export async function catalogAction() {
  return kiosk(async (d) => {
    const [services, pros] = await Promise.all([
      prisma.service.findMany({ where: { unitId: d.unitId, active: true, appbarberId: { not: null } }, orderBy: { name: "asc" }, select: { id: true, name: true, durationMin: true, priceCents: true, imageUrl: true } }),
      prisma.professional.findMany({ where: { unitId: d.unitId, active: true, appbarberId: { not: null } }, orderBy: { name: "asc" }, select: { id: true, name: true, photoUrl: true, appbarberId: true, services: { select: { serviceId: true, service: { select: { appbarberId: true } } } } } }),
    ]);
    const today = todayStr(d.unit.timezone);
    const days = Array.from({ length: 7 }, (_, i) => addDaysStr(today, i));
    // Quem tem horário livre hoje é conferido depois que o cliente escolhe o serviço (consulta exata no AppBarber).
    return {
      services,
      professionals: pros.map((p) => ({ id: p.id, name: p.name, photoUrl: p.photoUrl, serviceIds: p.services.map((x) => x.serviceId) })),
      days,
    };
  });
}

const ids = z.array(z.string().uuid()).min(1, "Escolha ao menos um serviço.").max(5, "Escolha no máximo 5 serviços.");

/**
 * Horários livres no AppBarber. Com vários serviços, consulta pelo mais longo; o AppBarber
 * confere de novo ao agendar e recusa se o horário não comportar todos.
 */
export async function slotsAction(serviceIds: string[], dateStr: string, professionalId: string | null) {
  return kiosk(async (d) => {
    const list = await prisma.service.findMany({ where: { id: { in: ids.parse(serviceIds) }, unitId: d.unitId, active: true } });
    if (!list.length) throw new TotemError("Serviço inválido.");
    const longest = list.reduce((a, b) => (b.durationMin > a.durationMin ? b : a));
    const pro = professionalId ? z.string().uuid().parse(professionalId) : null;
    const rows = await listAppBarberSlots({ unitId: d.unitId, serviceId: longest.id, dateStr: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(dateStr), professionalId: pro, leadMin: 5 });
    return rows.filter((r) => r.slots.length).map((r) => ({ professionalId: r.professionalId, professionalName: r.professionalName, slots: r.slots.slice(0, 60) }));
  });
}

/** Agenda no AppBarber. Só responde sucesso depois que o AppBarber devolve o código do agendamento. */
export async function bookAction(input: { phone: string; name: string; serviceIds: string[]; professionalId: string; startsAt: string; notes?: string; quiet?: boolean }) {
  return kiosk(async (d) => {
    const phone = parseKioskPhone(String(input.phone ?? ""));
    const obs = String(input.notes ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    const notes = ["agendado no tablet da unidade", input.quiet ? "cliente prefere não conversar durante o atendimento" : "", obs ? `obs.: ${obs}` : ""].filter(Boolean).join("; ");
    const [serviceId, ...extraServiceIds] = ids.parse(input.serviceIds);
    const professionalId = z.string().uuid().parse(input.professionalId);
    const startsAt = new Date(z.string().datetime().parse(input.startsAt));
    const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    const e164 = `55${phone}`;
    let client = await prisma.client.findFirst({ where: { organizationId: d.organizationId, OR: [{ phone: e164 }, { phone }] } });
    if (!client) {
      if (name.length < 2) throw new TotemError("Digite seu nome para agendar.");
      client = await prisma.client.create({ data: { organizationId: d.organizationId, unitId: d.unitId, name, phone: e164 } });
    }
    const appt = await createAppointment({ unitId: d.unitId, clientId: client.id, professionalId, serviceId, extraServiceIds, startsAt, source: "TOTEM", actor: { type: "SISTEMA" }, notes });
    return { professional: appt.professional.name, startsAt: appt.startsAt.toISOString(), code: appt.appbarberId };
  });
}
