// Callback do Cadastro incorporado (Embedded Signup) da Meta.
// O navegador envia apenas o código de uso único (5 min) e os IDs devolvidos pela janela da Meta;
// a troca pelo token, as validações e a gravação acontecem aqui, no servidor.
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertUser, canAccessUnit } from "@/lib/auth";
import { ForbiddenError } from "@/lib/permissions";
import { completeEmbeddedSignup, MetaError } from "@/lib/meta-signup";
import { logIntegration } from "@/lib/integrations";

export const dynamic = "force-dynamic";

const id = z.string().regex(/^\d{5,30}$/);
const Body = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("finish"),
    code: z.string().min(10).max(2048),
    unitId: z.string().uuid().nullable(),
    label: z.string().trim().max(60).optional(),
    coexistenceAuthorized: z.boolean(),
    session: z.object({
      event: z.string().max(80),
      phone_number_id: id.optional(),
      waba_id: id.optional(),
      messaging_account_ids: z.array(id).max(10).optional(),
      business_id: id.optional(),
      is_on_biz_app: z.boolean().optional(),
    }),
  }),
  z.object({
    kind: z.enum(["cancel", "error"]),
    detail: z.object({ current_step: z.string().max(120).optional(), error_message: z.string().max(500).optional(), error_code: z.union([z.string(), z.number()]).optional(), session_id: z.string().max(120).optional() }).partial(),
  }),
]);

function sameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  return !origin || origin === req.nextUrl.origin || origin === process.env.APP_URL;
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: "Origem não permitida." }, { status: 403 });
  let user;
  try { user = await assertUser("numbers.manage"); } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: e instanceof ForbiddenError ? 403 : 401 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Dados inválidos recebidos da janela da Meta." }, { status: 400 });
  const body = parsed.data;

  if (body.kind !== "finish") {
    // Cancelamento/erro dentro da janela da Meta: só registramos (nada foi alterado).
    await logIntegration(user.organizationId, "WHATSAPP", body.kind === "error" ? "error" : "info",
      body.kind === "error" ? "Cadastro incorporado: erro informado pela Meta" : "Cadastro incorporado cancelado pelo usuário", body.detail);
    return NextResponse.json({ ok: true });
  }
  if (body.unitId && !canAccessUnit(user, body.unitId)) return NextResponse.json({ ok: false, error: "Unidade fora do seu acesso." }, { status: 403 });
  const coexistence = body.session.is_on_biz_app === true || body.session.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING";
  if (coexistence && !body.coexistenceAuthorized) {
    await logIntegration(user.organizationId, "WHATSAPP", "warn", "Coexistência retornada pela Meta sem autorização registrada no painel; conexão não concluída", { event: body.session.event });
    return NextResponse.json({ ok: false, error: "A conexão usaria o número do app WhatsApp Business (coexistência), mas a autorização não foi marcada. Nada foi gravado." }, { status: 409 });
  }
  try {
    const r = await completeEmbeddedSignup({ organizationId: user.organizationId, userId: user.id, unitId: body.unitId, code: body.code, session: body.session, label: body.label });
    return NextResponse.json({
      ok: true,
      status: r.number.status,
      coexistence: r.coexistence,
      needsRegistration: r.needsRegistration,
      sync: r.sync,
      display: r.number.displayNumber,
    });
  } catch (e) {
    const err = e as MetaError;
    if (!(e instanceof MetaError)) console.error("[embedded-signup]", err.name, err.message);
    return NextResponse.json({ ok: false, error: e instanceof MetaError ? err.message : "Falha inesperada ao concluir a conexão. Nada foi marcado como conectado.", code: err.code ?? null, traceId: err.traceId ?? null }, { status: 502 });
  }
}
