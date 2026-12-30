import { describe, it, expect } from "vitest";
import { renderWelcome, isOnlyGreeting } from "@/lib/ai/assistant";
describe("boas-vindas", () => {
  const tz = "America/Fortaleza";
  it("saudação pelo horário", () => {
    const w = "Bom dia! Boa tarde! Boa noite! 😊\n\nSeja bem-vindo!";
    expect(renderWelcome(w, tz, new Date("2026-12-30T12:00:00Z"))).toBe("Bom dia! 😊\n\nSeja bem-vindo!"); // 9h
    expect(renderWelcome(w, tz, new Date("2026-12-30T17:00:00Z"))).toBe("Boa tarde! 😊\n\nSeja bem-vindo!"); // 14h
    expect(renderWelcome("{saudacao}! Oi", tz, new Date("2026-12-30T23:30:00Z"))).toBe("Boa noite! Oi"); // 20h30
  });
  it("só cumprimento", () => {
    expect(isOnlyGreeting("Oi")).toBe(true); expect(isOnlyGreeting("bom dia, tudo bem?")).toBe(true); expect(isOnlyGreeting("Olá!!")).toBe(true);
    expect(isOnlyGreeting("oi quero cortar amanhã")).toBe(false);
  });
});
