import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { authenticateApiKey } from "@/lib/apikeys";
import { cancelAppointment } from "@/lib/booking";
import { api, NotFound } from "../../_util";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return api(async () => {
    const key = await authenticateApiKey(req, "agenda:write");
    const { id } = await params;
    const a = await prisma.appointment.findFirst({ where: { id, unit: { organizationId: key.organizationId } } });
    if (!a) throw new NotFound("Agendamento não encontrado.");
    const reason = z.string().max(300).default("Cancelado via API").parse(req.nextUrl.searchParams.get("motivo") ?? undefined);
    const r = await cancelAppointment(a.id, reason, { type: "API", apiKeyId: key.id });
    return { id: r.id, status: r.status };
  });
}
