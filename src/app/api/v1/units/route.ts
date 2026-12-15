import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { authenticateApiKey } from "@/lib/apikeys";
import { api } from "../_util";

export async function GET(req: NextRequest) {
  return api(async () => {
    const key = await authenticateApiKey(req, "agenda:read");
    return prisma.unit.findMany({ where: { organizationId: key.organizationId }, select: { id: true, name: true, kind: true, address: true, timezone: true, enabled: true }, orderBy: { name: "asc" } });
  });
}
