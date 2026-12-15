"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createSession, verifyPassword } from "@/lib/auth";
import { audit } from "@/lib/audit";

// Limite simples de tentativas por IP (memória do processo).
const attempts = new Map<string, { n: number; until: number }>();

export async function login(_: { error?: string } | null, fd: FormData) {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0] ?? "local";
  const a = attempts.get(ip);
  if (a && a.n >= 8 && a.until > Date.now()) return { error: "Muitas tentativas. Aguarde alguns minutos." };
  const user = await verifyPassword(String(fd.get("email") ?? ""), String(fd.get("password") ?? ""));
  if (!user) {
    attempts.set(ip, { n: (a?.until ?? 0) > Date.now() ? (a!.n + 1) : 1, until: Date.now() + 10 * 60000 });
    return { error: "E-mail ou senha inválidos." };
  }
  attempts.delete(ip);
  await createSession(user.id);
  await audit({ type: "USUARIO", userId: user.id }, "auth.login", "User", user.id);
  redirect(user.role === "BARBEIRO" || user.role === "RECEPCAO" ? "/agenda" : "/");
}
