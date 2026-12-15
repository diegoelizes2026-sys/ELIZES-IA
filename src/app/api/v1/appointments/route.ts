import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { authenticateApiKey } from "@/lib/apikeys";
import { createAppointment } from "@/lib/booking";
import { api, NotFound } from "../_util";

const sel = { id: true, unitId: true, clientId: true, professionalId: true, serviceId: true, startsAt: true, endsAt: true, status: true, source: true, estimatedCents: true } as const;

export async function GET(req: NextRequest) {
  return api(async () => {
    const key = await authenticateApiKey(req, "agenda:read");
    const p = z.object({ unitId: z.string().uuid().optional(), from: z.string().datetime(), to: z.string().datetime() }).parse(Object.fromEntries(req.nextUrl.searchParams));
    const from = new Date(p.from), to = new Date(p.to);
    if (to.getTime() - from.getTime() > 31 * 86400000) throw new z.ZodError([{ code: "custom", path: ["to"], message: "Intervalo máximo de 31 dias" }]);
    return prisma.appointment.findMany({ where: { unit: { organizationId: key.organizationId }, ...(p.unitId ? { unitId: p.unitId } : {}), startsAt: { gte: from, lt: to } }, select: sel, orderBy: { startsAt: "asc" } });
  });
}

const body = z.object({ unitId: z.string().uuid(), clientId: z.string().uuid(), professionalId: z.string().uuid(), serviceId: z.string().uuid(), startsAt: z.string().datetime(), notes: z.string().max(500).optional() });

export async function POST(req: NextRequest) {
  return api(async () => {
    const key = await authenticateApiKey(req, "agenda:write");
    const b = body.parse(await req.json());
    const [unit, client] = await Promise.all([
      prisma.unit.findFirst({ where: { id: b.unitId, organizationId: key.organizationId } }),
      prisma.client.findFirst({ where: { id: b.clientId, organizationId: key.organizationId } }),
    ]);
    if (!unit || !client) throw new NotFound("Unidade ou cliente não encontrado.");
    // Mesmas validações do painel e da IA: jornada, folga, almoço, duração e conflito (restrição no banco).
    const a = await createAppointment({ ...b, startsAt: new Date(b.startsAt), source: "API", actor: { type: "API", apiKeyId: key.id }, notes: b.notes ?? null });
    return prisma.appointment.findUniqueOrThrow({ where: { id: a.id }, select: sel });
  });
}
