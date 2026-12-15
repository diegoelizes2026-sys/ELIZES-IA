import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const pending = await prisma.job.count({ where: { status: "PENDENTE", runAt: { lt: new Date(Date.now() - 5 * 60000) } } });
    return NextResponse.json({ ok: true, db: "ok", delayedJobs: pending });
  } catch {
    return NextResponse.json({ ok: false, db: "erro" }, { status: 503 });
  }
}
