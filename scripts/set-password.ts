// Uso: npx tsx scripts/set-password.ts email@dominio "NovaSenhaForte"
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
const prisma = new PrismaClient();
const [email, password] = process.argv.slice(2);
if (!email || !password || password.length < 8) { console.error("Uso: set-password <email> <senha(8+)>"); process.exit(1); }
prisma.user.update({ where: { email: email.toLowerCase() }, data: { passwordHash: bcrypt.hashSync(password, 12) } })
  .then(() => { console.log("Senha atualizada."); return prisma.session.deleteMany({ where: { user: { email: email.toLowerCase() } } }); })
  .finally(() => prisma.$disconnect());
