import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const pending = await prisma.job.count({ where: { status: "PENDENTE", runAt: { lt: new Date(Date.now() - 5 * 60000) } } });
    return NextResponse.json({ ok: true, db: "ok", delayedJobs: pending });
  } catch (e) {
    // Registra a causa só no log do servidor (sem expor detalhes na resposta).
    const err = e as { name?: string; code?: string; message?: string };
    console.error("[health] falha no banco:", err.name, err.code, (err.message ?? "").replace(/postgres(ql)?:\/\/[^\s]+/g, "[url]").slice(0, 500));
    return NextResponse.json({ ok: false, db: "erro" }, { status: 503 });
  }
}
