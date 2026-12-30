// Webhook oficial do WhatsApp Business Platform (Cloud API).
import { NextResponse, after, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { orgByVerifyToken, verifyWebhookSignature } from "@/lib/whatsapp";
import { processWebhookPayload, payloadNumberIds, payloadWabaIds, type WaPayload } from "@/lib/conversations";
import { logIntegration } from "@/lib/integrations";
import { registerHandlers } from "@/lib/worker";
import { runDueJobs } from "@/lib/jobs";

// A resposta da IA roda depois de responder à Meta (after), dentro deste limite (Fluid compute: até 300 s).
export const maxDuration = 300;

/** Handshake de verificação (hub.challenge). */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") !== "subscribe") return new NextResponse("Bad request", { status: 400 });
  const org = await orgByVerifyToken(p.get("hub.verify_token") ?? "");
  if (!org) {
    // Sem expor o token: registra só que a verificação foi recusada (aparece nos logs da Vercel).
    console.warn("[webhook whatsapp] verificação recusada: o token enviado não confere com nenhum token salvo em Integrações → WhatsApp");
    await logIntegration(null, "WHATSAPP", "warn", "Verificação do webhook recusada: token não confere");
    return new NextResponse("Forbidden", { status: 403 });
  }
  await logIntegration(org, "WHATSAPP", "info", "Webhook verificado pela Meta");
  return new NextResponse(p.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  let payload: WaPayload;
  try { payload = JSON.parse(raw); } catch { return new NextResponse("Bad request", { status: 400 }); }

  // Descobre a empresa pelo(s) número(s) do payload e valida a assinatura com o App Secret dela.
  // account_update chega identificado pela WABA (entry.id / waba_info), não pelo número.
  const numbers = await prisma.whatsAppNumber.findMany({
    where: { OR: [{ phoneNumberId: { in: payloadNumberIds(payload) } }, { wabaId: { in: payloadWabaIds(payload) } }] },
    select: { organizationId: true },
  });
  const orgs = [...new Set(numbers.map((n) => n.organizationId))];
  if (!orgs.length) return NextResponse.json({ ok: true, ignored: "número não cadastrado" }); // 200 para a Meta não reenviar indefinidamente
  const signature = req.headers.get("x-hub-signature-256");
  for (const org of orgs) {
    if (!(await verifyWebhookSignature(org, raw, signature))) {
      await logIntegration(org, "WHATSAPP", "error", "Webhook com assinatura inválida rejeitado");
      return new NextResponse("Invalid signature", { status: 401 });
    }
  }
  try {
    const stats = await processWebhookPayload(payload);
    // Responde rápido; a IA roda pela fila. Processa um pequeno lote agora para reduzir a latência.
    registerHandlers();
    // Resposta da IA logo após a mensagem, sem depender do agendador (/api/cron/tick).
    // Primeiro a IA; depois o lote normal (antes rodava solto e podia ser interrompido ao responder).
    const work = async () => {
      if (stats.messages) await runDueJobs(5, ["ai.reply"]).catch((e) => console.error("ai.reply", e));
      await runDueJobs(5).catch((e) => console.error("jobs", e));
    };
    try { after(work); } catch { void work(); } // fora de uma requisição do Next (ex.: testes) roda direto
    return NextResponse.json({ ok: true, ...stats });
  } catch (e) {
    for (const org of orgs) await logIntegration(org, "WHATSAPP", "error", "Falha ao processar webhook", { error: (e as Error).message });
    return new NextResponse("Error", { status: 500 }); // Meta reenvia; o processamento é idempotente
  }
}
