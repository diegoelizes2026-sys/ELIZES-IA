import { revalidatePath } from "next/cache";
import { ZodError } from "zod";

export type ActionState = { ok: boolean; message: string } | null;

/** Executa uma server action e converte erros em mensagem amigável. */
export async function run(fn: () => Promise<string | void>, revalidate: string | string[] = []): Promise<ActionState> {
  try {
    const msg = await fn();
    for (const p of Array.isArray(revalidate) ? revalidate : [revalidate]) revalidatePath(p, "layout");
    return { ok: true, message: msg || "Salvo." };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, message: e.issues.map((i) => i.message).join(" ") };
    const err = e as Error & { digest?: string };
    if (err.digest?.startsWith("NEXT_REDIRECT")) throw e;
    const known = ["BookingError", "ForbiddenError", "CampaignError", "WhatsAppError", "AppBarberUnavailableError", "TotemError", "MercadoPagoError", "Error"];
    if (process.env.NODE_ENV !== "production" || known.includes(err.name)) {
      if (err.name === "PrismaClientKnownRequestError") return { ok: false, message: "Registro duplicado ou inválido." };
      return { ok: false, message: err.message };
    }
    console.error(e);
    return { ok: false, message: "Erro inesperado. Tente novamente." };
  }
}

export const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
export const optStr = (fd: FormData, k: string) => { const v = str(fd, k); return v || null; };
export const int = (fd: FormData, k: string) => { const v = Number(str(fd, k)); return Number.isFinite(v) ? Math.round(v) : NaN; };
/** "45,90" ou "45.90" → 4590 centavos */
export const cents = (fd: FormData, k: string) => {
  const raw = str(fd, k).replace(/\s|R\$/g, "");
  const norm = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const v = Number(norm);
  if (!raw || !Number.isFinite(v) || v < 0) throw new Error(`Valor inválido em "${k}".`);
  return Math.round(v * 100);
};
