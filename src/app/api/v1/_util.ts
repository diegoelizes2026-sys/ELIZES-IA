import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ApiAuthError } from "@/lib/apikeys";
import { BookingError } from "@/lib/booking";
import { AppBarberUnavailableError } from "@/lib/appbarber";

/** Envolve um handler da API REST com tratamento de erros padronizado. */
export async function api(fn: () => Promise<unknown>) {
  try {
    return NextResponse.json({ data: await fn() });
  } catch (e) {
    if (e instanceof ApiAuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof ZodError) return NextResponse.json({ error: "Parâmetros inválidos", details: e.issues }, { status: 400 });
    if (e instanceof BookingError) return NextResponse.json({ error: e.message, code: e.code }, { status: 409 });
    if (e instanceof AppBarberUnavailableError) return NextResponse.json({ error: e.message, code: "APPBARBER_UNAVAILABLE" }, { status: 501 });
    if (e instanceof NotFound) return NextResponse.json({ error: e.message }, { status: 404 });
    console.error(e);
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}

export class NotFound extends Error {}
