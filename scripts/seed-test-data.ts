// Dados FICTÍCIOS apenas para ambiente de testes/homologação. Todos marcados com [TESTE] e isTest=true
// (o sistema nunca envia WhatsApp para eles). Recusa rodar em produção.
import { PrismaClient } from "@prisma/client";
import { zonedToUtc, todayStr, addDaysStr } from "../src/lib/time";

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") throw new Error("Proibido gerar dados fictícios em produção.");
  if (process.argv[2] !== "--confirmo-ambiente-de-teste") {
    console.log("Uso: npm run db:seed-test -- --confirmo-ambiente-de-teste");
    process.exit(1);
  }
  const org = await prisma.organization.findFirstOrThrow({ where: { slug: "seu-elizes" } });
  const unit = await prisma.unit.findFirstOrThrow({ where: { organizationId: org.id, slug: "centro-aquiraz" } });
  const pros = await prisma.professional.findMany({ where: { unitId: unit.id, active: true } });
  let service = await prisma.service.findFirst({ where: { unitId: unit.id, name: "[TESTE] Corte" } });
  service ??= await prisma.service.create({ data: { unitId: unit.id, name: "[TESTE] Corte", durationMin: 30, priceCents: 4000 } });
  const today = todayStr();
  const names = ["Carlos", "Rafael", "Bruno", "Thiago", "Lucas", "Diego", "Felipe", "André", "Marcos", "Paulo", "Igor", "Vitor"];
  let i = 0;
  for (const name of names) {
    i++;
    const phone = `55859990${String(1000 + i).padStart(5, "0")}`;
    const c = await prisma.client.upsert({
      where: { organizationId_phone: { organizationId: org.id, phone } },
      create: { organizationId: org.id, unitId: unit.id, name: `[TESTE] ${name}`, phone, isTest: true, consentWhatsapp: i % 3 !== 0, consentSource: "teste" },
      update: {},
    });
    const daysAgo = [10, 18, 35, 50, 70, 100, 160, 200, 25, 40, 95, 180][i - 1];
    const pro = pros[i % Math.max(pros.length, 1)];
    for (let v = 0; v < (i % 4) + 1; v++) {
      await prisma.visit.create({
        data: { unitId: unit.id, clientId: c.id, professionalId: pro?.id ?? null, serviceName: service.name, amountCents: service.priceCents,
          performedAt: zonedToUtc(addDaysStr(today, -(daysAgo + v * 30)), 10 * 60), source: "TESTE" },
      });
    }
  }
  console.log(`Gerados ${names.length} clientes [TESTE] com histórico em ${unit.name}.`);
}
main().finally(() => prisma.$disconnect());
