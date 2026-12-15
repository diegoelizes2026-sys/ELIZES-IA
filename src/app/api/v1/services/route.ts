import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { authenticateApiKey } from "@/lib/apikeys";
import { api } from "../_util";

export async function GET(req: NextRequest) {
  return api(async () => {
    const key = await authenticateApiKey(req, "agenda:read");
    const unitId = req.nextUrl.searchParams.get("unitId");
    return prisma.service.findMany({
      where: { active: true, unit: { organizationId: key.organizationId }, ...(unitId ? { unitId } : {}) },
      select: { id: true, unitId: true, name: true, durationMin: true, priceCents: true }, orderBy: { name: "asc" },
    });
  });
}
