import { Prisma, type AppointmentSource, type AppointmentStatus } from "@prisma/client";
import { prisma } from "./db";
import { computeSlots, validateSlot, type Interval } from "./availability";
import { addDaysStr, isValidDateStr, weekdayOf, zonedParts, zonedToUtc, minToHHMM } from "./time";
import { audit, type Actor } from "./audit";
import { appBarber, AppBarberApiError } from "./appbarber";
import { logIntegration } from "./integrations";
import { enqueueJob } from "./jobs";

export class BookingError extends Error {
  constructor(msg: string, public code = "BOOKING") {
    super(msg);
    this.name = "BookingError";
  }
}

/** Dispara os fluxos de automação ligados a agendamentos (processados pela fila, fora da transação). */
async function emitAppointmentEvent(
  trigger: "AGENDAMENTO_CONFIRMADO" | "AGENDAMENTO_CANCELADO",
  appt: { id: string; unitId: string; clientId: string; unit: { organizationId: string } },
) {
  const client = await prisma.client.findUnique({ where: { id: appt.clientId }, select: { phone: true } });
  const ev = { trigger, organizationId: appt.unit.organizationId, unitId: appt.unitId, clientId: appt.clientId, phone: client?.phone ?? null, appointmentId: appt.id, eventKey: appt.id };
  await enqueueJob("flow.event", ev, { uniqueKey: `flow:${trigger}:${appt.id}` });
}

const ACTIVE: AppointmentStatus[] = ["AGENDADO", "CONFIRMADO", "CONCLUIDO"];

export function unitSettings(settings: unknown) {
  const s = (settings ?? {}) as { minLeadMin?: number; maxDaysAhead?: number };
  return { minLeadMin: s.minLeadMin ?? 30, maxDaysAhead: s.maxDaysAhead ?? 60 };
}

/** Carrega jornada + tudo que bloqueia a agenda do profissional no dia. */
export async function loadProfessionalDay(
  professionalId: string,
  dateStr: string,
  tz: string,
  opts: { excludeAppointmentId?: string; tx?: Prisma.TransactionClient } = {},
) {
  const db = opts.tx ?? prisma;
  const dayStart = zonedToUtc(dateStr, 0, tz);
  const dayEnd = zonedToUtc(addDaysStr(dateStr, 1), 0, tz);
  const [schedule, appts, offs] = await Promise.all([
    db.workSchedule.findUnique({ where: { professionalId_weekday: { professionalId, weekday: weekdayOf(dateStr) } } }),
    db.appointment.findMany({
      where: {
        professionalId,
        status: { in: ACTIVE },
        startsAt: { lt: dayEnd },
        endsAt: { gt: dayStart },
        ...(opts.excludeAppointmentId ? { id: { not: opts.excludeAppointmentId } } : {}),
      },
      select: { startsAt: true, endsAt: true },
    }),
    db.timeOff.findMany({
      where: { professionalId, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } },
      select: { startsAt: true, endsAt: true, type: true, reason: true },
    }),
  ]);
  const busy: Interval[] = [
    ...appts.map((a) => ({ start: a.startsAt, end: a.endsAt })),
    ...offs.map((o) => ({ start: o.startsAt, end: o.endsAt })),
  ];
  const fullDayOff = offs.some((o) => o.startsAt <= dayStart && o.endsAt >= dayEnd);
  return { schedule, busy, offs, fullDayOff };
}

/** Profissionais ativos da unidade que realizam o serviço. Sem serviços vinculados = realiza todos. */
export async function professionalsForService(unitId: string, serviceId: string) {
  const pros = await prisma.professional.findMany({
    where: { unitId, active: true },
    include: { services: { select: { serviceId: true } } },
    orderBy: { name: "asc" },
  });
  return pros.filter((p) => p.services.length === 0 || p.services.some((s) => s.serviceId === serviceId));
}

export type AvailableSlots = {
  professionalId: string;
  professionalName: string;
  status: "DISPONIVEL" | "SEM_HORARIOS" | "FOLGA";
  slots: { startsAt: string; time: string }[];
};

export async function listAvailableSlots(params: {
  unitId: string;
  serviceId: string;
  dateStr: string;
  professionalId?: string | null;
  now?: Date;
}): Promise<AvailableSlots[]> {
  if (!isValidDateStr(params.dateStr)) throw new BookingError("Data inválida. Use AAAA-MM-DD.");
  const unit = await prisma.unit.findUniqueOrThrow({ where: { id: params.unitId } });
  const service = await prisma.service.findFirst({ where: { id: params.serviceId, unitId: unit.id, active: true } });
  if (!service) throw new BookingError("Serviço não encontrado nesta unidade.");
  const now = params.now ?? new Date();
  const { minLeadMin, maxDaysAhead } = unitSettings(unit.settings);
  const today = zonedParts(now, unit.timezone).dateStr;
  if (params.dateStr < today) throw new BookingError("Essa data já passou.");
  if (params.dateStr > addDaysStr(today, maxDaysAhead)) {
    throw new BookingError(`A agenda está aberta só até ${maxDaysAhead} dias à frente.`);
  }

  let pros = await professionalsForService(unit.id, service.id);
  if (params.professionalId) {
    pros = pros.filter((p) => p.id === params.professionalId);
    if (!pros.length) throw new BookingError("Esse profissional não está ativo nesta unidade ou não faz esse serviço.");
  }
  const toUtc = (d: string, m: number) => zonedToUtc(d, m, unit.timezone);
  const notBefore = new Date(now.getTime() + minLeadMin * 60000);

  const result: AvailableSlots[] = [];
  for (const p of pros) {
    const day = await loadProfessionalDay(p.id, params.dateStr, unit.timezone);
    if (!day.schedule || day.fullDayOff) {
      result.push({ professionalId: p.id, professionalName: p.name, status: "FOLGA", slots: [] });
      continue;
    }
    const slots = computeSlots({
      dateStr: params.dateStr,
      schedule: day.schedule,
      durationMin: service.durationMin,
      stepMin: unit.slotStepMin,
      busy: day.busy,
      toUtc,
      notBefore,
    });
    result.push({
      professionalId: p.id,
      professionalName: p.name,
      status: (slots.length ? "DISPONIVEL" : "SEM_HORARIOS") as AvailableSlots["status"],
      slots: slots.map((s) => ({ startsAt: s.toISOString(), time: minToHHMM(zonedParts(s, unit.timezone).minutes) })),
    });
  }
  return result;
}

function isOverlapViolation(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("appointment_no_overlap") || msg.includes("23P01");
}

export type CreateAppointmentInput = {
  unitId: string;
  clientId: string;
  professionalId: string;
  serviceId: string;
  startsAt: Date;
  source: AppointmentSource;
  actor: Actor;
  notes?: string | null;
  campaignId?: string | null;
  agentId?: string | null;
  now?: Date;
  /** Serviços adicionais no mesmo horário (só unidades com agenda no AppBarber). */
  extraServiceIds?: string[];
};

export async function createAppointment(input: CreateAppointmentInput) {
  const now = input.now ?? new Date();
  const unit = await prisma.unit.findUniqueOrThrow({ where: { id: input.unitId } });
  const [service, pro, client] = await Promise.all([
    prisma.service.findFirst({ where: { id: input.serviceId, unitId: unit.id, active: true } }),
    prisma.professional.findFirst({ where: { id: input.professionalId, unitId: unit.id, active: true }, include: { services: true } }),
    prisma.client.findUnique({ where: { id: input.clientId } }),
  ]);
  if (!service) throw new BookingError("Serviço inválido para esta unidade.");
  if (!pro) throw new BookingError("Profissional inválido ou inativo nesta unidade.");
  if (!client) throw new BookingError("Cliente não encontrado.");
  if (pro.services.length && !pro.services.some((s) => s.serviceId === service.id)) {
    throw new BookingError(`${pro.name} não realiza o serviço ${service.name}.`);
  }
  const local = zonedParts(input.startsAt, unit.timezone);
  const extraIds = [...new Set((input.extraServiceIds ?? []).filter((id) => id !== service.id))];
  const extras = extraIds.length ? await prisma.service.findMany({ where: { id: { in: extraIds }, unitId: unit.id, active: true } }) : [];
  if (extras.length !== extraIds.length) throw new BookingError("Serviço inválido para esta unidade.");
  if (extras.length && unit.agendaSource !== "APPBARBER") throw new BookingError("Vários serviços no mesmo horário só estão disponíveis com a agenda do AppBarber.");
  if (extras.some((x) => !x.appbarberId)) throw new BookingError("Um dos serviços ainda não foi sincronizado com o AppBarber. Encaminhe para a recepção.", "APPBARBER_ERROR");
  const totalMin = service.durationMin + extras.reduce((a, x) => a + x.durationMin, 0);
  const totalCents = service.priceCents + extras.reduce((a, x) => a + x.priceCents, 0);

  // Unidade cuja agenda oficial é o AppBarber: o AppBarber decide (choque de horário, jornada, antecedência).
  // Só gravamos aqui DEPOIS que ele confirmar com o código do agendamento.
  if (unit.agendaSource === "APPBARBER") {
    let ab: { id: string };
    try {
      ab = await appBarber.createAppointment({
        organizationId: unit.organizationId, unitId: unit.id, professionalAppbarberId: pro.appbarberId, serviceAppbarberId: service.appbarberId,
        durationMin: service.durationMin, localDateTime: `${local.dateStr} ${minToHHMM(local.minutes)}`, clientName: client.name, clientPhone: client.phone, extraServices: extras.map((x) => ({ appbarberId: x.appbarberId!, durationMin: x.durationMin })),
        observation: input.notes ? `${input.source === "TOTEM" ? "Totem" : "WhatsApp/SEU ELIZES IA"}: ${input.notes}` : undefined,
      });
    } catch (e) {
      if (e instanceof AppBarberApiError) {
        await logIntegration(unit.organizationId, "APPBARBER", "warn", "AppBarber recusou o agendamento", { erro: e.message, codigo: e.errorCode ?? null, correlationId: e.correlationId ?? null });
        throw new BookingError(e.isSchedulingRule ? `O AppBarber recusou: ${e.message.replace(/^AppBarber \d+: /, "")}` : `Não foi possível agendar no AppBarber (${e.message}).`, e.isSchedulingRule ? "SLOT_UNAVAILABLE" : "APPBARBER_ERROR");
      }
      throw e;
    }
    const endsAt = new Date(input.startsAt.getTime() + totalMin * 60000);
    const mirror = () => prisma.appointment.create({
      data: {
        unitId: unit.id, clientId: client.id, professionalId: pro.id, serviceId: service.id, startsAt: input.startsAt,
        endsAt, source: input.source, estimatedCents: totalCents,
        notes: extras.length ? [input.notes, `Também: ${extras.map((x) => x.name).join(", ")}`].filter(Boolean).join(" · ") : input.notes ?? null, campaignId: input.campaignId ?? null, agentId: input.agentId ?? null,
        createdById: input.actor.type === "USUARIO" ? input.actor.userId : null, appbarberId: ab.id,
      },
      include: { client: true, professional: true, service: true, unit: true },
    });
    let appt: Awaited<ReturnType<typeof mirror>>;
    try {
      try {
        appt = await mirror();
      } catch (e) {
        // O AppBarber (agenda oficial) aceitou este horário, então ele está livre lá. Se aqui ainda há
        // uma cópia antiga ativa no mesmo horário do mesmo profissional, ela foi cancelada/remarcada
        // direto no AppBarber e a cópia ficou desatualizada: marca como cancelada e grava de novo.
        if (!/appointment_no_overlap|23P01|exclusion/i.test(String((e as Error).message))) throw e;
        const stale = await prisma.appointment.findMany({
          where: { professionalId: pro.id, status: { in: ["AGENDADO", "CONFIRMADO"] }, appbarberId: { not: null }, startsAt: { lt: endsAt }, endsAt: { gt: input.startsAt } },
          select: { id: true, appbarberId: true },
        });
        if (!stale.length) throw e;
        await prisma.appointment.updateMany({ where: { id: { in: stale.map((x) => x.id) } }, data: { status: "CANCELADO", cancelReason: "Horário liberado no AppBarber (cancelado ou remarcado lá)" } });
        await logIntegration(unit.organizationId, "APPBARBER", "warn", "Cópias antigas canceladas: o AppBarber liberou o horário", { codigos: stale.map((x) => x.appbarberId), novo: ab.id });
        appt = await mirror();
      }
    } catch (e) {
      // Já existe no AppBarber: não dizer ao cliente que falhou. Registra para a recepção conferir.
      console.error("[agenda] cópia local do agendamento falhou", JSON.stringify({ codigo: ab.id, erro: (e as Error).message.slice(-300) }));
      await logIntegration(unit.organizationId, "APPBARBER", "error", "Agendamento criado no AppBarber mas não espelhado no sistema", { codigo: ab.id, erro: (e as Error).message });
      throw new BookingError(`O agendamento foi registrado no AppBarber (código ${ab.id}), mas não apareceu no painel. A recepção vai conferir.`, "APPBARBER_MIRROR");
    }
    // Daqui em diante o agendamento já está salvo: falhas aqui não podem virar "erro" para o cliente.
    try {
      await audit(input.actor, "agendamento.criar", "Appointment", appt.id, { cliente: client.name, profissional: pro.name, servico: service.name, inicio: appt.startsAt.toISOString(), origem: input.source, appbarber: ab.id }, unit.id);
      await prisma.campaignRecipient.updateMany({
        where: { clientId: client.id, status: { in: ["ENVIADA", "RESPONDEU"] }, campaign: { status: { in: ["ENVIANDO", "CONCLUIDA"] } } },
        data: { status: "AGENDOU", appointmentId: appt.id },
      });
      await emitAppointmentEvent("AGENDAMENTO_CONFIRMADO", appt);
    } catch (e) {
      console.error("[agenda] pós-agendamento falhou", JSON.stringify({ codigo: ab.id, erro: (e as Error).message.slice(-300) }));
    }
    return appt;
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const day = await loadProfessionalDay(pro.id, local.dateStr, unit.timezone, { tx });
      const v = validateSlot({
        dateStr: local.dateStr,
        startMin: local.minutes,
        durationMin: service.durationMin,
        schedule: day.fullDayOff ? null : day.schedule,
        busy: day.busy,
        toUtc: (d, m) => zonedToUtc(d, m, unit.timezone),
        now,
      });
      if (!v.ok) throw new BookingError(v.reason, "SLOT_UNAVAILABLE");
      const appt = await tx.appointment.create({
        data: {
          unitId: unit.id,
          clientId: client.id,
          professionalId: pro.id,
          serviceId: service.id,
          startsAt: input.startsAt,
          endsAt: new Date(input.startsAt.getTime() + service.durationMin * 60000),
          source: input.source,
          estimatedCents: service.priceCents,
          notes: input.notes ?? null,
          campaignId: input.campaignId ?? null,
          agentId: input.agentId ?? null,
          createdById: input.actor.type === "USUARIO" ? input.actor.userId : null,
          appbarberId: null,
        },
        include: { client: true, professional: true, service: true, unit: true },
      });
      await audit(input.actor, "agendamento.criar", "Appointment", appt.id, {
        cliente: client.name, profissional: pro.name, servico: service.name, inicio: appt.startsAt.toISOString(), origem: input.source,
      }, unit.id, tx);
      // Se o cliente estava numa campanha, marca que agendou.
      await tx.campaignRecipient.updateMany({
        where: { clientId: client.id, status: { in: ["ENVIADA", "RESPONDEU"] }, campaign: { status: { in: ["ENVIANDO", "CONCLUIDA"] } } },
        data: { status: "AGENDOU", appointmentId: appt.id },
      });
      return appt;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await emitAppointmentEvent("AGENDAMENTO_CONFIRMADO", created);
    return created;
  } catch (e) {
    if (isOverlapViolation(e)) throw new BookingError("Esse horário acabou de ser ocupado. Escolha outro.", "SLOT_UNAVAILABLE");
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") {
      throw new BookingError("Conflito simultâneo na agenda. Tente novamente.", "SLOT_UNAVAILABLE");
    }
    throw e;
  }
}

export async function rescheduleAppointment(id: string, newStartsAt: Date, actor: Actor, newProfessionalId?: string, now = new Date()) {
  const appt = await prisma.appointment.findUniqueOrThrow({ where: { id }, include: { unit: true, service: true } });
  if (!["AGENDADO", "CONFIRMADO"].includes(appt.status)) throw new BookingError("Só é possível remarcar agendamentos ativos.");
  if (appt.unit.agendaSource === "APPBARBER") {
    throw new BookingError("A API do AppBarber não permite remarcar. Faça a remarcação no AppBarber (a recepção pode ajudar).", "APPBARBER_UNAVAILABLE");
  }
  const professionalId = newProfessionalId ?? appt.professionalId;
  const pro = await prisma.professional.findFirst({ where: { id: professionalId, unitId: appt.unitId, active: true } });
  if (!pro) throw new BookingError("Profissional inválido.");
  const tz = appt.unit.timezone;
  const local = zonedParts(newStartsAt, tz);
  try {
    return await prisma.$transaction(async (tx) => {
      const day = await loadProfessionalDay(professionalId, local.dateStr, tz, { excludeAppointmentId: id, tx });
      const v = validateSlot({
        dateStr: local.dateStr, startMin: local.minutes, durationMin: appt.service.durationMin,
        schedule: day.fullDayOff ? null : day.schedule, busy: day.busy, toUtc: (d, m) => zonedToUtc(d, m, tz), now,
      });
      if (!v.ok) throw new BookingError(v.reason, "SLOT_UNAVAILABLE");
      const updated = await tx.appointment.update({
        where: { id },
        data: {
          startsAt: newStartsAt,
          endsAt: new Date(newStartsAt.getTime() + appt.service.durationMin * 60000),
          professionalId,
          status: "AGENDADO",
          confirmedAt: null,
        },
        include: { client: true, professional: true, service: true, unit: true },
      });
      await audit(actor, "agendamento.remarcar", "Appointment", id, {
        de: appt.startsAt.toISOString(), para: newStartsAt.toISOString(), profissional: pro.name,
      }, appt.unitId, tx);
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e) {
    if (isOverlapViolation(e)) throw new BookingError("Esse horário acabou de ser ocupado. Escolha outro.", "SLOT_UNAVAILABLE");
    throw e;
  }
}

export async function cancelAppointment(id: string, reason: string, actor: Actor) {
  const appt = await prisma.appointment.findUniqueOrThrow({ where: { id }, include: { unit: true } });
  if (!["AGENDADO", "CONFIRMADO"].includes(appt.status)) throw new BookingError("Este agendamento não está ativo.");
  if (appt.unit.agendaSource === "APPBARBER" && appt.appbarberId) {
    await appBarber.cancelAppointment({ organizationId: appt.unit.organizationId, unitId: appt.unitId, appbarberId: appt.appbarberId });
  }
  const updated = await prisma.appointment.update({
    where: { id },
    data: { status: "CANCELADO", cancelledAt: new Date(), cancelReason: reason },
  });
  await audit(actor, "agendamento.cancelar", "Appointment", id, { motivo: reason }, appt.unitId);
  await emitAppointmentEvent("AGENDAMENTO_CANCELADO", { ...updated, unit: appt.unit });
  return updated;
}

export async function setAppointmentStatus(id: string, status: "CONFIRMADO" | "NAO_COMPARECEU", actor: Actor) {
  const appt = await prisma.appointment.findUniqueOrThrow({ where: { id } });
  if (!["AGENDADO", "CONFIRMADO"].includes(appt.status)) throw new BookingError("Este agendamento não está ativo.");
  const updated = await prisma.appointment.update({
    where: { id },
    data: { status, confirmedAt: status === "CONFIRMADO" ? new Date() : appt.confirmedAt },
  });
  await audit(actor, `agendamento.${status.toLowerCase()}`, "Appointment", id, undefined, appt.unitId);
  if (status === "CONFIRMADO") await emitAppointmentEvent("AGENDAMENTO_CONFIRMADO", { ...updated, unit: await prisma.unit.findUniqueOrThrow({ where: { id: appt.unitId } }) });
  return updated;
}

/** Janela (dias) para atribuir o retorno de um cliente a uma campanha. */
export const RECOVERY_ATTRIBUTION_DAYS = 30;

/** Conclui o atendimento e registra o FATURAMENTO CONFIRMADO (valor recebido). */
export async function completeAppointment(id: string, amountCents: number, paymentMethod: string | null, actor: Actor) {
  if (!Number.isInteger(amountCents) || amountCents < 0) throw new BookingError("Valor recebido inválido.");
  return prisma.$transaction(async (tx) => {
    const appt = await tx.appointment.findUniqueOrThrow({ where: { id }, include: { service: true } });
    if (!["AGENDADO", "CONFIRMADO"].includes(appt.status)) throw new BookingError("Este agendamento não está ativo.");
    await tx.appointment.update({ where: { id }, data: { status: "CONCLUIDO" } });
    const visit = await tx.visit.create({
      data: {
        unitId: appt.unitId, clientId: appt.clientId, professionalId: appt.professionalId, serviceId: appt.serviceId,
        serviceName: appt.service.name, appointmentId: appt.id, performedAt: appt.startsAt, amountCents, paymentMethod,
        createdById: actor.type === "USUARIO" ? actor.userId : null,
      },
    });
    await attributeRecovery(tx, appt.clientId, visit.id, visit.performedAt, amountCents);
    await audit(actor, "atendimento.concluir", "Appointment", id, { valorRecebidoCentavos: amountCents, pagamento: paymentMethod }, appt.unitId, tx);
    return visit;
  });
}

/** Marca como "retornou" o destinatário de campanha contatado nos últimos N dias. */
export async function attributeRecovery(tx: Prisma.TransactionClient, clientId: string, visitId: string, performedAt: Date, amountCents: number) {
  const since = new Date(performedAt.getTime() - RECOVERY_ATTRIBUTION_DAYS * 86400000);
  const rec = await tx.campaignRecipient.findFirst({
    where: {
      clientId,
      returnedVisitId: null,
      sentAt: { gte: since, lte: performedAt },
      status: { in: ["ENVIADA", "RESPONDEU", "AGENDOU"] },
    },
    orderBy: { sentAt: "desc" },
  });
  if (!rec) return null;
  await tx.campaignRecipient.update({
    where: { id: rec.id },
    data: { status: "RETORNOU", returnedVisitId: visitId, recoveredCents: amountCents },
  });
  await tx.visit.update({ where: { id: visitId }, data: { recoveredCampaignId: rec.campaignId } });
  return rec;
}

/** Horários livres de uma unidade com agenda no AppBarber (consulta em tempo real, sem inventar horários). */
/** leadMin: antecedência mínima. O totem usa poucos minutos (o cliente já está na barbearia). */
export async function listAppBarberSlots(params: { unitId: string; serviceId: string; dateStr: string; professionalId?: string | null; now?: Date; leadMin?: number }): Promise<AvailableSlots[]> {
  const now = params.now ?? new Date();
  const unit = await prisma.unit.findUniqueOrThrow({ where: { id: params.unitId } });
  const service = await prisma.service.findFirst({ where: { id: params.serviceId, unitId: unit.id, active: true } });
  if (!service) throw new BookingError("Serviço inválido para esta unidade.");
  if (!service.appbarberId) throw new BookingError("Este serviço ainda não foi sincronizado com o AppBarber. Encaminhe para a recepção.", "APPBARBER_ERROR");
  const { minLeadMin, maxDaysAhead } = unitSettings(unit.settings);
  const today = zonedParts(now, unit.timezone).dateStr;
  if (params.dateStr < today) throw new BookingError("Essa data já passou.");
  if (params.dateStr > addDaysStr(today, maxDaysAhead)) throw new BookingError(`A agenda está aberta só até ${maxDaysAhead} dias à frente.`);
  let rows;
  try {
    rows = await appBarber.availability(unit.organizationId, { unitId: unit.id, serviceAppbarberId: service.appbarberId, dateStr: params.dateStr });
  } catch (e) {
    if (e instanceof AppBarberApiError) throw new BookingError(`Não foi possível consultar a agenda do AppBarber (${e.message}).`, "APPBARBER_ERROR");
    throw e;
  }
  const pros = await prisma.professional.findMany({ where: { unitId: unit.id, active: true, appbarberId: { in: rows.map((r) => r.employeeCode) } } });
  const limit = now.getTime() + (params.leadMin ?? minLeadMin) * 60000;
  console.info("[agenda] horários AppBarber", JSON.stringify({ data: params.dateStr, servico: service.appbarberId, profissionaisAppBarber: rows.map((r) => r.employeeCode), cadastradosAqui: pros.map((p) => p.appbarberId), agora: zonedParts(now, unit.timezone).minutes, minimo: params.leadMin ?? minLeadMin }));
  return rows
    .map((r) => {
      const pro = pros.find((p) => p.appbarberId === r.employeeCode);
      if (!pro || (params.professionalId && pro.id !== params.professionalId)) return null;
      const slots = r.slots
        .map((x) => zonedToUtc(params.dateStr, x.minutes, unit.timezone))
        .filter((d) => d.getTime() >= limit)
        .sort((a, b) => a.getTime() - b.getTime())
        .map((d) => ({ startsAt: d.toISOString(), time: minToHHMM(zonedParts(d, unit.timezone).minutes) }));
      return { professionalId: pro.id, professionalName: pro.name, status: (slots.length ? "DISPONIVEL" : "SEM_HORARIOS") as AvailableSlots["status"], slots };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}
