// Agendador: chame a cada minuto (cron do servidor/hospedagem) com Authorization: Bearer $CRON_SECRET.
import { NextResponse, type NextRequest } from "next/server";
import { tick } from "@/lib/worker";
import { timingSafeEqualStr } from "@/lib/crypto";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const h = req.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqualStr(h, `Bearer ${secret}`)) return new NextResponse("Unauthorized", { status: 401 });
  const r = await tick();
  return NextResponse.json({ ok: true, jobs: r });
}
export const GET = POST;
