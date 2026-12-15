import { prisma } from "@/lib/db";
import { zonedToUtc } from "@/lib/time";
import { DEFAULT_AGENT_TOOLS } from "@/lib/agents";
import { saveIntegration } from "@/lib/integrations";
import { encryptJson } from "@/lib/crypto";

/** Configura WhatsApp (app secret/verify token) da empresa e um número na unidade. Token fictício; o envio é interceptado por fetch mock nos testes. */
export async function setupWhatsApp(organizationId: string, unitId: string, agentId?: string) {
  await saveIntegration(organizationId, "WHATSAPP", { graphVersion: "v21.0" }, { accessToken: "test-token", appSecret: "test-secret", verifyToken: "verify-me" });
  return prisma.whatsAppNumber.create({
    data: { organizationId, unitId, phoneNumberId: "1000000001", wabaId: "2000000001", label: "[TESTE] Número A", status: "CONECTADO", tokenEnc: encryptJson({ accessToken: "test-token" }), defaultAgentId: agentId ?? null },
  });
}

export const TZ = "America/Fortaleza";
/** "Agora" fixo dos testes: terça-feira 09/03/2027 09:00 em Fortaleza. */
export const NOW = zonedToUtc("2027-03-09", 9 * 60, TZ);
export const WED = "2027-03-10"; // quarta: trabalha 09–18, almoço 12–13
export const MON = "2027-03-15"; // segunda: folga semanal

export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
}

export async function fixture() {
  const org = await prisma.organization.create({ data: { name: "[TESTE] Empresa", slug: "teste" } });
  const organizationId = org.id;
  const unit = await prisma.unit.create({ data: { organizationId, name: "[TESTE] Unidade A", slug: "teste-a", enabled: true, timezone: TZ } });
  const other = await prisma.unit.create({ data: { organizationId, name: "[TESTE] Unidade B", slug: "teste-b", enabled: false, timezone: TZ } });
  const service = await prisma.service.create({ data: { unitId: unit.id, name: "[TESTE] Corte", durationMin: 30, priceCents: 4000 } });
  const longService = await prisma.service.create({ data: { unitId: unit.id, name: "[TESTE] Corte + Barba", durationMin: 60, priceCents: 7000 } });
  const pro = await prisma.professional.create({ data: { unitId: unit.id, name: "[TESTE] Barbeiro 1" } });
  const pro2 = await prisma.professional.create({ data: { unitId: unit.id, name: "[TESTE] Barbeiro 2" } });
  const otherPro = await prisma.professional.create({ data: { unitId: other.id, name: "[TESTE] Barbeiro B" } });
  for (const p of [pro, pro2, otherPro]) {
    for (const weekday of [2, 3, 4, 5, 6]) {
      await prisma.workSchedule.create({ data: { professionalId: p.id, weekday, startMin: 540, endMin: 1080, breakStartMin: 720, breakEndMin: 780 } });
    }
  }
  const client = await prisma.client.create({ data: { organizationId, unitId: unit.id, name: "[TESTE] João Silva", phone: "5585999990001", consentWhatsapp: true, isTest: true } });
  const client2 = await prisma.client.create({ data: { organizationId, unitId: unit.id, name: "[TESTE] Pedro Souza", phone: "5585999990002", isTest: true } });
  const agent = await prisma.agent.create({
    data: { organizationId, kind: "AGENDAMENTO", name: "[TESTE] Agente", active: true, tools: DEFAULT_AGENT_TOOLS.AGENDAMENTO },
  });
  // Número da unidade SEM token e sem integração configurada: qualquer envio deve resultar em "falhou".
  const number = await prisma.whatsAppNumber.create({ data: { organizationId, unitId: unit.id, phoneNumberId: "1000000009", wabaId: "2000000009", label: "[TESTE] Número sem token" } });
  return { org, organizationId, agent, number, unit, other, service, longService, pro, pro2, otherPro, client, client2 };
}

export const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return zonedToUtc(date, h * 60 + m, TZ);
};
