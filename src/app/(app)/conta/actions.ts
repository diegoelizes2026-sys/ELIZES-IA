"use server";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { assertUser, hashPassword, SESSION_COOKIE } from "@/lib/auth";
import { run, str, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { sha256 } from "@/lib/crypto";

export async function changePasswordAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const me = await assertUser("account");
    const u = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
    if (!(await bcrypt.compare(str(fd, "current"), u.passwordHash))) throw new Error("Senha atual incorreta.");
    const next = str(fd, "next");
    if (next !== str(fd, "confirm")) throw new Error("A confirmação não confere.");
    if (next.length < 10) throw new Error("Use ao menos 10 caracteres.");
    const current = (await cookies()).get(SESSION_COOKIE)?.value;
    await prisma.$transaction([
      prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(next) } }),
      prisma.session.deleteMany({ where: { userId: u.id, ...(current ? { id: { not: sha256(current) } } : {}) } }), // encerra outras sessões
    ]);
    await audit({ type: "USUARIO", userId: u.id }, "conta.trocar_senha", "User", u.id);
    return "Senha alterada. Outras sessões foram encerradas.";
  }, "/conta");
}
