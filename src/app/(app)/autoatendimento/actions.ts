"use server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertUser } from "@/lib/auth";
import { run, str, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { ForbiddenError } from "@/lib/permissions";
import { saveIntegration, setIntegrationStatus } from "@/lib/integrations";
import { appBarber } from "@/lib/appbarber";
import { mercadoPago, isTerminalId, MercadoPagoError, type TotemMethod } from "@/lib/mercadopago";
import { createPairingCode, formatPairingCode, refreshPayment, retryCloseInvoice, totemSettings, TotemError } from "@/lib/totem";

const PATH = "/autoatendimento";

async function ownUnit(organizationId: string, unitId: string) {
  const unit = await prisma.unit.findUnique({ where: { id: unitId } });
  if (!unit || unit.organizationId !== organizationId) throw new ForbiddenError();
  return unit;
}
async function patchTotem(unitId: string, settings: unknown, patch: Record<string, unknown>) {
  const s = (settings ?? {}) as Record<string, unknown>;
  await prisma.unit.update({ where: { id: unitId }, data: { settings: { ...s, totem: { ...totemSettings(s), ...patch } } as Prisma.InputJsonValue } });
}
const mpMsg = (e: unknown) => {
  if (e instanceof MercadoPagoError) throw new TotemError(e.message);
  throw e;
};

export async function saveMercadoPagoAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const accessToken = str(fd, "accessToken");
    if (accessToken && !/^APP_USR-[A-Za-z0-9-]{20,}$/.test(accessToken)) throw new Error("Use o Access Token de PRODUÇÃO (começa com APP_USR-). Nunca envie esse token por chat.");
    await saveIntegration(user.organizationId, "MERCADOPAGO", {}, { accessToken });
    await setIntegrationStatus(user.organizationId, "MERCADOPAGO", "NAO_CONFIGURADA");
    await audit({ type: "USUARIO", userId: user.id }, "integracao.mercadopago.salvar", "Integration", "MERCADOPAGO");
    return "Token salvo (criptografado). Agora clique em \"Listar maquininhas\" para testar.";
  }, PATH);
}

export async function listTerminalsAction(_: ActionState) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    try {
      const list = await mercadoPago.listTerminals(user.organizationId);
      await setIntegrationStatus(user.organizationId, "MERCADOPAGO", "OK");
      if (!list.length) return "Conexão OK, mas nenhuma maquininha apareceu. Vincule a Point a uma loja e caixa no app do Mercado Pago.";
      return `Conexão OK. Maquininhas: ${list.map((t) => `${t.id} (modo ${t.operating_mode ?? "?"})`).join(" · ")}`;
    } catch (e) {
      await setIntegrationStatus(user.organizationId, "MERCADOPAGO", "ERRO", (e as Error).message);
      return mpMsg(e);
    }
  }, PATH);
}

export async function saveUnitTerminalAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const unit = await ownUnit(user.organizationId, str(fd, "unitId"));
    const terminalId = str(fd, "terminalId");
    if (terminalId && !isTerminalId(terminalId)) throw new Error("ID da maquininha inválido. Copie exatamente como aparece em \"Listar maquininhas\" (ex.: NEWLAND_N950__N950NCB123456).");
    const paymentTypes: Partial<Record<TotemMethod, number>> = {};
    for (const m of ["PIX", "CREDITO", "DEBITO"] as const) {
      const v = Number(str(fd, `pt_${m}`));
      if (Number.isInteger(v) && v > 0) paymentTypes[m] = v;
    }
    await patchTotem(unit.id, unit.settings, { terminalId: terminalId || undefined, paymentTypes });
    await audit({ type: "USUARIO", userId: user.id }, "totem.unidade_configurar", "Unit", unit.id, { maquininha: terminalId || null, formas: paymentTypes }, unit.id);
    return "Configuração da unidade salva.";
  }, PATH);
}

export async function setPdvModeAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const unit = await ownUnit(user.organizationId, str(fd, "unitId"));
    const terminalId = totemSettings(unit.settings).terminalId;
    if (!terminalId) throw new Error("Salve primeiro o ID da maquininha desta unidade.");
    const mode = await mercadoPago.setPdvMode(user.organizationId, terminalId).catch(mpMsg);
    await audit({ type: "USUARIO", userId: user.id }, "totem.maquininha_pdv", "Unit", unit.id, { maquininha: terminalId, modo: mode ?? null }, unit.id);
    return `Mercado Pago respondeu: modo ${mode ?? "?"}. Reinicie a maquininha para aplicar.`;
  }, PATH);
}

/** Lê as formas de pagamento do AppBarber (1 chamada cobrada) e guarda a lista para os seletores. */
export async function loadPaymentTypesAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const unit = await ownUnit(user.organizationId, str(fd, "unitId"));
    const list = await appBarber.paymentTypes(user.organizationId, unit.id);
    await patchTotem(unit.id, unit.settings, { paymentTypeOptions: list.map((p) => ({ code: p.code, description: p.description })) });
    return list.length ? `${list.length} formas carregadas do AppBarber. Escolha abaixo qual corresponde a Pix, crédito e débito.` : "O AppBarber não devolveu formas de pagamento.";
  }, PATH);
}

export async function createDeviceAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const unit = await ownUnit(user.organizationId, str(fd, "unitId"));
    const name = z.string().trim().min(2, "Dê um nome ao tablet (ex.: Tablet da entrada).").max(60).parse(fd.get("name"));
    const device = await prisma.totemDevice.create({ data: { organizationId: user.organizationId, unitId: unit.id, name, createdById: user.id } });
    const code = await createPairingCode(device.id);
    await audit({ type: "USUARIO", userId: user.id }, "totem.criar", "TotemDevice", device.id, { nome: name }, unit.id);
    return `Tablet criado. No tablet, abra /totem e digite o código ${formatPairingCode(code)} (vale 30 minutos e só aparece agora).`;
  }, PATH);
}

export async function newPairingCodeAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const d = await prisma.totemDevice.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (d.organizationId !== user.organizationId) throw new ForbiddenError();
    if (!d.active) throw new Error("Tablet desativado.");
    // Um novo código desconecta o aparelho antigo: ele precisa ativar de novo.
    await prisma.totemDevice.update({ where: { id: d.id }, data: { tokenHash: null } });
    const code = await createPairingCode(d.id);
    await audit({ type: "USUARIO", userId: user.id }, "totem.novo_codigo", "TotemDevice", d.id, { nome: d.name }, d.unitId);
    return `Código de ativação: ${formatPairingCode(code)} (vale 30 minutos e só aparece agora).`;
  }, PATH);
}

export async function disableDeviceAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const d = await prisma.totemDevice.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (d.organizationId !== user.organizationId) throw new ForbiddenError();
    await prisma.totemDevice.update({ where: { id: d.id }, data: { active: false, tokenHash: null, pairingCodeHash: null } });
    await audit({ type: "USUARIO", userId: user.id }, "totem.desativar", "TotemDevice", d.id, { nome: d.name }, d.unitId);
    return "Tablet desativado.";
  }, PATH);
}

export async function resolveRequestAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const r = await prisma.totemRequest.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (r.organizationId !== user.organizationId) throw new ForbiddenError();
    await prisma.totemRequest.update({ where: { id: r.id }, data: { status: "RESOLVIDO", resolvedAt: new Date(), resolvedById: user.id } });
    await audit({ type: "USUARIO", userId: user.id }, "totem.cancelamento_resolvido", "TotemRequest", r.id, { agendamento: r.appointmentCode }, r.unitId);
    return "Marcado como resolvido.";
  }, PATH);
}

export async function recheckPaymentAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const p = await prisma.totemPayment.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (p.organizationId !== user.organizationId) throw new ForbiddenError();
    const v = p.status === "APROVADO" ? await retryCloseInvoice(p.id) : await refreshPayment(p.id).catch(mpMsg);
    await audit({ type: "USUARIO", userId: user.id }, "totem.pagamento_reconsultar", "TotemPayment", p.id, { status: v.status, comanda: v.invoiceStatus }, p.unitId);
    return v.message;
  }, PATH);
}

// ── Promoções do totem (tela de descanso) ─────────────────────────────────────
const SLIDE_MAX_BYTES = 3 * 1024 * 1024;
/** Vídeo vai junto no envio do formulário; a Vercel aceita no máximo 4,5 MB por envio. */
const VIDEO_MAX_BYTES = 4 * 1024 * 1024;
const DURATIONS = [5, 7, 10, 15, 20, 30] as const;
function durationOf(fd: FormData) {
  const n = Number(fd.get("durationSec") ?? 7);
  if (!DURATIONS.includes(n as (typeof DURATIONS)[number])) throw new Error("Tempo inválido.");
  return n;
}
/** Tipo real da imagem pelos primeiros bytes (não confia na extensão nem no tipo enviado pelo navegador). */
function imageMime(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  // MP4/MOV: caixa "ftyp" logo no começo.
  if (b.length > 12 && b.subarray(4, 8).toString("ascii") === "ftyp") return b.subarray(8, 10).toString("ascii") === "qt" ? "video/quicktime" : "video/mp4";
  return null;
}

export async function uploadSlideAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const file = fd.get("image");
    if (!(file instanceof File) || file.size === 0) throw new Error("Escolha a imagem ou o vídeo da promoção.");
    if (file.size > VIDEO_MAX_BYTES) throw new Error("Arquivo muito grande (máximo 4 MB). Diminua o vídeo (ex.: 720p, até 20 s) ou salve a imagem em JPG.");
    const buf = Buffer.from(await file.arrayBuffer());
    const mime = imageMime(buf);
    if (!mime) throw new Error("Formato não aceito. Use imagem JPG, PNG ou WebP, ou vídeo MP4.");
    if (mime.startsWith("image/") && file.size > SLIDE_MAX_BYTES) throw new Error("Imagem muito grande (máximo 3 MB). Salve em JPG ou WebP menor.");
    const durationSec = durationOf(fd);
    const unitId = str(fd, "unitId") || null;
    if (unitId) await ownUnit(user.organizationId, unitId);
    const title = z.string().trim().max(80).optional().parse(fd.get("title") || undefined) || null;
    const last = await prisma.totemSlide.aggregate({ where: { organizationId: user.organizationId }, _max: { position: true } });
    const slide = await prisma.totemSlide.create({ data: { organizationId: user.organizationId, unitId, title, mime, image: buf, durationSec, position: (last._max.position ?? 0) + 1, createdById: user.id } });
    await audit({ type: "USUARIO", userId: user.id }, "totem.promocao.criar", "TotemSlide", slide.id, { titulo: title, unidade: unitId ?? "todas" }, unitId ?? undefined);
    return "Promoção adicionada. Ela aparece no totem quando ninguém estiver usando.";
  }, PATH);
}

async function ownSlide(organizationId: string, id: string) {
  const s = await prisma.totemSlide.findUnique({ where: { id }, select: { id: true, organizationId: true, active: true, title: true, unitId: true } });
  if (!s || s.organizationId !== organizationId) throw new ForbiddenError();
  return s;
}

export async function toggleSlideAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const s = await ownSlide(user.organizationId, str(fd, "id"));
    await prisma.totemSlide.update({ where: { id: s.id }, data: { active: !s.active } });
    await audit({ type: "USUARIO", userId: user.id }, s.active ? "totem.promocao.pausar" : "totem.promocao.ativar", "TotemSlide", s.id, { titulo: s.title }, s.unitId ?? undefined);
    return s.active ? "Promoção pausada (não aparece mais no totem)." : "Promoção ativada.";
  }, PATH);
}

export async function deleteSlideAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const s = await ownSlide(user.organizationId, str(fd, "id"));
    await prisma.totemSlide.delete({ where: { id: s.id } });
    await audit({ type: "USUARIO", userId: user.id }, "totem.promocao.apagar", "TotemSlide", s.id, { titulo: s.title }, s.unitId ?? undefined);
    return "Promoção apagada.";
  }, PATH);
}

export async function setSlideDurationAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const s = await ownSlide(user.organizationId, str(fd, "id"));
    const durationSec = durationOf(fd);
    await prisma.totemSlide.update({ where: { id: s.id }, data: { durationSec } });
    await audit({ type: "USUARIO", userId: user.id }, "totem.promocao.tempo", "TotemSlide", s.id, { segundos: durationSec });
    return `Tempo alterado para ${durationSec} segundos.`;
  }, PATH);
}

/** Troca a promoção de lugar com a vizinha (antes ou depois) na ordem de exibição. */
export async function moveSlideAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("integrations.manage");
    const s = await ownSlide(user.organizationId, str(fd, "id"));
    const dir = str(fd, "dir") === "up" ? -1 : 1;
    const all = await prisma.totemSlide.findMany({ where: { organizationId: user.organizationId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } });
    const i = all.findIndex((x) => x.id === s.id);
    const j = i + dir;
    if (j < 0 || j >= all.length) return "Já está na ponta.";
    [all[i], all[j]] = [all[j], all[i]];
    await prisma.$transaction(all.map((x, k) => prisma.totemSlide.update({ where: { id: x.id }, data: { position: k + 1 } })));
    await audit({ type: "USUARIO", userId: user.id }, "totem.promocao.ordem", "TotemSlide", s.id, { direcao: dir < 0 ? "antes" : "depois" });
    return "Ordem alterada.";
  }, PATH);
}
