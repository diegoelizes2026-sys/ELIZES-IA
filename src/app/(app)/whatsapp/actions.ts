"use server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertUser, assertUnit } from "@/lib/auth";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { encryptJson } from "@/lib/crypto";
import { checkNumberStatus } from "@/lib/whatsapp";
import { ForbiddenError } from "@/lib/permissions";
import { refreshNumber, registerPhoneNumber, requestCoexistenceSync, disconnectNumber } from "@/lib/meta-signup";

async function own(id: string) {
  const user = await assertUser("numbers.manage");
  const n = await prisma.whatsAppNumber.findUniqueOrThrow({ where: { id } });
  if (n.organizationId !== user.organizationId) throw new ForbiddenError();
  return { user, n };
}

export async function saveNumberAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("numbers.manage");
    const id = optStr(fd, "id");
    const unitId = optStr(fd, "unitId");
    if (unitId) assertUnit(user, unitId);
    const defaultAgentId = optStr(fd, "defaultAgentId");
    if (defaultAgentId && !(await prisma.agent.findFirst({ where: { id: defaultAgentId, organizationId: user.organizationId } }))) throw new Error("Agente inválido.");
    const data = {
      label: z.string().trim().min(2, "Informe um nome para o número.").max(60).parse(fd.get("label")),
      phoneNumberId: z.string().trim().regex(/^\d{6,30}$/, "Phone Number ID inválido (somente números, copiado do painel da Meta).").parse(fd.get("phoneNumberId")),
      wabaId: z.string().trim().regex(/^\d{6,30}$/, "WABA ID inválido (somente números).").parse(fd.get("wabaId")),
      unitId, defaultAgentId,
    };
    const token = str(fd, "token");
    const tokenEnc = token ? encryptJson({ accessToken: token }) : undefined;
    if (id) {
      const { n } = await own(id);
      await prisma.whatsAppNumber.update({ where: { id: n.id }, data: { ...data, ...(tokenEnc ? { tokenEnc } : {}), ...(n.phoneNumberId !== data.phoneNumberId ? { status: "PENDENTE" } : {}) } });
      await audit({ type: "USUARIO", userId: user.id }, "whatsapp.numero.editar", "WhatsAppNumber", n.id, { label: data.label, tokenAlterado: Boolean(tokenEnc) }, unitId);
      return "Número atualizado. Clique em “Verificar” para testar a conexão.";
    }
    const n = await prisma.whatsAppNumber.create({ data: { ...data, organizationId: user.organizationId, tokenEnc: tokenEnc ?? null } });
    await audit({ type: "USUARIO", userId: user.id }, "whatsapp.numero.criar", "WhatsAppNumber", n.id, { label: data.label }, unitId);
    return "Número cadastrado como PENDENTE. Clique em “Verificar” para confirmar na Meta.";
  }, "/whatsapp");
}

export async function checkNumberAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, n } = await own(str(fd, "id"));
    const info = await checkNumberStatus(n.id);
    await audit({ type: "USUARIO", userId: user.id }, "whatsapp.numero.verificar", "WhatsAppNumber", n.id);
    return `Conectado: ${info.display_phone_number ?? ""} ${info.verified_name ? `(${info.verified_name})` : ""} · qualidade ${info.quality_rating ?? "—"}`;
  }, "/whatsapp");
}

export async function toggleNumberAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, n } = await own(str(fd, "id"));
    await prisma.whatsAppNumber.update({ where: { id: n.id }, data: { active: !n.active, status: n.active ? "DESATIVADO" : "PENDENTE" } });
    await audit({ type: "USUARIO", userId: user.id }, n.active ? "whatsapp.numero.desativar" : "whatsapp.numero.ativar", "WhatsAppNumber", n.id);
    return n.active ? "Número desativado (mensagens recebidas nele serão ignoradas)." : "Número reativado. Verifique a conexão.";
  }, "/whatsapp");
}

// ---- Conexão oficial (Cadastro incorporado) ----
export async function refreshOfficialAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, n } = await own(str(fd, "id"));
    const r = await refreshNumber(n.id);
    await audit({ type: "USUARIO", userId: user.id }, "whatsapp.atualizar_status", "WhatsAppNumber", n.id);
    return r.status === "CONECTADO" ? "Status confirmado pela Meta: conectado à Cloud API." : `A Meta retornou: ${r.platformType ?? "sem plataforma"} (${r.status}).`;
  }, ["/whatsapp", "/whatsapp/conectar"]);
}

export async function registerOfficialAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, n } = await own(str(fd, "id"));
    const r = await registerPhoneNumber(n.id, str(fd, "pin"), user.id);
    return r.status === "CONECTADO" ? "Número registrado e confirmado pela Meta." : `Registro enviado; a Meta ainda retorna ${r.platformType ?? "—"}. Atualize em alguns minutos.`;
  }, ["/whatsapp", "/whatsapp/conectar"]);
}

export async function syncOfficialAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, n } = await own(str(fd, "id"));
    const r = await requestCoexistenceSync(n.id, user.id);
    return `Contatos: ${r.contacts} · Histórico: ${r.history}. O conteúdo chega aos poucos pelo webhook.`;
  }, ["/whatsapp", "/whatsapp/conectar"]);
}

export async function disconnectOfficialAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, n } = await own(str(fd, "id"));
    if (str(fd, "confirm") !== "on") throw new Error("Marque a confirmação para desconectar.");
    const r = await disconnectNumber(n.id, user.id);
    return r.coexistence
      ? "Desconectado desta plataforma. Para encerrar a coexistência na Meta, no celular: WhatsApp Business → Configurações → Conta → Plataforma comercial → Desconectar."
      : `Desconectado desta plataforma${r.unsubscribed ? " e webhooks cancelados na Meta" : ""}.`;
  }, ["/whatsapp", "/whatsapp/conectar"]);
}
