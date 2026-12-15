import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { authenticateApiKey } from "@/lib/apikeys";
import { listAvailableSlots } from "@/lib/booking";
import { api, NotFound } from "../_util";

const q = z.object({ unitId: z.string().uuid(), serviceId: z.string().uuid(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), professionalId: z.string().uuid().optional() });

export async function GET(req: NextRequest) {
  return api(async () => {
    const key = await authenticateApiKey(req, "agenda:read");
    const p = q.parse(Object.fromEntries(req.nextUrl.searchParams));
    if (!(await prisma.unit.findFirst({ where: { id: p.unitId, organizationId: key.organizationId } }))) throw new NotFound("Unidade não encontrada.");
    return listAvailableSlots({ unitId: p.unitId, serviceId: p.serviceId, dateStr: p.date, professionalId: p.professionalId });
  });
}
