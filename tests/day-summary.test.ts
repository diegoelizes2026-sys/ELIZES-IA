// "Hoje no AppBarber": respostas SIMULADAS apenas aqui, no formato da documentação oficial.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { saveIntegration } from "@/lib/integrations";
import { moneyToCents } from "@/lib/appbarber";
import { latestDaySummaries, refreshDaySummaries } from "@/lib/day-summary";
import { fixture, resetDb } from "./helpers";

type Call = { path: string; query: URLSearchParams };
let calls: Call[] = [];
let routes: Record<string, (c: Call) => { status: number; json: unknown; headers?: Record<string, string> }> = {};
const ok = (data: unknown) => () => ({ status: 200, json: { correlationId: "c", data } });

beforeEach(async () => {
  await resetDb();
  calls = []; routes = {};
  vi.stubGlobal("fetch", vi.fn(async (input: URL | string) => {
    const url = new URL(String(input));
    const c = { path: url.pathname, query: url.searchParams };
    calls.push(c);
    const r = routes[c.path];
    const out = r ? r(c) : { status: 404, json: { message: "rota não simulada" } };
    return new Response(JSON.stringify(out.json), { status: out.status, headers: (out as { headers?: Record<string, string> }).headers });
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const f = await fixture();
  await saveIntegration(f.organizationId, "APPBARBER", {}, { apiKey: "k" });
  await prisma.unit.update({ where: { id: f.unit.id }, data: { appbarberCode: 90 } });
  routes["/v1/establishment/cash"] = ok([{ cash_code: 10, cash_status: "Aberto", cash_balance: "350.00", cash_initial_value: "50.00", items: [] }]);
  routes["/v1/reports/financial"] = ok([{ month: "Dezembro/2026", balance: 280, inflows: { total: "1.250,90", total_net: "1200,00" }, outflows: { total: 20 } }]);
  routes["/v1/invoice"] = ok([{ invoice_code: 1, invoice_value: 40, error: 0 }, { invoice_code: 2, invoice_value: 65.5, error: 0 }]);
  routes["/v1/appointments/history"] = (c) => ok(c.query.get("status_type") === "2"
    ? [{ appointment_code: 1, employee_name: "Matheus", service_value: "45,00", client_phone: "5585999990001" }, { appointment_code: 2, employee_name: "William", service_value: 30, client_phone: "5585999990002" }, { appointment_code: 5, employee_name: "Matheus", service_value: "25,00", client_phone: "5585999990001" }]
    : [{ appointment_code: 3, employee_name: "Matheus" }, { appointment_code: 4, employee_name: "Davi" }])();
  routes["/v1/products"] = ok([{ item_code: 1, item_description: "Pomada" }, { item_code: 2, item_description: "Óleo" }]);
  return f;
}

describe("Hoje no AppBarber", () => {
  it("converte valores nos formatos da API", () => {
    expect(moneyToCents("16522,90")).toBe(1652290);
    expect(moneyToCents("1.250,90")).toBe(125090);
    expect(moneyToCents(16522.9)).toBe(1652290);
    expect(moneyToCents("100.00")).toBe(10000);
    expect(moneyToCents(null)).toBeNull();
  });

  it("busca caixa, faturado, comandas, profissionais e produtos e salva o resumo", async () => {
    const f = await setup();
    await refreshDaySummaries(f.organizationId, null);
    const s = (await latestDaySummaries(f.organizationId, [f.unit.id])).get(f.unit.id)!;
    expect(s.cash).toEqual({ ok: true, value: { registers: 1, open: 1, balanceCents: 35000, initialCents: 5000 } });
    expect(s.billed).toEqual({ ok: true, value: { grossCents: 125090, netCents: 120000, outflowCents: 2000 } });
    expect(s.openInvoices).toEqual({ ok: true, value: { count: 2, totalCents: 10550 } });
    expect(s.professionals).toEqual({ ok: true, value: {
      names: ["Davi", "Matheus", "William"], scheduled: 2, done: 3, doneValueCents: 10000, clients: 2,
      perProfessional: [
        { name: "Matheus", done: 2, scheduled: 1, valueCents: 7000, clients: 1 },
        { name: "Davi", done: 0, scheduled: 1, valueCents: 0, clients: 0 },
        { name: "William", done: 1, scheduled: 0, valueCents: 3000, clients: 1 },
      ],
    } });
    expect(s.products).toEqual({ ok: true, value: { count: 2 } });
    // Só GETs documentados, todos com o código do estabelecimento; comandas com período ISO do dia.
    expect(calls.every((c) => c.query.get("establishment_code") === "90")).toBe(true);
    const inv = calls.find((c) => c.path === "/v1/invoice")!;
    expect(inv.query.get("start_date")).toMatch(/^\d{4}-\d{2}-\d{2}T03:00:00Z$/);
  });

  it("um item com erro não esconde os demais e não inventa número", async () => {
    const f = await setup();
    routes["/v1/establishment/cash"] = () => ({ status: 422, json: { message: "Caixa não encontrado" } });
    await refreshDaySummaries(f.organizationId, null);
    const s = (await latestDaySummaries(f.organizationId, [f.unit.id])).get(f.unit.id)!;
    expect(s.cash.ok).toBe(false);
    expect(s.billed.ok).toBe(true);
  });

  it("guarda RayID, correlationId, horário e resposta das chamadas com erro, sem a chave", async () => {
    const f = await setup();
    routes["/v1/products"] = () => ({ status: 403, json: { correlationId: "corr-403", message: "Forbidden", echo: "k" }, headers: { "cf-ray": "abc123-GRU" } });
    await refreshDaySummaries(f.organizationId, null);
    const s = (await latestDaySummaries(f.organizationId, [f.unit.id])).get(f.unit.id)!;
    expect(s.products.ok).toBe(false);
    const d = !s.products.ok ? s.products.diag! : null;
    expect(d).toMatchObject({ path: "/v1/products", status: 403, rayId: "abc123-GRU", correlationId: "corr-403" });
    expect(Date.parse(d!.at)).not.toBeNaN();
    expect(d!.body).toContain("Forbidden");
    expect(d!.body).not.toContain('"k"');
    expect("egressIp" in s).toBe(true);
  });

  it("identifica bloqueio da ponte (VPS) com Endpoint not allowed, sem culpar o AppBarber", async () => {
    const f = await setup();
    vi.stubEnv("APPBARBER_BRIDGE_URL", "https://ponte.exemplo.test");
    vi.stubEnv("APPBARBER_BRIDGE_TOKEN", "t");
    routes["/proxy"] = () => ({ status: 403, json: { error: "Endpoint not allowed" } });
    try {
      await refreshDaySummaries(f.organizationId, null);
      const s = (await latestDaySummaries(f.organizationId, [f.unit.id])).get(f.unit.id)!;
      expect(!s.billed.ok && s.billed.error).toMatch(/Ponte \(VPS\).*\/v1\/reports\/financial.*não chegou ao AppBarber/);
      expect(!s.billed.ok && s.billed.diag?.errorCode).toBe("BRIDGE_ENDPOINT_NOT_ALLOWED");
    } finally { vi.unstubAllEnvs(); }
  });

  it("não consulta de novo antes de 2 minutos (cada requisição é cobrada)", async () => {
    const f = await setup();
    await refreshDaySummaries(f.organizationId, null);
    const n = calls.length;
    const msg = await refreshDaySummaries(f.organizationId, null);
    expect(calls.length).toBe(n);
    expect(msg).toMatch(/menos de 2 min/);
  });

  it("unidade sem código do AppBarber não é consultada", async () => {
    const f = await fixture();
    await saveIntegration(f.organizationId, "APPBARBER", {}, { apiKey: "k" });
    await expect(refreshDaySummaries(f.organizationId, null)).rejects.toThrow(/código do AppBarber/);
    expect(calls).toHaveLength(0);
  });
});
