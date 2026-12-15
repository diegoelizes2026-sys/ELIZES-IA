import { describe, expect, it } from "vitest";
import { computeSlots, validateSlot } from "@/lib/availability";
import { zonedToUtc, minToHHMM, zonedParts, hhmmToMin } from "@/lib/time";
import { normalizePhone, phoneVariants } from "@/lib/phone";
import { isOptOutMessage, renderTemplate } from "@/lib/whatsapp";
import { segmentOf, returnPotential } from "@/lib/crm";
import { isDue } from "@/lib/automations";

const TZ = "America/Fortaleza";
const toUtc = (d: string, m: number) => zonedToUtc(d, m, TZ);
const schedule = { startMin: 540, endMin: 1080, breakStartMin: 720, breakEndMin: 780 };
const hhmm = (d: Date) => minToHHMM(zonedParts(d, TZ).minutes);

describe("motor de disponibilidade (funções puras)", () => {
  it("respeita horário de almoço e fim do expediente", () => {
    const slots = computeSlots({ dateStr: "2027-03-10", schedule, durationMin: 30, stepMin: 30, busy: [], toUtc }).map(hhmm);
    expect(slots).toContain("09:00");
    expect(slots).toContain("11:30");
    expect(slots).not.toContain("12:00");
    expect(slots).not.toContain("12:30");
    expect(slots).toContain("13:00");
    expect(slots).toContain("17:30");
    expect(slots).not.toContain("18:00");
  });

  it("serviço longo não invade o almoço nem passa do fim", () => {
    const slots = computeSlots({ dateStr: "2027-03-10", schedule, durationMin: 60, stepMin: 30, busy: [], toUtc }).map(hhmm);
    expect(slots).toContain("11:00");
    expect(slots).not.toContain("11:30");
    expect(slots).toContain("17:00");
    expect(slots).not.toContain("17:30");
  });

  it("sem jornada no dia = folga, nenhum horário", () => {
    expect(computeSlots({ dateStr: "2027-03-15", schedule: null, durationMin: 30, stepMin: 30, busy: [], toUtc })).toEqual([]);
  });

  it("não oferece horário ocupado nem passado", () => {
    const busy = [{ start: toUtc("2027-03-10", 600), end: toUtc("2027-03-10", 630) }];
    const slots = computeSlots({ dateStr: "2027-03-10", schedule, durationMin: 30, stepMin: 30, busy, toUtc, notBefore: toUtc("2027-03-10", 570) }).map(hhmm);
    expect(slots).not.toContain("09:00");
    expect(slots).not.toContain("10:00");
    expect(slots).toContain("10:30");
  });

  it("validação explica o motivo", () => {
    const base = { dateStr: "2027-03-10", durationMin: 30, schedule, busy: [], toUtc, now: toUtc("2027-03-09", 0) };
    expect(validateSlot({ ...base, startMin: 735 })).toMatchObject({ ok: false, reason: expect.stringContaining("almoço") });
    expect(validateSlot({ ...base, startMin: 1070 })).toMatchObject({ ok: false, reason: expect.stringContaining("Fora") });
    expect(validateSlot({ ...base, schedule: null, startMin: 600 })).toMatchObject({ ok: false, reason: expect.stringContaining("folga") });
    expect(validateSlot({ ...base, startMin: 600 })).toEqual({ ok: true });
  });
});

describe("utilitários", () => {
  it("fuso de Fortaleza (UTC-3)", () => {
    expect(zonedToUtc("2027-03-10", 540, TZ).toISOString()).toBe("2027-03-10T12:00:00.000Z");
    expect(hhmmToMin("09:30")).toBe(570);
  });
  it("normaliza telefones brasileiros", () => {
    expect(normalizePhone("(85) 99999-0001")).toBe("5585999990001");
    expect(normalizePhone("+55 85 9999-0001")).toBe("558599990001");
    expect(normalizePhone("123")).toBeNull();
    expect(phoneVariants("5585999990001")).toContain("558599990001");
  });
  it("reconhece pedidos de descadastramento", () => {
    expect(isOptOutMessage("SAIR")).toBe(true);
    expect(isOptOutMessage("parar")).toBe(true);
    expect(isOptOutMessage("não quero mais receber mensagens")).toBe(true);
    expect(isOptOutMessage("quero agendar sábado")).toBe(false);
  });
  it("preenche variáveis", () => {
    expect(renderTemplate("Olá, {{nome}}! {{ data }}", { nome: "Ana", data: "10/03" })).toBe("Olá, Ana! 10/03");
  });
  it("segmentos de inatividade", () => {
    expect(segmentOf(14)).toBeNull();
    expect(segmentOf(15)?.key).toBe("15");
    expect(segmentOf(44)?.key).toBe("30");
    expect(segmentOf(149)?.key).toBe("90");
    expect(segmentOf(400)?.key).toBe("150");
    expect(returnPotential({ visits: 10, totalCents: 100000, daysInactive: 40, vip: true, consent: true })).toBeGreaterThan(
      returnPotential({ visits: 1, totalCents: 3000, daysInactive: 200, vip: false, consent: false }),
    );
  });
  it("agenda de automações", () => {
    const now = zonedToUtc("2027-03-10", 600, TZ); // 10:00
    expect(isDue({ active: true, runAtTime: "09:00", frequency: "DIARIA", lastRunAt: null }, TZ, now)).toBe(true);
    expect(isDue({ active: true, runAtTime: "11:00", frequency: "DIARIA", lastRunAt: null }, TZ, now)).toBe(false);
    expect(isDue({ active: true, runAtTime: "09:00", frequency: "DIARIA", lastRunAt: zonedToUtc("2027-03-10", 545, TZ) }, TZ, now)).toBe(false);
    expect(isDue({ active: false, runAtTime: "09:00", frequency: "DIARIA", lastRunAt: null }, TZ, now)).toBe(false);
  });
});
