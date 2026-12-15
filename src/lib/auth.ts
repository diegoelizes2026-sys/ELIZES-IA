import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { prisma } from "./db";
import { randomToken, sha256 } from "./crypto";
import { can, ForbiddenError, type Permission } from "./permissions";
import type { Role } from "@prisma/client";

export const SESSION_COOKIE = "se_session";
const SESSION_DAYS = 7;

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  organizationId: string;
  professionalId: string | null;
  /** Unidades acessíveis. Admin: todas as unidades da própria empresa. */
  unitIds: string[];
  isAdmin: boolean;
};

let dummyHash: string | undefined;

export async function verifyPassword(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  // Compara mesmo quando o usuário não existe, para não vazar existência por tempo de resposta.
  dummyHash ??= bcrypt.hashSync("senha-inexistente", 12);
  const hash = user?.passwordHash ?? dummyHash;
  const ok = await bcrypt.compare(password, hash);
  if (!user || !ok || !user.active) return null;
  return user;
}

export async function hashPassword(pw: string) {
  if (pw.length < 8) throw new Error("A senha deve ter pelo menos 8 caracteres.");
  return bcrypt.hash(pw, 12);
}

export async function createSession(userId: string) {
  const token = randomToken();
  const h = await headers();
  await prisma.session.create({
    data: {
      id: sha256(token),
      userId,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86400000),
      ip: h.get("x-forwarded-for")?.split(",")[0] ?? null,
      userAgent: h.get("user-agent")?.slice(0, 300) ?? null,
    },
  });
  await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  const c = await cookies();
  c.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function destroySession() {
  const c = await cookies();
  const token = c.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { id: sha256(token) } });
  c.delete(SESSION_COOKIE);
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const c = await cookies();
  const token = c.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { id: sha256(token) },
    include: { user: { include: { units: true, professional: true } } },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) return null;
  const u = session.user;
  let unitIds: string[];
  if (u.role === "ADMIN") unitIds = (await prisma.unit.findMany({ where: { organizationId: u.organizationId }, select: { id: true } })).map((x) => x.id);
  else if (u.role === "BARBEIRO") unitIds = u.professional ? [u.professional.unitId] : [];
  else unitIds = u.units.map((x) => x.unitId);
  return { id: u.id, name: u.name, email: u.email, role: u.role, organizationId: u.organizationId, professionalId: u.professionalId, unitIds, isAdmin: u.role === "ADMIN" };
}

export async function requireUser(perm?: Permission): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (perm && !can(user.role, perm)) redirect("/sem-permissao");
  return user;
}

/** Para server actions: lança erro em vez de redirecionar. */
export async function assertUser(perm?: Permission): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new ForbiddenError("Sessão expirada. Entre novamente.");
  if (perm && !can(user.role, perm)) throw new ForbiddenError();
  return user;
}

export function canAccessUnit(user: CurrentUser, unitId: string) {
  return user.unitIds.includes(unitId);
}

export function assertUnit(user: CurrentUser, unitId: string) {
  if (!canAccessUnit(user, unitId)) throw new ForbiddenError("Sem acesso a esta unidade.");
}

/** Filtro Prisma por unidade conforme o escopo do usuário. */
export function unitScope(user: CurrentUser, requested?: string | null): { unitId?: string | { in: string[] } } {
  if (requested) {
    assertUnit(user, requested);
    return { unitId: requested };
  }
  return { unitId: { in: user.unitIds } };
}
