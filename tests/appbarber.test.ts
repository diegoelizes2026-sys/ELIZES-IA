// Testes da integração AppBarber. Respostas SIMULADAS apenas aqui, no formato da documentação
// oficial (OpenAPI "API AppBarber" 1.0.0). Em produção nada é simulado.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { saveIntegration } from "@/lib/integrations";
import { appBarber, AppBarberUnavailableError } from "@/lib/appbarber";
import { createAppointment, listAppBarberSlots, cancelAppointment, BookingError } from "@/lib/booking";
import { executeTool } from "@/lib/ai/tools";
import { at, fixture, NOW, resetDb, WED } from "./helpers";

type Call = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null; key: string | null };
let calls: Call[] = [];
let routes: Record<string, (c: Call) => { status: number; json: unknown }> = {};
const ok = (data: unknown, status = 200) => () => ({ status, json: { correlationId: "corr-1", data } });

beforeEach(async () => {
  await resetDb();
  calls = [];
  routes = {};
  vi.stubGlobal("fetch", vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const c: Call = { method: init?.method ?? "GET", path: url.pathname, query: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : null, key: (init?.headers as Record<string, string>)["X-API-Key"] ?? null };
    calls.push(c);
    const r = routes[`${c.method} ${c.path}`];
    const out = r ? r(c) : { status: 404, json: { error: "NOT_FOUND", message: "rota não simulada" } };
    return new Response(JSON.stringify(out.json), { status: out.status });
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const f = await fixture();
  await saveIntegration(f.organizationId, "APPBARBER", {}, { apiKey: "ab-chave-secreta" });
  await prisma.unit.update({ where: { id: f.unit.id }, data: { agendaSource: "APPBARBER", appbarberCode: 90, settings: { minLeadMin: 0, maxDaysAhead: 60 } } });
  routes["GET /v1/services"] = ok([
    { service_code: 101, service_description: "Corte Masculino", service_interval: 30, service_value: "45.00", service_charge_type: "Igual a", item_type: 1, service_image: "https://s3-sa-east-1.amazonaws.com/img-appbarber/corte.png" },
    { service_code: 102, service_description: "Barba", service_interval: 20, service_value: "25.00", service_charge_type: "Igual a", item_type: 1, service_image: "javascript:alert(1)" },
  ]);
  routes["GET /v1/professional-list"] = ok([
    { employee_code: 42, employee_name: "Matheus Lima", employee_nickname: "1 - Matheus", employee_image: "https://s3-sa-east-1.amazonaws.com/img-appbarber/matheus.png", error: 0 },
    { employee_code: 43, employee_name: "William Souza", employee_nickname: "William", employee_image: null, error: 0 },
  ]);
  routes["GET /v1/professionals"] = (c) => ok(c.query.get("service_code") === "101"
    ? [{ employee_code: 42, employee_name: "Matheus Lima" }, { employee_code: 43, employee_name: "William Souza", employee_image: "https://s3-sa-east-1.amazonaws.com/img-appbarber/william.png" }]
    : [{ employee_code: 43, employee_name: "William Souza" }])();
  return f;
}

describe("AppBarber — catálogo", () => {
  it("importa serviços, preços, profissionais e quem faz cada serviço, com a chave no cabeçalho X-API-Key", async () => {
    const f = await setup();
    const r = await appBarber.syncCatalog(f.organizationId, f.unit.id);
    expect(r).toMatchObject({ services: 2, professionals: 2, links: 3 });
    const corte = await prisma.service.findFirstOrThrow({ where: { unitId: f.unit.id, appbarberId: "101" }, include: { professionals: true } });
    expect(corte).toMatchObject({ name: "Corte Masculino", durationMin: 30, priceCents: 4500, active: true });
    expect(corte.professionals).toHaveLength(2);
    const matheus = await prisma.professional.findFirstOrThrow({ where: { appbarberId: "42" } });
    expect(matheus.name).toBe("Matheus"); // prefixo numérico "1 - " removido
    expect(calls.every((c) => c.key === "ab-chave-secreta" && c.query.get("establishment_code") === "90")).toBe(true);
    // Serviço removido no AppBarber fica inativo aqui.
    routes["GET /v1/services"] = ok([{ service_code: 101, service_description: "Corte Masculino", service_interval: 30, service_value: "50.00" }]);
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    expect((await prisma.service.findFirstOrThrow({ where: { appbarberId: "102" } })).active).toBe(false);
    expect((await prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } })).priceCents).toBe(5000);
  });
});

describe("AppBarber — horários e agendamento", () => {
  it("horários vêm do AppBarber em tempo real (nada inventado)", async () => {
    const f = await setup();
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    const svc = await prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } });
    routes["GET /v1/availability"] = ok([
      { employee_code: 42, employee_name: "Matheus Lima", appointment_number: 2, available: [{ scheduling_time: "09:00:00", scheduling_order: 1, scheduling_value: 45 }, { scheduling_time: "14:30:00", scheduling_order: 2, scheduling_value: 45 }] },
      { employee_code: 43, employee_name: "William Souza", appointment_number: 0, available: [] },
      { employee_code: 999, employee_name: "Desconhecido", available: [{ scheduling_time: "10:00:00" }] },
    ]);
    const slots = await listAppBarberSlots({ unitId: f.unit.id, serviceId: svc.id, dateStr: WED, now: NOW });
    expect(slots.map((s) => [s.professionalName, s.slots.map((x) => x.time)])).toEqual([["Matheus", ["09:00", "14:30"]], ["William", []]]);
    expect(slots[0].slots[1].startsAt).toBe(at(WED, "14:30").toISOString());
    const av = calls.find((c) => c.path === "/v1/availability")!;
    expect([av.query.get("start_date"), av.query.get("service_code")]).toEqual([WED, "101"]);
  });

  it("só grava o agendamento depois do sucesso do AppBarber, com código retornado", async () => {
    const f = await setup();
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    const [svc, pro] = await Promise.all([prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } }), prisma.professional.findFirstOrThrow({ where: { appbarberId: "42" } })]);
    routes["POST /v1/appointments"] = ok({ appointment_code: 98765, appointment_codes: [98765], scheduling_code: 98765, invoice_code: 54321, error: 0, error_code: null, result: null }, 201);
    const appt = await createAppointment({ unitId: f.unit.id, clientId: f.client.id, professionalId: pro.id, serviceId: svc.id, startsAt: at(WED, "14:30"), source: "IA", actor: { type: "IA" }, now: NOW });
    expect(appt.appbarberId).toBe("98765");
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({
      customer_phone: 5585999990001, customer_name: "[TESTE] João Silva", establishment_code: 90, start_date: `${WED} 14:30`,
      professionals: [{ professional_code: 42 }], services: [{ service_code: 101, duration: 30 }],
    });
  });

  it("totem: vários serviços no mesmo horário vão juntos no services[] e a foto do profissional é guardada", async () => {
    const f = await setup();
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    const [corte, barba, pro, william] = await Promise.all([
      prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } }), prisma.service.findFirstOrThrow({ where: { appbarberId: "102" } }),
      prisma.professional.findFirstOrThrow({ where: { appbarberId: "42" } }), prisma.professional.findFirstOrThrow({ where: { appbarberId: "43" } }),
    ]);
    expect(pro.photoUrl).toBe("https://s3-sa-east-1.amazonaws.com/img-appbarber/matheus.png");
    // William vem sem foto na lista geral, mas com foto na lista por serviço.
    expect(william.photoUrl).toBe("https://s3-sa-east-1.amazonaws.com/img-appbarber/william.png");
    expect(corte.imageUrl).toBe("https://s3-sa-east-1.amazonaws.com/img-appbarber/corte.png");
    expect(barba.imageUrl).toBeNull(); // só HTTPS
    routes["POST /v1/appointments"] = ok({ appointment_code: 777, appointment_codes: [777], error: 0 }, 201);
    const appt = await createAppointment({ unitId: f.unit.id, clientId: f.client.id, professionalId: william.id, serviceId: corte.id, extraServiceIds: [barba.id], startsAt: at(WED, "14:30"), source: "TOTEM", actor: { type: "SISTEMA" }, notes: "agendado no tablet", now: NOW });
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ services: [{ service_code: 101, duration: 30 }, { service_code: 102, duration: 20 }], observation: "Totem: agendado no tablet" });
    expect(appt.endsAt.getTime() - appt.startsAt.getTime()).toBe(50 * 60000);
    expect(appt.estimatedCents).toBe(7000);
  });

  it("cópia antiga no mesmo horário (cancelada direto no AppBarber) não impede gravar o novo agendamento", async () => {
    const f = await setup();
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    const [svc, pro] = await Promise.all([prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } }), prisma.professional.findFirstOrThrow({ where: { appbarberId: "42" } })]);
    const old = await prisma.appointment.create({ data: { unitId: f.unit.id, clientId: f.client2.id, professionalId: pro.id, serviceId: svc.id, startsAt: at(WED, "14:30"), endsAt: at(WED, "15:00"), estimatedCents: 4500, source: "TOTEM", appbarberId: "555" } });
    routes["POST /v1/appointments"] = ok({ appointment_code: 778, appointment_codes: [778], error: 0 }, 201);
    const appt = await createAppointment({ unitId: f.unit.id, clientId: f.client.id, professionalId: pro.id, serviceId: svc.id, startsAt: at(WED, "14:30"), source: "TOTEM", actor: { type: "SISTEMA" }, now: NOW });
    expect(appt.appbarberId).toBe("778");
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: old.id } })).status).toBe("CANCELADO");
  });

  it("choque de horário (422, errorCode 2xxxx): nada é gravado e a IA não confirma", async () => {
    const f = await setup();
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    const [svc, pro] = await Promise.all([prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } }), prisma.professional.findFirstOrThrow({ where: { appbarberId: "42" } })]);
    routes["POST /v1/appointments"] = () => ({ status: 422, json: { error: "BUSINESS_ERROR", message: "Ocorreu um Choque de Horário entre outro Agendamento ou Jornada de Trabalho.", errorCode: 20022, correlationId: "c" } });
    const err = await createAppointment({ unitId: f.unit.id, clientId: f.client.id, professionalId: pro.id, serviceId: svc.id, startsAt: at(WED, "14:30"), source: "IA", actor: { type: "IA" }, now: NOW }).catch((e) => e);
    expect(err).toBeInstanceOf(BookingError);
    expect(err.code).toBe("SLOT_UNAVAILABLE");
    expect(err.message).toMatch(/Choque de Horário/);
    expect(await prisma.appointment.count()).toBe(0);
  });

  it("chave sem saldo / IP não liberado (403): IA transfere para a recepção", async () => {
    const f = await setup();
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    const svc = await prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } });
    routes["GET /v1/availability"] = () => ({ status: 403, json: { error: "FORBIDDEN", message: "API Key inativa" } });
    const conv = await prisma.conversation.create({ data: { organizationId: f.organizationId, channelKey: "x:1", phone: f.client.phone, clientId: f.client.id, unitId: f.unit.id } });
    const r = await executeTool("consultar_horarios", { unidade_id: f.unit.id, servico_id: svc.id, data: WED }, { organizationId: f.organizationId, conversationId: conv.id, clientId: f.client.id, phone: f.client.phone, now: NOW } as never);
    expect(r.ok).toBe(false);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })).status).toBe("AGUARDANDO_HUMANO");
  });

  it("cancelamento: a API não oferece; o sistema não finge e detecta cancelamentos feitos no AppBarber", async () => {
    const f = await setup();
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    const [svc, pro] = await Promise.all([prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } }), prisma.professional.findFirstOrThrow({ where: { appbarberId: "42" } })]);
    routes["POST /v1/appointments"] = ok({ appointment_codes: [555], error: 0 }, 201);
    const appt = await createAppointment({ unitId: f.unit.id, clientId: f.client.id, professionalId: pro.id, serviceId: svc.id, startsAt: at(WED, "14:30"), source: "PAINEL", actor: { type: "IA" }, now: NOW });
    await expect(cancelAppointment(appt.id, "teste", { type: "IA" })).rejects.toThrow(AppBarberUnavailableError);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).status).toBe("AGENDADO");

    routes["GET /v1/appointments/history"] = (c) => ok(c.query.get("status_type") === "3" ? [{ appointment_code: 555, scheduling_status: "Cancelado" }] : [])();
    expect(await appBarber.syncCancellations(f.organizationId, f.unit.id)).toBe(1);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).status).toBe("CANCELADO");
  });

  it("emojis são removidos dos campos de texto (a API recusa caracteres de 4 bytes)", async () => {
    const f = await setup();
    await appBarber.syncCatalog(f.organizationId, f.unit.id);
    await prisma.client.update({ where: { id: f.client.id }, data: { name: "João 💈 Silva" } });
    const [svc, pro] = await Promise.all([prisma.service.findFirstOrThrow({ where: { appbarberId: "101" } }), prisma.professional.findFirstOrThrow({ where: { appbarberId: "42" } })]);
    routes["POST /v1/appointments"] = ok({ appointment_codes: [1], error: 0 }, 201);
    await createAppointment({ unitId: f.unit.id, clientId: f.client.id, professionalId: pro.id, serviceId: svc.id, startsAt: at(WED, "10:00"), source: "PAINEL", actor: { type: "IA" }, now: NOW });
    expect(calls.find((c) => c.method === "POST")!.body!.customer_name).toBe("João Silva");
  });
});
