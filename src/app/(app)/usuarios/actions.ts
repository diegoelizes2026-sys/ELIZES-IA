"use server";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertUser, hashPassword } from "@/lib/auth";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { randomToken } from "@/lib/crypto";
import { ForbiddenError } from "@/lib/permissions";

const ROLES = ["ADMIN", "GERENTE", "RECEPCAO", "BARBEIRO"] as const;

async function scopeFrom(fd: FormData, orgId: string, role: Role) {
  const unitIds = fd.getAll("unitIds").map(String);
  const valid = await prisma.unit.findMany({ where: { id: { in: unitIds }, organizationId: orgId }, select: { id: true } });
  if (role !== "ADMIN" && role !== "BARBEIRO" && !valid.length) throw new Error("Selecione ao menos uma unidade.");
  let professionalId: string | null = null;
  if (role === "BARBEIRO") {
    professionalId = optStr(fd, "professionalId");
    if (!professionalId) throw new Error("Vincule o barbeiro ao profissional da agenda.");
    if (!(await prisma.professional.findFirst({ where: { id: professionalId, unit: { organizationId: orgId } } }))) throw new Error("Profissional inválido.");
  }
  return { unitIds: valid.map((v) => v.id), professionalId };
}

export async function createUserAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const admin = await assertUser("users.manage");
    const role = z.enum(ROLES).parse(fd.get("role"));
    const email = z.string().trim().toLowerCase().email("E-mail inválido.").parse(fd.get("email"));
    const name = z.string().trim().min(2, "Informe o nome.").parse(fd.get("name"));
    if (await prisma.user.findUnique({ where: { email } })) throw new Error("Já existe usuário com este e-mail.");
    const { unitIds, professionalId } = await scopeFrom(fd, admin.organizationId, role);
    const temp = randomToken().slice(0, 12);
    const u = await prisma.user.create({
      data: { organizationId: admin.organizationId, name, email, role, professionalId, passwordHash: await hashPassword(temp), units: { create: unitIds.map((unitId) => ({ unitId })) } },
    });
    await audit({ type: "USUARIO", userId: admin.id }, "usuario.criar", "User", u.id, { email, perfil: role });
    return `Usuário criado. Senha provisória: ${temp} — entregue pessoalmente e peça para trocar em “Minha conta”.`;
  }, "/usuarios");
}

export async function updateUserAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const admin = await assertUser("users.manage");
    const u = await prisma.user.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (u.organizationId !== admin.organizationId) throw new ForbiddenError();
    const role = z.enum(ROLES).parse(fd.get("role"));
    if (u.id === admin.id && role !== "ADMIN") throw new Error("Você não pode remover seu próprio acesso de administrador.");
    const { unitIds, professionalId } = await scopeFrom(fd, admin.organizationId, role);
    await prisma.$transaction([
      prisma.userUnit.deleteMany({ where: { userId: u.id } }),
      prisma.user.update({ where: { id: u.id }, data: { role, professionalId, name: z.string().trim().min(2).parse(fd.get("name")), units: { create: unitIds.map((unitId) => ({ unitId })) } } }),
      prisma.session.deleteMany({ where: { userId: u.id } }), // novo perfil exige novo login
    ]);
    await audit({ type: "USUARIO", userId: admin.id }, "usuario.editar", "User", u.id, { perfil: role, unidades: unitIds.length });
    return "Usuário atualizado.";
  }, "/usuarios");
}

export async function toggleUserAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const admin = await assertUser("users.manage");
    const u = await prisma.user.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (u.organizationId !== admin.organizationId) throw new ForbiddenError();
    if (u.id === admin.id) throw new Error("Você não pode desativar a si mesmo.");
    await prisma.$transaction([
      prisma.user.update({ where: { id: u.id }, data: { active: !u.active } }),
      prisma.session.deleteMany({ where: { userId: u.id } }),
    ]);
    await audit({ type: "USUARIO", userId: admin.id }, u.active ? "usuario.desativar" : "usuario.ativar", "User", u.id);
    return u.active ? "Usuário desativado e desconectado." : "Usuário reativado.";
  }, "/usuarios");
}

export async function resetPasswordAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const admin = await assertUser("users.manage");
    const u = await prisma.user.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (u.organizationId !== admin.organizationId) throw new ForbiddenError();
    const temp = randomToken().slice(0, 12);
    await prisma.$transaction([
      prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(temp) } }),
      prisma.session.deleteMany({ where: { userId: u.id } }),
    ]);
    await audit({ type: "USUARIO", userId: admin.id }, "usuario.redefinir_senha", "User", u.id);
    return `Nova senha provisória: ${temp}`;
  }, "/usuarios");
}
