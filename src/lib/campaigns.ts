import { prisma } from "./db";
import { findInactiveClients } from "./crm";
import { audit, type Actor } from "./audit";
import { renderTemplate, sendWhatsApp, numberForUnit, tokenFor, graph } from "./whatsapp";
import { normalizePhone } from "./phone";
import { formatDateBR } from "./time";
import { enqueueJob } from "./jobs";

export class CampaignError extends Error {
  constructor(msg: string) { super(msg); this.name = "CampaignError"; }
}

/** Não aborda quem recebeu QUALQUER campanha nos últimos N dias. */
export const CAMPAIGN_COOLDOWN_DAYS = 30;

export const SENTIMOS_SUA_FALTA_MESSAGE = `Olá, {{nome}}! Tudo bem? 😊
Faz um tempinho que você não aparece por aqui!
Estamos sentindo sua falta na Seu Elizes e preparamos uma condição especial para convidar você a voltar.
Que tal renovar o visual com a gente?
Responda esta mensagem e vamos encontrar um horário para você!
Equipe Seu Elizes 💈`;

export function offerText(c: { discountPct: number | null; promoPriceCents: number | null; validUntil: Date | null }) {
  const parts: string[] = [];
  if (c.discountPct) parts.push(`${c.discountPct}% de desconto`);
  if (c.promoPriceCents != null) parts.push(`preço especial de R$ ${(c.promoPriceCents / 100).toFixed(2).replace(".", ",")}`);
  if (c.validUntil) parts.push(`válido até ${formatDateBR(c.validUntil)}`);
  return parts.join(", ");
}

export type EligibilityReport = {
  eligible: number;
  excluded: { semConsentimento: number; descadastrados: number; campanhaRecente: number; teste: number };
};

/** Identifica elegíveis e gera a lista personalizada (status RASCUNHO → AGUARDANDO_APROVACAO). */
export async function prepareCampaign(campaignId: string, actor: Actor, now = new Date()): Promise<EligibilityReport> {
  const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  if (c.status !== "RASCUNHO") throw new CampaignError("Só é possível preparar campanhas em rascunho.");
  const orgUnits = (await prisma.unit.findMany({ where: { organizationId: c.organizationId }, select: { id: true } })).map((u) => u.id);
  const candidates = await findInactiveClients({
    unitIds: c.unitId ? [c.unitId] : orgUnits, minDays: c.minDaysInactive, maxDays: c.maxDaysInactive, now, includeOptedOut: true,
  });
  const cooldownSince = new Date(now.getTime() - CAMPAIGN_COOLDOWN_DAYS * 86400000);
  const recent = new Set(
    (await prisma.campaignRecipient.findMany({
      where: { clientId: { in: candidates.map((x) => x.id) }, sentAt: { gte: cooldownSince } },
      select: { clientId: true },
    })).map((r) => r.clientId),
  );
  const report: EligibilityReport = { eligible: 0, excluded: { semConsentimento: 0, descadastrados: 0, campanhaRecente: 0, teste: 0 } };
  const allowTest = process.env.ALLOW_TEST_SENDS === "true";
  const oferta = offerText(c);
  const rows = [];
  for (const cl of candidates) {
    if (cl.optedOut) { report.excluded.descadastrados++; continue; }
    if (!cl.consentWhatsapp) { report.excluded.semConsentimento++; continue; }
    if (recent.has(cl.id)) { report.excluded.campanhaRecente++; continue; }
    if (cl.isTest && !allowTest) { report.excluded.teste++; continue; }
    rows.push({
      campaignId: c.id, clientId: cl.id, daysInactive: cl.daysInactive,
      personalizedBody: renderTemplate(c.messageBody, {
        nome: cl.name.split(" ")[0], unidade: cl.unitName, oferta, profissional: cl.lastProfessional ?? "",
      }),
    });
  }
  await prisma.$transaction([
    prisma.campaignRecipient.deleteMany({ where: { campaignId: c.id, status: "PENDENTE" } }),
    prisma.campaignRecipient.createMany({ data: rows, skipDuplicates: true }),
    prisma.campaign.update({ where: { id: c.id }, data: { status: "AGUARDANDO_APROVACAO" } }),
  ]);
  report.eligible = rows.length;
  await audit(actor, "campanha.preparar", "Campaign", c.id, report, c.unitId);
  return report;
}

export async function approveCampaign(campaignId: string, actor: Actor & { type: "USUARIO" }) {
  const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId }, include: { _count: { select: { recipients: true } } } });
  if (c.status !== "AGUARDANDO_APROVACAO") throw new CampaignError("A campanha não está aguardando aprovação.");
  if (c._count.recipients === 0) throw new CampaignError("Nenhum cliente elegível na lista.");
  if (c.validUntil && c.validUntil < new Date()) throw new CampaignError("A validade da oferta já expirou.");
  await prisma.campaign.update({ where: { id: c.id }, data: { status: "APROVADA", approvedById: actor.userId, approvedAt: new Date() } });
  await audit(actor, "campanha.aprovar", "Campaign", c.id, undefined, c.unitId);
}

export async function startCampaign(campaignId: string, actor: Actor) {
  const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  if (c.status !== "APROVADA") throw new CampaignError("A campanha precisa estar aprovada pela gestão antes do envio.");
  if (!c.waTemplateName) throw new CampaignError("Informe o modelo de mensagem aprovado pela Meta (campanhas são enviadas fora da janela de 24h).");
  await prisma.campaign.update({ where: { id: c.id }, data: { status: "ENVIANDO", startedAt: new Date() } });
  await enqueueJob("campaign.send", { campaignId: c.id }, { uniqueKey: `campaign.send:${c.id}:${Date.now()}` });
  await audit(actor, "campanha.iniciar_envio", "Campaign", c.id, undefined, c.unitId);
}

export async function cancelCampaign(campaignId: string, actor: Actor) {
  const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  if (["CONCLUIDA", "CANCELADA"].includes(c.status)) throw new CampaignError("Campanha já finalizada.");
  await prisma.campaign.update({ where: { id: c.id }, data: { status: "CANCELADA", finishedAt: new Date() } });
  await audit(actor, "campanha.cancelar", "Campaign", c.id, undefined, c.unitId);
}

/** Processa um lote de envios. Reverifica inatividade/descadastro antes de cada envio. */
export async function processCampaignBatch(campaignId: string, batchSize = 25, now = new Date()) {
  const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  if (c.status !== "ENVIANDO") return { done: true, sent: 0 };
  const pending = await prisma.campaignRecipient.findMany({
    where: { campaignId, status: "PENDENTE" }, include: { client: true }, take: batchSize,
  });
  let sent = 0;
  for (const r of pending) {
    const [recentVisit, futureAppt] = await Promise.all([
      prisma.visit.findFirst({ where: { clientId: r.clientId, performedAt: { gt: new Date(now.getTime() - c.minDaysInactive * 86400000) } } }),
      prisma.appointment.findFirst({ where: { clientId: r.clientId, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gt: now } } }),
    ]);
    if (recentVisit || futureAppt || r.client.optOutAt) {
      await prisma.campaignRecipient.update({
        where: { id: r.id },
        data: { status: "IGNORADA", error: r.client.optOutAt ? "Descadastrado" : "Cliente não está mais inativo" },
      });
      continue;
    }
    const res = await sendWhatsApp({
      organizationId: c.organizationId, phone: r.client.phone, clientId: r.clientId, unitId: c.unitId ?? r.client.unitId, body: r.personalizedBody, kind: "MARKETING",
      author: "SISTEMA", dedupeKey: `mkt:campaign:${c.id}:${r.clientId}`,
      template: { name: c.waTemplateName!, lang: c.waTemplateLang, params: [r.client.name.split(" ")[0]] },
    }, now);
    if (res.status === "enviada") {
      sent++;
      await prisma.campaignRecipient.update({ where: { id: r.id }, data: { status: "ENVIADA", sentAt: now, messageId: res.messageId } });
    } else if (res.status === "duplicada") {
      await prisma.campaignRecipient.update({ where: { id: r.id }, data: { status: "IGNORADA", error: "Envio duplicado bloqueado" } });
    } else {
      await prisma.campaignRecipient.update({
        where: { id: r.id },
        data: { status: res.status === "bloqueada" ? "IGNORADA" : "FALHOU", error: res.reason, messageId: "messageId" in res ? res.messageId ?? null : null },
      });
    }
  }
  const remaining = await prisma.campaignRecipient.count({ where: { campaignId, status: "PENDENTE" } });
  if (remaining === 0) await prisma.campaign.update({ where: { id: c.id }, data: { status: "CONCLUIDA", finishedAt: new Date() } });
  return { done: remaining === 0, sent };
}

export async function campaignResults(campaignId: string) {
  const groups = await prisma.campaignRecipient.groupBy({
    by: ["status"], where: { campaignId }, _count: true, _sum: { recoveredCents: true },
  });
  const by = Object.fromEntries(groups.map((g) => [g.status, g._count])) as Record<string, number>;
  const total = groups.reduce((a, g) => a + g._count, 0);
  const contacted = (by.ENVIADA ?? 0) + (by.RESPONDEU ?? 0) + (by.AGENDOU ?? 0) + (by.RETORNOU ?? 0);
  return {
    identified: total,
    contacted,
    responded: (by.RESPONDEU ?? 0) + (by.AGENDOU ?? 0) + (by.RETORNOU ?? 0),
    scheduled: (by.AGENDOU ?? 0) + (by.RETORNOU ?? 0),
    returned: by.RETORNOU ?? 0,
    failed: by.FALHOU ?? 0,
    ignored: by.IGNORADA ?? 0,
    pending: by.PENDENTE ?? 0,
    recoveredCents: groups.reduce((a, g) => a + (g._sum.recoveredCents ?? 0), 0),
  };
}

/**
 * Envio de TESTE da campanha para um único número (o da gestão), com o modelo aprovado na Meta — exatamente
 * como o cliente receberia. Não muda o status da campanha, não entra na lista nem nas métricas.
 * O resultado é o retorno real da Meta (erro de modelo inexistente/não aprovado aparece aqui).
 */
export async function sendCampaignTest(campaignId: string, rawPhone: string, actor: Actor) {
  const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  if (!c.waTemplateName) throw new CampaignError("Informe o nome do modelo aprovado na Meta antes de testar.");
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new CampaignError("Telefone inválido. Use DDD + número, ex.: 85 99999-9999.");
  const number = await numberForUnit(c.organizationId, c.unitId);
  if (!number) throw new CampaignError("Nenhum número de WhatsApp conectado para esta unidade.");
  const token = await tokenFor(number);
  try {
    const r = await graph(c.organizationId, token, `${number.phoneNumberId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        messaging_product: "whatsapp", to: phone, type: "template",
        template: { name: c.waTemplateName, language: { code: c.waTemplateLang || "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: "Teste" }] }] },
      }),
    });
    const waId = ((r.messages as { id: string }[] | undefined) ?? [])[0]?.id ?? null;
    await audit(actor, "campanha.teste", "Campaign", c.id, { para: phone.slice(0, 6) + "****", modelo: c.waTemplateName, ok: true }, c.unitId ?? undefined);
    return { waMessageId: waId, from: number.displayNumber ?? number.label };
  } catch (e) {
    await audit(actor, "campanha.teste", "Campaign", c.id, { para: phone.slice(0, 6) + "****", modelo: c.waTemplateName, ok: false, erro: (e as Error).message }, c.unitId ?? undefined);
    throw new CampaignError(`A Meta recusou o teste: ${(e as Error).message}`);
  }
}
