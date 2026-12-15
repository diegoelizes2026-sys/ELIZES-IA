import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { authenticateApiKey } from "@/lib/apikeys";
import { normalizePhone, phoneVariants } from "@/lib/phone";
import { audit } from "@/lib/audit";
import { api, NotFound } from "../_util";

const pub = { id: true, name: true, phone: true, unitId: true, vip: true, consentWhatsapp: true, createdAt: true } as const;

export async function GET(req: NextRequest) {
  return api(async () => {
    const key = await authenticateApiKey(req, "clients:read");
    const phone = normalizePhone(req.nextUrl.searchParams.get("phone") ?? "");
    if (!phone) throw new NotFound("Informe ?phone= com DDD.");
    const c = await prisma.client.findFirst({ where: { organizationId: key.organizationId, phone: { in: phoneVariants(phone) } }, select: pub });
    if (!c) throw new NotFound("Cliente não encontrado.");
    return c;
  });
}

const body = z.object({ name: z.string().trim().min(2).max(120), phone: z.string(), unitId: z.string().uuid(), consentWhatsapp: z.boolean().default(false) });

export async function POST(req: NextRequest) {
  return api(async () => {
    const key = await authenticateApiKey(req, "clients:write");
    const b = body.parse(await req.json());
    const phone = normalizePhone(b.phone);
    if (!phone) throw new z.ZodError([{ code: "custom", path: ["phone"], message: "Telefone inválido" }]);
    if (!(await prisma.unit.findFirst({ where: { id: b.unitId, organizationId: key.organizationId } }))) throw new NotFound("Unidade não encontrada.");
    const c = await prisma.client.upsert({
      where: { organizationId_phone: { organizationId: key.organizationId, phone } },
      create: { organizationId: key.organizationId, name: b.name, phone, unitId: b.unitId, consentWhatsapp: b.consentWhatsapp, consentAt: b.consentWhatsapp ? new Date() : null, consentSource: "api" },
      update: {}, select: pub,
    });
    await audit({ type: "API", apiKeyId: key.id }, "cliente.cadastrar", "Client", c.id, { via: key.name }, b.unitId);
    return c;
  });
}
