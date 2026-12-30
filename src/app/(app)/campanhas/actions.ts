"use server";
import { z } from "zod";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { assertUser, assertUnit } from "@/lib/auth";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { prepareCampaign, approveCampaign, startCampaign, cancelCampaign, sendCampaignTest } from "@/lib/campaigns";
import { ForbiddenError } from "@/lib/permissions";
import { zonedToUtc, isValidDateStr, DEFAULT_TZ } from "@/lib/time";

async function own(id: string, perm: "campaigns.manage" | "campaigns.approve" = "campaigns.manage") {
  const user = await assertUser(perm);
  const c = await prisma.campaign.findUniqueOrThrow({ where: { id } });
  if (c.organizationId !== user.organizationId) throw new ForbiddenError();
  if (c.unitId) assertUnit(user, c.unitId);
  return { user, c };
}

function parse(fd: FormData) {
  const validUntil = str(fd, "validUntil");
  if (validUntil && !isValidDateStr(validUntil)) throw new Error("Validade inválida.");
  const promo = str(fd, "promoPrice").replace(",", ".");
  const promoPriceCents = promo ? Math.round(Number(promo) * 100) : null;
  if (promoPriceCents != null && (!Number.isFinite(promoPriceCents) || promoPriceCents < 0)) throw new Error("Preço promocional inválido.");
  const discount = str(fd, "discountPct");
  return {
    name: z.string().trim().min(3, "Informe o nome.").max(100).parse(fd.get("name")),
    type: z.enum(["SENTIMOS_SUA_FALTA", "RECUPERACAO", "PROMOCAO"]).parse(fd.get("type")),
    unitId: optStr(fd, "unitId"),
    minDaysInactive: z.coerce.number().int().min(15, "Mínimo de 15 dias.").parse(fd.get("minDaysInactive")),
    maxDaysInactive: str(fd, "maxDaysInactive") ? z.coerce.number().int().parse(fd.get("maxDaysInactive")) : null,
    messageBody: z.string().trim().min(10, "Mensagem muito curta.").max(2000).parse(fd.get("messageBody")),
    waTemplateName: optStr(fd, "waTemplateName"),
    discountPct: discount ? z.coerce.number().int().min(1).max(90, "Desconto máximo 90%.").parse(discount) : null,
    promoPriceCents,
    validUntil: validUntil ? zonedToUtc(validUntil, 23 * 60 + 59, DEFAULT_TZ) : null,
    serviceIds: fd.getAll("serviceIds").map(String),
  };
}

export async function createCampaignAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const user = await assertUser("campaigns.manage");
  let data;
  try { data = parse(fd); } catch (e) { return { ok: false, message: e instanceof z.ZodError ? e.issues.map((i) => i.message).join(" ") : (e as Error).message }; }
  if (data.unitId) assertUnit(user, data.unitId);
  const c = await prisma.campaign.create({ data: { ...data, organizationId: user.organizationId, createdById: user.id } });
  await audit({ type: "USUARIO", userId: user.id }, "campanha.criar", "Campaign", c.id, { nome: c.name }, c.unitId);
  redirect(`/campanhas/${c.id}`);
}

export async function updateCampaignAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, c } = await own(str(fd, "id"));
    if (c.status !== "RASCUNHO") throw new Error("Só é possível editar campanhas em rascunho. Cancele e crie outra.");
    const data = parse(fd);
    if (data.unitId) assertUnit(user, data.unitId);
    await prisma.campaign.update({ where: { id: c.id }, data });
    await audit({ type: "USUARIO", userId: user.id }, "campanha.editar", "Campaign", c.id, undefined, c.unitId);
    return "Campanha atualizada.";
  }, "/campanhas");
}

export async function prepareAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, c } = await own(str(fd, "id"));
    const r = await prepareCampaign(c.id, { type: "USUARIO", userId: user.id });
    const e = r.excluded;
    return `${r.eligible} clientes elegíveis. Excluídos: ${e.semConsentimento} sem consentimento, ${e.descadastrados} descadastrados, ${e.campanhaRecente} contatados nos últimos 30 dias, ${e.teste} de teste. Enviada para aprovação da gestão.`;
  }, "/campanhas");
}

export async function backToDraftAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, c } = await own(str(fd, "id"));
    if (c.status !== "AGUARDANDO_APROVACAO") throw new Error("A campanha não está aguardando aprovação.");
    await prisma.$transaction([
      prisma.campaignRecipient.deleteMany({ where: { campaignId: c.id, status: "PENDENTE" } }),
      prisma.campaign.update({ where: { id: c.id }, data: { status: "RASCUNHO" } }),
    ]);
    await audit({ type: "USUARIO", userId: user.id }, "campanha.voltar_rascunho", "Campaign", c.id, undefined, c.unitId);
    return "Campanha voltou para rascunho.";
  }, "/campanhas");
}

export async function approveAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, c } = await own(str(fd, "id"), "campaigns.approve");
    await approveCampaign(c.id, { type: "USUARIO", userId: user.id });
    return "Campanha aprovada. Agora o envio pode ser iniciado.";
  }, "/campanhas");
}

export async function startAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, c } = await own(str(fd, "id"), "campaigns.approve");
    await startCampaign(c.id, { type: "USUARIO", userId: user.id });
    return "Envio iniciado em lotes. Acompanhe os resultados nesta página.";
  }, "/campanhas");
}

export async function cancelAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, c } = await own(str(fd, "id"));
    await cancelCampaign(c.id, { type: "USUARIO", userId: user.id });
    return "Campanha cancelada. Envios pendentes não serão feitos.";
  }, "/campanhas");
}

export async function testSendAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, c } = await own(str(fd, "id"), "campaigns.approve");
    const r = await sendCampaignTest(c.id, str(fd, "phone"), { type: "USUARIO", userId: user.id });
    return `Teste aceito pela Meta${r.waMessageId ? "" : " (sem ID de mensagem)"}. Confira o WhatsApp do número informado. Só este número recebeu.`;
  }, "/campanhas");
}
