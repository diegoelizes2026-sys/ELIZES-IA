import crypto from "node:crypto";
import { prisma } from "./db";
import { sha256, randomToken } from "./crypto";
import { logIntegration } from "./integrations";
import { appBarber, AppBarberApiError, moneyToCents, phoneWithoutDdi, type AbHistory, type AbInvoiceSummary } from "./appbarber";
import { mercadoPago, interpretOrder, MercadoPagoError, METHOD_LABEL, type TotemMethod } from "./mercadopago";
import { todayStr, addDaysStr } from "./time";

export const TOTEM_COOKIE = "se_totem";
export class TotemError extends Error {
  name = "TotemError";
}

/** Configuração do totem por unidade, guardada em Unit.settings.totem (sem segredos). */
export type TotemUnitSettings = {
  terminalId?: string;
  /** Código da forma de pagamento no AppBarber para cada meio do totem. */
  paymentTypes?: Partial<Record<TotemMethod, number>>;
  /** Lista lida do AppBarber (GET /v1/payment-types) para os seletores do painel. */
  paymentTypeOptions?: { code: number; description: string }[];
};
export function totemSettings(settings: unknown): TotemUnitSettings {
  const t = (settings as { totem?: TotemUnitSettings } | null)?.totem;
  return t && typeof t === "object" ? t : {};
}

// ───────────────────────── Aparelho (tablet) ─────────────────────────

const PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newPairingCode() {
  const bytes = crypto.randomBytes(10);
  return Array.from(bytes, (b) => PAIR_ALPHABET[b % PAIR_ALPHABET.length]).join("");
}
export const normalizePairingCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const formatPairingCode = (c: string) => c.replace(/(.{5})(?=.)/g, "$1-");

/** Gera código de ativação (válido 30 min). Mostrado uma única vez no painel. */
export async function createPairingCode(deviceId: string) {
  const code = newPairingCode();
  await prisma.totemDevice.update({ where: { id: deviceId }, data: { pairingCodeHash: sha256(code), pairingExpiresAt: new Date(Date.now() + 30 * 60000) } });
  return code;
}

/** O tablet troca o código por um token próprio (só o hash fica no banco). */
export async function pairDevice(rawCode: string) {
  const code = normalizePairingCode(rawCode);
  if (code.length !== 10) throw new TotemError("Código de ativação inválido.");
  const device = await prisma.totemDevice.findUnique({ where: { pairingCodeHash: sha256(code) } });
  if (!device || !device.active || !device.pairingExpiresAt || device.pairingExpiresAt < new Date()) throw new TotemError("Código inválido ou vencido. Gere outro no painel.");
  const token = randomToken(32);
  await prisma.totemDevice.update({ where: { id: device.id }, data: { tokenHash: sha256(token), pairingCodeHash: null, pairingExpiresAt: null, lastSeenAt: new Date() } });
  return { token, device };
}

export async function deviceFromToken(token: string | undefined | null) {
  if (!token || token.length < 20) return null;
  const device = await prisma.totemDevice.findUnique({ where: { tokenHash: sha256(token) }, include: { unit: true } });
  if (!device || !device.active) return null;
  if (!device.lastSeenAt || Date.now() - device.lastSeenAt.getTime() > 5 * 60000) {
    await prisma.totemDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  }
  return device;
}
export type TotemDeviceCtx = NonNullable<Awaited<ReturnType<typeof deviceFromToken>>>;

// ───────────────────────── Cliente ─────────────────────────

/** Celular digitado no totem → "85999998888". Aceita com ou sem 55. */
export function parseKioskPhone(input: string) {
  const local = phoneWithoutDdi(input);
  if (!/^[1-9]{2}9?\d{8}$/.test(local)) throw new TotemError("Digite o celular com DDD (ex.: 85 99999-8888).");
  return local;
}

/** Mesmo telefone? Compara sem DDI e tolera o 9º dígito ausente em cadastros antigos. */
export function samePhone(a: string | null | undefined, b: string | null | undefined) {
  const x = phoneWithoutDdi(a ?? ""), y = phoneWithoutDdi(b ?? "");
  if (x.length < 10 || y.length < 10) return false;
  if (x === y) return true;
  return x.slice(0, 2) === y.slice(0, 2) && x.slice(-8) === y.slice(-8);
}

export const firstName = (name: string | null | undefined) => {
  const n = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : "";
};

/** "29/12/2026 14:30" → { date: "2026-12-29", time: "14:30" } */
export function parseAbDateTime(s: string | undefined | null) {
  const m = String(s ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  return m ? { date: `${m[3]}-${m[2]}-${m[1]}`, time: `${m[4]}:${m[5]}` } : null;
}

export type KioskAppointment = { code: string; date: string; time: string; professional: string; service: string; valueCents: number | null; today: boolean; checkedIn: boolean; cancelRequested: boolean };
export type KioskInvoice = { code: string; date: string; totalCents: number; items: { description: string; quantity: number; valueCents: number | null }[] };

export function groupAppointments(rows: AbHistory[], phone: string, today: string): Omit<KioskAppointment, "checkedIn" | "cancelRequested">[] {
  const byCode = new Map<string, Omit<KioskAppointment, "checkedIn" | "cancelRequested">>();
  for (const r of rows) {
    if (!samePhone(r.client_phone, phone)) continue;
    const dt = parseAbDateTime(r.scheduling_start);
    if (!dt) continue;
    const code = String(r.appointment_code);
    const prev = byCode.get(code);
    const value = moneyToCents(r.service_value);
    if (prev) {
      // Um agendamento com vários serviços volta em várias linhas.
      if (r.service_description && !prev.service.includes(r.service_description)) prev.service = `${prev.service} + ${r.service_description}`;
      if (value !== null) prev.valueCents = (prev.valueCents ?? 0) + value;
      continue;
    }
    byCode.set(code, { code, date: dt.date, time: dt.time, professional: r.employee_name ?? "", service: r.service_description ?? "", valueCents: value, today: dt.date === today });
  }
  return [...byCode.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

/** Só comandas ABERTAS e com valor; os itens ficam para o cliente conferir. */
export function openInvoices(rows: AbInvoiceSummary[]): KioskInvoice[] {
  return rows
    // "ABERTA" na documentação; aceita também "Aberto" / "Em aberto".
    .filter((r) => /ABERT/.test(String(r.invoice_status ?? "").toUpperCase()))
    .map((r) => {
      const items = (r.items ?? []).map((i) => ({ description: String(i.item_description ?? "Item"), quantity: Number(i.item_quantity ?? 1) || 1, valueCents: moneyToCents(i.item_value) }));
      // Sem total no resumo: soma os itens (o valor cobrado é sempre conferido de novo na comanda antes de cobrar).
      const fromItems = items.reduce((a, i) => a + (i.valueCents ?? 0) * i.quantity, 0);
      return { code: String(r.invoice_code), date: r.invoice_date ?? "", totalCents: moneyToCents(r.total_value) || fromItems, items };
    })
    .filter((r) => r.totalCents > 0);
}

/**
 * Comandas abertas do celular. Primeiro pela busca por telefone; se ela vier vazia (acontece no
 * AppBarber), pelos números de comanda dos agendamentos de HOJE deste celular, conferindo cada
 * comanda direto no AppBarber (valor total e quanto já foi pago).
 */
async function openInvoicesFor(unit: TotemDeviceCtx["unit"], phone: string, todayRows?: AbHistory[]): Promise<{ list: KioskInvoice[]; raw: AbInvoiceSummary[]; via: string }> {
  const raw = await appBarber.searchInvoices(unit.organizationId, unit.id, phone).catch((e) => {
    if (e instanceof AppBarberApiError && e.status === 404) return [] as AbInvoiceSummary[];
    throw e;
  });
  const list = openInvoices(raw);
  if (list.length) return { list, raw, via: "busca" };
  const today = todayStr(unit.timezone);
  const [y, m, d] = today.split("-");
  const isToday = (r: AbHistory) => String(r.scheduling_start ?? "").startsWith(`${d}/${m}/${y}`);
  const scheduled = todayRows ?? await appBarber.appointmentsInRange(unit.organizationId, unit.id, today, today, 1).catch(() => []);
  const done = await appBarber.appointmentsInRange(unit.organizationId, unit.id, today, today, 2).catch(() => []);
  const rows = [...scheduled, ...done].filter((r) => isToday(r) && samePhone(r.client_phone, phone));
  const codes = [...new Set(rows.map((r) => String(r.invoice_code ?? "").replace(/\D/g, "")).filter((c) => c && Number(c) > 0))].slice(0, 3);
  const found: KioskInvoice[] = [];
  for (const code of codes) {
    const det = await appBarber.getInvoice(unit.organizationId, unit.id, code).catch(() => null);
    if (!det) continue;
    const total = moneyToCents(det.invoice_value) ?? 0;
    const paid = moneyToCents(det.invoice_payed_value) ?? 0;
    if (total <= 0 || paid >= total) continue; // já paga
    const items = rows.filter((r) => String(r.invoice_code ?? "").replace(/\D/g, "") === code)
      .map((r) => ({ description: String(r.service_description ?? "Serviço"), quantity: 1, valueCents: moneyToCents(r.service_value) }));
    found.push({ code, date: today.split("-").reverse().join("/"), totalCents: total, items });
  }
  return { list: found, raw, via: found.length ? "agendamentos" : `nada (${codes.length} comanda(s) nos agendamentos de hoje)` };
}

/** Consulta o cliente no AppBarber: agendamentos (hoje + 30 dias) e comandas abertas. Duas chamadas cobradas. */
export async function lookupClient(device: TotemDeviceCtx, rawPhone: string) {
  const phone = parseKioskPhone(rawPhone);
  const unit = device.unit;
  const today = todayStr(unit.timezone);
  const [appts, local] = await Promise.all([
    appBarber.appointmentsInRange(unit.organizationId, unit.id, today, addDaysStr(today, 30), 1),
    prisma.client.findFirst({ where: { organizationId: unit.organizationId, OR: [{ phone: `55${phone}` }, { phone }] }, select: { name: true } }),
  ]);
  const fromAb = groupAppointments(appts, phone, today);
  const inv = await openInvoicesFor(unit, phone, appts);
  const invoices = inv.raw;
  // Horários marcados por este sistema (totem/IA) com código do AppBarber: entram mesmo se o histórico do AppBarber não os devolver.
  const mine = await localAppointments(unit, phone, today);
  const list = [...fromAb, ...mine.filter((m) => !fromAb.some((a) => a.code === m.code))].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  // Diagnóstico sem dados pessoais (aparece nos logs do servidor).
  console.info("[totem] busca", JSON.stringify({
    unidade: unit.appbarberCode, linhasAppBarber: appts.length, doCelular: fromAb.length, doSistema: mine.length,
    comFinal: appts.filter((r) => phoneWithoutDdi(r.client_phone ?? "").slice(-4) === phone.slice(-4)).length,
    semTelefone: appts.filter((r) => !r.client_phone).length,
    datas: appts.length ? [appts[0]?.scheduling_start?.slice(0, 10), appts[appts.length - 1]?.scheduling_start?.slice(0, 10)] : [],
    comandas: invoices.length, comandasVia: inv.via, situacoes: [...new Set(invoices.map((i) => String(i.invoice_status ?? "?")))],
    comandasAbertas: openInvoices(invoices).length, abertasSemValor: invoices.filter((i) => /ABERT/i.test(String(i.invoice_status ?? "")) && !(moneyToCents(i.total_value) ?? 0)).length,
  }));
  const marks = list.length
    ? await prisma.totemRequest.findMany({ where: { unitId: unit.id, appointmentCode: { in: list.map((a) => a.code) } }, select: { appointmentCode: true, kind: true } })
    : [];
  const name =
    appts.find((r) => samePhone(r.client_phone, phone))?.client_name ??
    invoices.find((i) => i.client_name)?.client_name ??
    local?.name ??
    null;
  return {
    phone,
    firstName: firstName(name),
    known: Boolean(name),
    appointments: list.map((a) => ({
      ...a,
      checkedIn: marks.some((m) => m.appointmentCode === a.code && m.kind === "CHECKIN"),
      cancelRequested: marks.some((m) => m.appointmentCode === a.code && m.kind === "CANCELAMENTO"),
    })) as KioskAppointment[],
    invoices: inv.list,
  };
}

/** Agendamentos futuros criados por este sistema para o celular (têm o código do AppBarber). */
async function localAppointments(unit: TotemDeviceCtx["unit"], phone: string, today: string) {
  const start = new Date(`${today}T00:00:00-03:00`);
  const rows = await prisma.appointment.findMany({
    where: {
      unitId: unit.id, appbarberId: { not: null }, startsAt: { gte: start }, status: { in: ["AGENDADO", "CONFIRMADO"] },
      client: { OR: [{ phone: `55${phone}` }, { phone }] },
    },
    include: { professional: { select: { name: true } }, service: { select: { name: true } } },
    orderBy: { startsAt: "asc" }, take: 20,
  });
  return rows.map((r) => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: unit.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(r.startsAt);
    const g = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
    const date = `${g("year")}-${g("month")}-${g("day")}`;
    const extra = r.notes?.match(/Também: ([^·]+)/)?.[1]?.trim();
    return { code: r.appbarberId!, date, time: `${g("hour")}:${g("minute")}`, professional: r.professional.name, service: extra ? `${r.service.name} + ${extra.replace(/, /g, " + ")}` : r.service.name, valueCents: r.estimatedCents, today: date === today };
  });
}

/** Rebusca o agendamento no AppBarber e confere que é do telefone informado (nada vem do navegador sem conferência). */
async function ownAppointment(device: TotemDeviceCtx, phone: string, code: string) {
  const unit = device.unit;
  const today = todayStr(unit.timezone);
  const rows = await appBarber.appointmentsInRange(unit.organizationId, unit.id, today, addDaysStr(today, 30), 1);
  const appt = groupAppointments(rows, phone, today).find((a) => a.code === code) ?? (await localAppointments(unit, phone, today)).find((a) => a.code === code);
  if (!appt) throw new TotemError("Agendamento não encontrado para este celular.");
  return appt;
}

/**
 * Check-in = status 3 ("No local") no AppBarber. Só no dia do horário.
 * Registramos aqui para não repetir a chamada (evita alternar o status sem querer).
 */
export async function checkIn(device: TotemDeviceCtx, rawPhone: string, code: string) {
  const phone = parseKioskPhone(rawPhone);
  const done = await prisma.totemRequest.findFirst({ where: { unitId: device.unitId, appointmentCode: code, kind: "CHECKIN" } });
  if (done) return { already: true, message: "Check-in já feito. É só aguardar ser chamado." };
  const appt = await ownAppointment(device, phone, code);
  if (!appt.today) throw new TotemError("O check-in só pode ser feito no dia do horário.");
  await appBarber.setAppointmentStatus(device.unit.organizationId, device.unitId, code, 3);
  await prisma.totemRequest.create({
    data: { organizationId: device.organizationId, unitId: device.unitId, deviceId: device.id, kind: "CHECKIN", status: "FEITO", appointmentCode: code, clientPhone: phone, scheduledFor: `${appt.date} ${appt.time}`, professional: appt.professional, service: appt.service },
  });
  return { already: false, message: `Check-in feito! ${appt.professional ? `${firstName(appt.professional)} já sabe que você chegou.` : "Aguarde ser chamado."}` };
}

/** A API do AppBarber não cancela agendamentos: registramos o pedido para a recepção cancelar. */
export async function requestCancellation(device: TotemDeviceCtx, rawPhone: string, code: string, clientName: string | null) {
  const phone = parseKioskPhone(rawPhone);
  const exists = await prisma.totemRequest.findFirst({ where: { unitId: device.unitId, appointmentCode: code, kind: "CANCELAMENTO" } });
  if (exists) return "Seu pedido de cancelamento já está com a recepção.";
  const appt = await ownAppointment(device, phone, code);
  await prisma.totemRequest.create({
    data: { organizationId: device.organizationId, unitId: device.unitId, deviceId: device.id, kind: "CANCELAMENTO", appointmentCode: code, clientName, clientPhone: phone, scheduledFor: `${appt.date} ${appt.time}`, professional: appt.professional, service: appt.service },
  });
  return "Pedido enviado. A recepção vai cancelar no sistema e confirmar com você.";
}

// ───────────────────────── Pagamento ─────────────────────────

const ACTIVE_PAYMENT = ["CRIADO", "AGUARDANDO"];

/**
 * Inicia a cobrança na maquininha. O valor vem SEMPRE da comanda no AppBarber (consultado agora),
 * nunca do navegador. Recusa comanda com pagamento parcial (vai para a recepção).
 */
export async function startPayment(device: TotemDeviceCtx, rawPhone: string, invoiceCode: string, method: TotemMethod) {
  if (!(method in METHOD_LABEL)) throw new TotemError("Forma de pagamento inválida.");
  const phone = parseKioskPhone(rawPhone);
  const unit = device.unit;
  const cfg = totemSettings(unit.settings);
  if (!cfg.terminalId) throw new TotemError("Maquininha não configurada para esta unidade. Pague na recepção.");
  const paymentTypeCode = cfg.paymentTypes?.[method];
  if (!paymentTypeCode) throw new TotemError(`${METHOD_LABEL[method]} ainda não foi ligado à forma de pagamento do AppBarber. Pague na recepção.`);

  const mine = (await openInvoicesFor(unit, phone)).list.find((i) => i.code === invoiceCode);
  if (!mine) throw new TotemError("Comanda aberta não encontrada para este celular.");
  const detail = await appBarber.getInvoice(unit.organizationId, unit.id, invoiceCode);
  const total = moneyToCents(detail.invoice_value);
  const paid = moneyToCents(detail.invoice_payed_value) ?? 0;
  if (total === null || total <= 0) throw new TotemError("Não foi possível ler o valor da comanda. Pague na recepção.");
  if (paid > 0) throw new TotemError("Esta comanda já tem pagamento parcial. Finalize na recepção.");
  if (total !== mine.totalCents) throw new TotemError("O valor da comanda mudou. Confira com a recepção.");

  const running = await prisma.totemPayment.findFirst({ where: { invoiceCode, unitId: unit.id, OR: [{ status: { in: ACTIVE_PAYMENT } }, { status: "APROVADO" }, { status: "VERIFICAR" }] }, orderBy: { createdAt: "desc" } });
  if (running?.status === "APROVADO") throw new TotemError("Esta comanda já foi paga. Se o caixa não atualizou, fale com a recepção.");
  if (running?.status === "VERIFICAR") throw new TotemError("Há um pagamento desta comanda para a recepção conferir. Fale com a recepção.");
  if (running && Date.now() - running.createdAt.getTime() < 6 * 60000) throw new TotemError("Já existe uma cobrança desta comanda em andamento na maquininha.");

  const id = crypto.randomUUID();
  const externalReference = `totem_${id.replace(/-/g, "").slice(0, 24)}`;
  const idempotencyKey = crypto.randomUUID();
  const pay = await prisma.totemPayment.create({
    data: { id, organizationId: unit.organizationId, unitId: unit.id, deviceId: device.id, invoiceCode, clientName: firstName(detail.person_name) || null, amountCents: total, method, terminalId: cfg.terminalId, externalReference, idempotencyKey },
  });
  try {
    const order = await mercadoPago.createPointOrder(unit.organizationId, { externalReference, idempotencyKey, amountCents: total, terminalId: cfg.terminalId, method, description: `Comanda ${invoiceCode} - ${unit.name}` });
    await prisma.totemPayment.update({ where: { id: pay.id }, data: { mpOrderId: order.id, mpStatus: order.status ?? null, status: "AGUARDANDO" } });
    await logIntegration(unit.organizationId, "MERCADOPAGO", "info", "Cobrança enviada para a maquininha", { pagamento: pay.id, comanda: invoiceCode, valor: total, forma: method, order: order.id });
  } catch (e) {
    await prisma.totemPayment.update({ where: { id: pay.id }, data: { status: "FALHOU", mpStatusDetail: (e as Error).message.slice(0, 300) } });
    await logIntegration(unit.organizationId, "MERCADOPAGO", "error", "Falha ao criar cobrança na maquininha", { pagamento: pay.id, comanda: invoiceCode, erro: (e as Error).message });
    if (e instanceof MercadoPagoError) throw new TotemError(e.status === 409 ? "A maquininha está ocupada com outra cobrança. Tente em instantes." : "Não foi possível enviar a cobrança para a maquininha. Pague na recepção.");
    throw e;
  }
  return { paymentId: pay.id, amountCents: total, method };
}

export type PaymentView = { status: string; invoiceStatus: string; amountCents: number; method: string; message: string };

const view = (p: { status: string; invoiceStatus: string; amountCents: number; method: string }, message: string): PaymentView => ({ status: p.status, invoiceStatus: p.invoiceStatus, amountCents: p.amountCents, method: p.method, message });

/**
 * Consulta o Mercado Pago (GET) e, só se APROVADO, fecha a comanda no AppBarber.
 * O fechamento é feito uma única vez (trava FECHANDO no banco) e reconfere o valor da comanda antes.
 */
export async function refreshPayment(paymentId: string, deviceId?: string): Promise<PaymentView> {
  let p = await prisma.totemPayment.findUniqueOrThrow({ where: { id: paymentId } });
  if (deviceId && p.deviceId !== deviceId) throw new TotemError("Pagamento não pertence a este totem.");
  if (p.mpOrderId && (ACTIVE_PAYMENT.includes(p.status) || p.status === "VERIFICAR")) {
    const order = await mercadoPago.getOrder(p.organizationId, p.mpOrderId);
    const r = interpretOrder(order, { externalReference: p.externalReference, amountCents: p.amountCents });
    if (r.state !== p.status || order.status !== p.mpStatus) {
      p = await prisma.totemPayment.update({ where: { id: p.id }, data: { status: r.state, mpStatus: order.status ?? null, mpStatusDetail: r.detail.slice(0, 300), mpPaymentId: order.transactions?.payments?.[0]?.id ?? p.mpPaymentId } });
      await logIntegration(p.organizationId, "MERCADOPAGO", r.state === "APROVADO" ? "info" : r.state === "AGUARDANDO" ? "info" : "warn", `Cobrança ${r.state.toLowerCase()}`, { pagamento: p.id, comanda: p.invoiceCode, status: order.status, detalhe: r.detail });
    }
  }
  if (p.status === "APROVADO" && p.invoiceStatus === "PENDENTE") p = await closeInvoice(p.id);
  return describe(p);
}

function describe(p: { status: string; invoiceStatus: string; amountCents: number; method: string; invoiceError?: string | null }): PaymentView {
  if (p.status === "APROVADO" && p.invoiceStatus === "FECHADA") return view(p, "Pagamento aprovado e comanda fechada. Obrigado!");
  if (p.status === "APROVADO" && p.invoiceStatus === "FECHANDO") return view(p, "Pagamento aprovado. Fechando a comanda…");
  if (p.status === "APROVADO") return view(p, "Pagamento aprovado! A recepção vai finalizar a comanda no sistema.");
  if (p.status === "AGUARDANDO" || p.status === "CRIADO") return view(p, p.method === "PIX" ? "Leia o QR Code Pix na tela da maquininha." : "Siga as instruções na maquininha.");
  if (p.status === "CANCELADO") return view(p, "Cobrança cancelada. Nada foi cobrado.");
  if (p.status === "FALHOU") return view(p, "Pagamento não aprovado. Tente outra forma ou fale com a recepção.");
  return view(p, "Precisamos conferir este pagamento. Fale com a recepção, por favor.");
}

async function closeInvoice(paymentId: string) {
  const claim = await prisma.totemPayment.updateMany({ where: { id: paymentId, status: "APROVADO", invoiceStatus: "PENDENTE" }, data: { invoiceStatus: "FECHANDO" } });
  const p = await prisma.totemPayment.findUniqueOrThrow({ where: { id: paymentId }, include: { unit: true } });
  if (claim.count === 0) return p;
  const fail = async (msg: string) => {
    await logIntegration(p.organizationId, "MERCADOPAGO", "error", "Pagamento aprovado, mas a comanda NÃO foi fechada no AppBarber", { pagamento: p.id, comanda: p.invoiceCode, valor: p.amountCents, erro: msg });
    return prisma.totemPayment.update({ where: { id: p.id }, data: { invoiceStatus: "ERRO", invoiceError: msg.slice(0, 300) } });
  };
  try {
    const code = totemSettings(p.unit.settings).paymentTypes?.[p.method as TotemMethod];
    if (!code) return fail("Forma de pagamento do AppBarber não configurada.");
    const detail = await appBarber.getInvoice(p.organizationId, p.unitId, p.invoiceCode);
    const total = moneyToCents(detail.invoice_value);
    const paid = moneyToCents(detail.invoice_payed_value) ?? 0;
    if (paid > 0) return fail("A comanda já tinha pagamento registrado no AppBarber.");
    if (total !== p.amountCents) return fail(`Valor da comanda mudou (${total} ≠ ${p.amountCents}).`);
    await appBarber.payInvoice(p.organizationId, p.unitId, p.invoiceCode, { valueCents: p.amountCents, paymentTypeCode: code });
    return prisma.totemPayment.update({ where: { id: p.id }, data: { invoiceStatus: "FECHADA", invoiceError: null } });
  } catch (e) {
    return fail((e as Error).message);
  }
}

export async function cancelPayment(paymentId: string, deviceId?: string): Promise<PaymentView> {
  const p = await prisma.totemPayment.findUniqueOrThrow({ where: { id: paymentId } });
  if (deviceId && p.deviceId !== deviceId) throw new TotemError("Pagamento não pertence a este totem.");
  if (!ACTIVE_PAYMENT.includes(p.status) || !p.mpOrderId) return describe(p);
  try {
    await mercadoPago.cancelOrder(p.organizationId, p.mpOrderId, crypto.randomUUID());
  } catch (e) {
    await logIntegration(p.organizationId, "MERCADOPAGO", "warn", "Cancelamento da cobrança recusado", { pagamento: p.id, erro: (e as Error).message });
  }
  // O resultado real vem sempre da consulta.
  return refreshPayment(p.id, deviceId);
}

/** Gestão: tenta de novo fechar a comanda de um pagamento APROVADO cujo fechamento falhou. */
export async function retryCloseInvoice(paymentId: string) {
  const p = await prisma.totemPayment.findUniqueOrThrow({ where: { id: paymentId } });
  if (p.status !== "APROVADO") throw new TotemError("Só pagamentos aprovados podem fechar a comanda.");
  const stuck = p.invoiceStatus === "FECHANDO" && Date.now() - p.updatedAt.getTime() > 2 * 60000;
  if (p.invoiceStatus !== "ERRO" && !stuck) return describe(p);
  await prisma.totemPayment.update({ where: { id: p.id }, data: { invoiceStatus: "PENDENTE" } });
  return describe(await closeInvoice(p.id));
}

// ───────────────────────── Agenda aberta ─────────────────────────

const openCache = new Map<string, { at: number; key: string; codes: Set<string> }>();

/**
 * Barbeiros com agenda aberta: quem tem ao menos um horário livre no AppBarber nos dias informados.
 * O AppBarber não tem um campo "agenda aberta"; usamos a mesma consulta de disponibilidade do app.
 * Consulta poucos serviços que cobrem todos os barbeiros e para assim que todos aparecem.
 * Retorna null se não deu para consultar (aí o totem mostra todos, para não travar o atendimento).
 */
export async function openAgendaProfessionals(
  unit: { id: string; organizationId: string },
  pros: { appbarberId: string; serviceAbIds: string[] }[],
  days: string[],
): Promise<Set<string> | null> {
  const hit = openCache.get(unit.id);
  if (hit && hit.key === days.join() && Date.now() - hit.at < 3 * 60000) return hit.codes;
  const uncovered = new Set(pros.filter((p) => p.serviceAbIds.length).map((p) => p.appbarberId));
  if (!uncovered.size) return null;
  const chosen: string[] = [];
  while (uncovered.size && chosen.length < 4) {
    const count = new Map<string, number>();
    for (const p of pros) if (uncovered.has(p.appbarberId)) for (const s of p.serviceAbIds) count.set(s, (count.get(s) ?? 0) + 1);
    const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!best) break;
    chosen.push(best);
    for (const p of pros) if (p.serviceAbIds.includes(best)) uncovered.delete(p.appbarberId);
  }
  const all = new Set(pros.map((p) => p.appbarberId));
  const open = new Set<string>();
  let ok = 0;
  for (const day of days) {
    const res = await Promise.allSettled(chosen.map((s) => appBarber.availability(unit.organizationId, { unitId: unit.id, serviceAppbarberId: s, dateStr: day })));
    for (const r of res) {
      if (r.status !== "fulfilled") continue;
      ok++;
      for (const e of r.value) if (e.slots.length) open.add(e.employeeCode);
    }
    if ([...all].every((c) => open.has(c))) break;
  }
  if (!ok) return null;
  openCache.set(unit.id, { at: Date.now(), key: days.join(), codes: open });
  return open;
}

/** Só para testes. */
export const _clearOpenAgendaCache = () => openCache.clear();

