// Totem: respostas do AppBarber e do Mercado Pago SIMULADAS apenas aqui, no formato das documentações oficiais.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { saveIntegration } from "@/lib/integrations";
import { interpretOrder, type MpOrder } from "@/lib/mercadopago";
import {
  samePhone, parseKioskPhone, groupAppointments, openInvoices, pairDevice, createPairingCode, deviceFromToken,
  lookupClient, checkIn, openAgendaProfessionals, _clearOpenAgendaCache, requestCancellation, startPayment, refreshPayment, retryCloseInvoice,
} from "@/lib/totem";
import { todayStr, addDaysStr } from "@/lib/time";
import { fixture, resetDb } from "./helpers";

type Call = { method: string; host: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null; headers: Record<string, string> };
let calls: Call[] = [];
let routes: Record<string, (c: Call) => { status: number; json: unknown }> = {};
const ab = (data: unknown) => () => ({ status: 200, json: { correlationId: "c", data } });

beforeEach(async () => {
  await resetDb();
  calls = []; routes = {};
  vi.stubGlobal("fetch", vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const c: Call = {
      method: init?.method ?? "GET", host: url.host, path: url.pathname, query: url.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : null, headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(c);
    const r = routes[`${c.method} ${c.path}`] ?? routes[c.path];
    const out = r ? r(c) : { status: 404, json: { message: "rota não simulada" } };
    return new Response(JSON.stringify(out.json), { status: out.status });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const PHONE = "85999990001";
const TODAY_BR = () => todayStr("America/Fortaleza").split("-").reverse().join("/");

async function setup() {
  const f = await fixture();
  await saveIntegration(f.organizationId, "APPBARBER", {}, { apiKey: "k" });
  await saveIntegration(f.organizationId, "MERCADOPAGO", {}, { accessToken: "APP_USR-teste" });
  await prisma.unit.update({
    where: { id: f.unit.id },
    data: { appbarberCode: 90, settings: { totem: { terminalId: "NEWLAND_N950__SBX0000001", paymentTypes: { PIX: 5, CREDITO: 7, DEBITO: 8 } } } },
  });
  const device = await prisma.totemDevice.create({ data: { organizationId: f.organizationId, unitId: f.unit.id, name: "[TESTE] Tablet" } });
  const code = await createPairingCode(device.id);
  const { token } = await pairDevice(code);
  const ctx = (await deviceFromToken(token))!;
  routes["/v1/appointments/history"] = ab([
    { appointment_code: 501, client_name: "JOÃO silva", client_phone: "5585999990001", employee_name: "Matheus", service_description: "Corte", service_value: "45,00", scheduling_start: `${TODAY_BR()} 15:00` },
    { appointment_code: 501, client_name: "JOÃO silva", client_phone: "5585999990001", employee_name: "Matheus", service_description: "Barba", service_value: "30,00", scheduling_start: `${TODAY_BR()} 15:00` },
    { appointment_code: 777, client_name: "Outro", client_phone: "5585911112222", employee_name: "Davi", service_description: "Corte", service_value: 40, scheduling_start: `${TODAY_BR()} 16:00` },
  ]);
  routes["/v1/invoice/search"] = (c) => ab(c.query.get("customer_phone") !== PHONE ? [] : [
    { invoice_code: 9001, invoice_status: "ABERTA", total_value: "75.00", client_name: "João", items: [{ item_description: "Corte", item_quantity: 1, item_value: 45 }, { item_description: "Barba", item_quantity: 1, item_value: 30 }], error: 0 },
    { invoice_code: 9000, invoice_status: "FINALIZADA", total_value: "50.00", error: 0 },
  ])();
  routes["GET /v1/invoice/9001"] = ab({ invoice_code: 9001, invoice_value: 75, invoice_payed_value: 0, person_name: "João Silva" });
  routes["PUT /v1/invoice/9001"] = ab({ error: 0, result: "Comanda atualizada com sucesso" });
  routes["PUT /v1/appointments/501/status"] = ab({ error: 0, result: "Status atualizado com sucesso" });
  return { ...f, ctx, token };
}

function mpOrder(status: string, extra: Partial<MpOrder> = {}, ref?: string): MpOrder {
  return { id: "ORD01", type: "point", external_reference: ref ?? "x", status, transactions: { payments: [{ id: "PAY01", amount: "75.00", paid_amount: "75.00", status: status === "processed" ? "processed" : status, status_detail: "accredited" }] }, ...extra };
}

describe("regras puras", () => {
  it("telefone: aceita com ou sem 55 e tolera 9º dígito ausente", () => {
    expect(parseKioskPhone("(85) 99999-0001")).toBe(PHONE);
    expect(parseKioskPhone("5585999990001")).toBe(PHONE);
    expect(() => parseKioskPhone("123")).toThrow(/DDD/);
    expect(samePhone("5585999990001", "85999990001")).toBe(true);
    expect(samePhone("558599990001", "85999990001")).toBe(true);
    expect(samePhone("5585999990001", "5585999990002")).toBe(false);
    expect(samePhone("5511999990001", "5585999990001")).toBe(false);
  });

  it("junta serviços do mesmo agendamento e filtra pelo telefone", () => {
    const today = todayStr("America/Fortaleza");
    const list = groupAppointments([
      { appointment_code: 1, client_phone: "5585999990001", service_description: "Corte", service_value: "45,00", employee_name: "M", scheduling_start: `${today.split("-").reverse().join("/")} 10:00` },
      { appointment_code: 1, client_phone: "5585999990001", service_description: "Barba", service_value: 30, employee_name: "M", scheduling_start: `${today.split("-").reverse().join("/")} 10:00` },
      { appointment_code: 2, client_phone: "5585900000000", service_description: "X", scheduling_start: "01/01/2027 10:00" },
    ], PHONE, today);
    expect(list).toEqual([{ code: "1", date: today, time: "10:00", professional: "M", service: "Corte + Barba", valueCents: 7500, today: true }]);
  });

  it("só comandas ABERTAS e com valor", () => {
    expect(openInvoices([
      { invoice_code: 1, invoice_status: "ABERTA", total_value: "10.00" },
      { invoice_code: 2, invoice_status: "FINALIZADA", total_value: "10.00" },
      { invoice_code: 3, invoice_status: "ABERTA", total_value: "0" },
    ]).map((i) => i.code)).toEqual(["1"]);
  });

  it("Mercado Pago: só aprova com processed + referência + valor iguais", () => {
    const exp = { externalReference: "ref1", amountCents: 7500 };
    expect(interpretOrder(mpOrder("processed", {}, "ref1"), exp).state).toBe("APROVADO");
    expect(interpretOrder(mpOrder("processed", {}, "outra"), exp).state).toBe("VERIFICAR");
    expect(interpretOrder(mpOrder("processed", { transactions: { payments: [{ paid_amount: "70.00", status: "processed" }] } }, "ref1"), exp).state).toBe("VERIFICAR");
    expect(interpretOrder(mpOrder("created", {}, "ref1"), exp).state).toBe("AGUARDANDO");
    expect(interpretOrder(mpOrder("at_terminal", {}, "ref1"), exp).state).toBe("AGUARDANDO");
    expect(interpretOrder(mpOrder("canceled", {}, "ref1"), exp).state).toBe("CANCELADO");
    expect(interpretOrder(mpOrder("expired", {}, "ref1"), exp).state).toBe("CANCELADO");
    expect(interpretOrder(mpOrder("failed", {}, "ref1"), exp).state).toBe("FALHOU");
    expect(interpretOrder(mpOrder("action_required", {}, "ref1"), exp).state).toBe("VERIFICAR");
    expect(interpretOrder(mpOrder("refunded", {}, "ref1"), exp).state).toBe("VERIFICAR");
  });
});

describe("totem com AppBarber e Mercado Pago", () => {
  it("ativação: código vale uma vez; tablet desativado perde o acesso", async () => {
    const f = await fixture();
    const d = await prisma.totemDevice.create({ data: { organizationId: f.organizationId, unitId: f.unit.id, name: "t" } });
    const code = await createPairingCode(d.id);
    const { token } = await pairDevice(code.toLowerCase().replace(/(.{5})/, "$1-"));
    expect(await deviceFromToken(token)).not.toBeNull();
    await expect(pairDevice(code)).rejects.toThrow(/inválido ou vencido/);
    const row = await prisma.totemDevice.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.tokenHash).not.toContain(token);
    await prisma.totemDevice.update({ where: { id: d.id }, data: { active: false } });
    expect(await deviceFromToken(token)).toBeNull();
  });

  it("consulta: só os agendamentos e comandas do celular, com primeiro nome", async () => {
    const { ctx } = await setup();
    const r = await lookupClient(ctx, "85 99999-0001");
    expect(r.firstName).toBe("João");
    expect(r.appointments.map((a) => a.code)).toEqual(["501"]);
    expect(r.appointments[0]).toMatchObject({ service: "Corte + Barba", valueCents: 7500, today: true, checkedIn: false });
    expect(r.invoices).toEqual([expect.objectContaining({ code: "9001", totalCents: 7500 })]);
    const search = calls.find((c) => c.path === "/v1/invoice/search")!;
    expect(search.query.get("customer_phone")).toBe(PHONE);
    const hist = calls.find((c) => c.path === "/v1/appointments/history")!;
    expect(hist.query.get("end_date")).toBe(addDaysStr(todayStr("America/Fortaleza"), 30));
  });

  it("consulta: horário marcado pelo sistema aparece mesmo se o histórico do AppBarber não devolver", async () => {
    const f = await setup();
    routes["/v1/appointments/history"] = ab([]);
    const startsAt = new Date(Date.now() + 2 * 86400000);
    await prisma.appointment.create({ data: { unitId: f.unit.id, clientId: f.client.id, professionalId: f.pro.id, serviceId: f.service.id, startsAt, endsAt: new Date(startsAt.getTime() + 50 * 60000), estimatedCents: 7000, source: "TOTEM", appbarberId: "8888", notes: "agendado no tablet · Também: [TESTE] Barba" } });
    await prisma.appointment.create({ data: { unitId: f.unit.id, clientId: f.client.id, professionalId: f.pro.id, serviceId: f.service.id, startsAt: new Date(startsAt.getTime() + 3600000), endsAt: new Date(startsAt.getTime() + 5400000), estimatedCents: 4000, status: "CANCELADO", appbarberId: "8889" } });
    await prisma.appointment.create({ data: { unitId: f.unit.id, clientId: f.client2.id, professionalId: f.pro2.id, serviceId: f.service.id, startsAt, endsAt: new Date(startsAt.getTime() + 1800000), estimatedCents: 4000, appbarberId: "8890" } });
    const r = await lookupClient(f.ctx, PHONE);
    expect(r.appointments.map((a) => a.code)).toEqual(["8888"]);
    expect(r.appointments[0]).toMatchObject({ service: "[TESTE] Corte + [TESTE] Barba", professional: "[TESTE] Barbeiro 1", valueCents: 7000, today: false });
  });

  it("agenda aberta: só barbeiros com horário livre; para de consultar quando todos aparecem; falha mostra todos", async () => {
    const f = await setup();
    _clearOpenAgendaCache();
    const days = ["2027-01-04", "2027-01-05", "2027-01-06"];
    routes["/v1/availability"] = (c) => ab(c.query.get("start_date") === "2027-01-05"
      ? [{ employee_code: 42, available: [{ scheduling_time: "10:00" }] }, { employee_code: 43, available: [] }]
      : [{ employee_code: 42, available: [] }, { employee_code: 43, available: [] }])();
    const pros = [{ appbarberId: "42", serviceAbIds: ["101"] }, { appbarberId: "43", serviceAbIds: ["101", "102"] }, { appbarberId: "44", serviceAbIds: ["102"] }];
    const open = await openAgendaProfessionals(f.unit, pros, days);
    expect([...open!]).toEqual(["42"]);
    const asked = calls.filter((c) => c.path === "/v1/availability");
    expect(new Set(asked.map((c) => c.query.get("service_code")))).toEqual(new Set(["101", "102"]));
    expect(asked).toHaveLength(6); // 2 serviços × 3 dias (ninguém mais abriu)
    // cache de 5 min
    await openAgendaProfessionals(f.unit, pros, days);
    expect(calls.filter((c) => c.path === "/v1/availability")).toHaveLength(6);
    _clearOpenAgendaCache();
    routes["/v1/availability"] = () => ({ status: 400, json: { message: "erro" } });
    expect(await openAgendaProfessionals(f.unit, pros, days)).toBeNull();
  });

  it("formato real do AppBarber: código em scheduling_code; comanda achada pelo agendamento de hoje se a busca vier vazia", async () => {
    const f = await setup();
    routes["/v1/appointments/history"] = (c) => ab(c.query.get("status_type") === "1" ? [
      { scheduling_code: 9911, invoice_code: 9001, client_name: "João", client_phone: "5585999990001", employee_name: "Adonay", service_description: "Corte", service_value: "45.00", scheduling_start: `${TODAY_BR()} 19:00`, scheduling_status: "Agendado" },
    ] : [])();
    routes["/v1/invoice/search"] = ab([]);
    routes["GET /v1/invoice/9001"] = ab({ invoice_code: 9001, invoice_value: 45, invoice_payed_value: 0, person_name: "João" });
    const r = await lookupClient(f.ctx, PHONE);
    expect(r.appointments.map((a) => a.code)).toEqual(["9911"]);
    expect(r.invoices).toEqual([expect.objectContaining({ code: "9001", totalCents: 4500 })]);
    routes["GET /v1/invoice/9001"] = ab({ invoice_code: 9001, invoice_value: 45, invoice_payed_value: 45 });
    expect((await lookupClient(f.ctx, PHONE)).invoices).toEqual([]); // já paga
  });

  it("check-in: status 3 no AppBarber uma única vez; agendamento de outro celular é recusado", async () => {
    const { ctx } = await setup();
    await expect(checkIn(ctx, PHONE, "777")).rejects.toThrow(/não encontrado/);
    const r = await checkIn(ctx, PHONE, "501");
    expect(r.already).toBe(false);
    const put = calls.filter((c) => c.method === "PUT");
    expect(put).toHaveLength(1);
    expect(put[0]).toMatchObject({ path: "/v1/appointments/501/status", body: { establishment_code: 90, status_type: 3 } });
    expect((await checkIn(ctx, PHONE, "501")).already).toBe(true);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });

  it("check-in sem sucesso do AppBarber não é registrado", async () => {
    const { ctx } = await setup();
    routes["PUT /v1/appointments/501/status"] = ab({ error: 1, result: "Agendamento já finalizado" });
    await expect(checkIn(ctx, PHONE, "501")).rejects.toThrow(/não confirmou/);
    expect(await prisma.totemRequest.count({ where: { kind: "CHECKIN" } })).toBe(0);
  });

  it("cancelamento vira pedido para a recepção (a API não cancela)", async () => {
    const { ctx } = await setup();
    await requestCancellation(ctx, PHONE, "501", "João");
    await requestCancellation(ctx, PHONE, "501", "João");
    expect(await prisma.totemRequest.count({ where: { kind: "CANCELAMENTO", status: "PENDENTE" } })).toBe(1);
    expect(calls.some((c) => c.method !== "GET")).toBe(false);
  });

  it("pagamento: valor da comanda, cobrança na Point e comanda fechada só após aprovação consultada", async () => {
    const { ctx } = await setup();
    let mpStatus = "at_terminal";
    let created: Call | null = null;
    routes["POST /v1/orders"] = (c) => { created = c; return { status: 201, json: { id: "ORD01", type: "point", external_reference: (c.body as { external_reference: string }).external_reference, status: "created" } }; };
    routes["GET /v1/orders/ORD01"] = () => ({ status: 200, json: mpOrder(mpStatus, {}, (created!.body as { external_reference: string }).external_reference) });

    const s = await startPayment(ctx, PHONE, "9001", "DEBITO");
    expect(s.amountCents).toBe(7500);
    expect(created!.host).toBe("api.mercadopago.com");
    expect(created!.headers.Authorization).toBe("Bearer APP_USR-teste");
    expect(created!.headers["X-Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(created!.body).toMatchObject({
      type: "point", transactions: { payments: [{ amount: "75.00" }] },
      config: { point: { terminal_id: "NEWLAND_N950__SBX0000001", print_on_terminal: "no_ticket" }, payment_method: { default_type: "debit_card" } },
    });

    // Ainda na maquininha: nada de fechar comanda.
    let v = await refreshPayment(s.paymentId, ctx.id);
    expect(v.status).toBe("AGUARDANDO");
    expect(calls.some((c) => c.method === "PUT" && c.path === "/v1/invoice/9001")).toBe(false);

    // Segunda cobrança da mesma comanda é bloqueada enquanto a primeira está em andamento.
    await expect(startPayment(ctx, PHONE, "9001", "PIX")).rejects.toThrow(/em andamento/);

    mpStatus = "processed";
    v = await refreshPayment(s.paymentId, ctx.id);
    expect(v).toMatchObject({ status: "APROVADO", invoiceStatus: "FECHADA" });
    const put = calls.filter((c) => c.method === "PUT" && c.path === "/v1/invoice/9001");
    expect(put).toHaveLength(1);
    expect(put[0].body).toEqual({ establishment_code: 90, insert_cash: 1, payment_value: 75, payment_type_code: 8, installment_quantity: 1, periodicity: 30 });

    // Consultas seguintes não fecham de novo.
    await refreshPayment(s.paymentId, ctx.id);
    expect(calls.filter((c) => c.method === "PUT" && c.path === "/v1/invoice/9001")).toHaveLength(1);
    await expect(startPayment(ctx, PHONE, "9001", "PIX")).rejects.toThrow(/já foi paga/);
  });

  it("pagamento recusado não fecha comanda", async () => {
    const { ctx } = await setup();
    routes["POST /v1/orders"] = (c) => ({ status: 201, json: { id: "ORD01", external_reference: (c.body as { external_reference: string }).external_reference, status: "created" } });
    const s = await startPayment(ctx, PHONE, "9001", "CREDITO");
    const ref = (await prisma.totemPayment.findUniqueOrThrow({ where: { id: s.paymentId } })).externalReference;
    routes["GET /v1/orders/ORD01"] = () => ({ status: 200, json: mpOrder("failed", {}, ref) });
    expect((await refreshPayment(s.paymentId, ctx.id)).status).toBe("FALHOU");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("aprovado mas AppBarber recusa: fica ERRO para a recepção e pode tentar de novo", async () => {
    const { ctx } = await setup();
    routes["POST /v1/orders"] = (c) => ({ status: 201, json: { id: "ORD01", external_reference: (c.body as { external_reference: string }).external_reference, status: "created" } });
    const s = await startPayment(ctx, PHONE, "9001", "PIX");
    const ref = (await prisma.totemPayment.findUniqueOrThrow({ where: { id: s.paymentId } })).externalReference;
    routes["GET /v1/orders/ORD01"] = () => ({ status: 200, json: mpOrder("processed", {}, ref) });
    routes["PUT /v1/invoice/9001"] = () => ({ status: 422, json: { message: "Caixa fechado" } });
    const v = await refreshPayment(s.paymentId, ctx.id);
    expect(v).toMatchObject({ status: "APROVADO", invoiceStatus: "ERRO" });
    routes["PUT /v1/invoice/9001"] = ab({ error: 0, result: "Comanda atualizada com sucesso" });
    expect((await retryCloseInvoice(s.paymentId)).invoiceStatus).toBe("FECHADA");
  });

  it("não cobra comanda com pagamento parcial nem quando o valor mudou", async () => {
    const { ctx } = await setup();
    routes["GET /v1/invoice/9001"] = ab({ invoice_code: 9001, invoice_value: 75, invoice_payed_value: 20 });
    await expect(startPayment(ctx, PHONE, "9001", "PIX")).rejects.toThrow(/parcial/);
    routes["GET /v1/invoice/9001"] = ab({ invoice_code: 9001, invoice_value: 80, invoice_payed_value: 0 });
    await expect(startPayment(ctx, PHONE, "9001", "PIX")).rejects.toThrow(/mudou/);
    await expect(startPayment(ctx, "85911112222", "9001", "PIX")).rejects.toThrow(/não encontrada/);
    expect(calls.some((c) => c.host === "api.mercadopago.com")).toBe(false);
  });

  it("sem maquininha ou forma configurada, não cobra", async () => {
    const { ctx, unit } = await setup();
    await prisma.unit.update({ where: { id: unit.id }, data: { settings: { totem: { terminalId: "NEWLAND_N950__SBX0000001", paymentTypes: { PIX: 5 } } } } });
    const fresh = (await deviceFromToken((await setupToken(ctx.id))))!;
    await expect(startPayment(fresh, PHONE, "9001", "CREDITO")).rejects.toThrow(/ainda não foi ligado/);
  });
});

async function setupToken(deviceId: string) {
  const code = await createPairingCode(deviceId);
  return (await pairDevice(code)).token;
}
