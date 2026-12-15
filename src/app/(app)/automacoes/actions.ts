"use server";
import { z } from "zod";
import type { FlowTrigger, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertUser, assertUnit } from "@/lib/auth";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { TRIGGERS, type FlowAction } from "@/lib/flows";
import { runAutomation } from "@/lib/automations";
import { ForbiddenError } from "@/lib/permissions";

const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ENVIAR_MENSAGEM"), body: z.string().trim().min(1, "Mensagem vazia.").max(2000), template: z.string().trim().max(120).optional() }),
  z.object({ type: z.literal("ACIONAR_AGENTE"), agentId: z.string().uuid("Escolha o agente.") }),
  z.object({ type: z.literal("INICIAR_RECUPERACAO"), agentId: z.string().uuid().or(z.literal("")).optional() }),
  z.object({ type: z.literal("ADICIONAR_ETIQUETA"), tagId: z.string().uuid("Escolha a etiqueta.") }),
  z.object({ type: z.literal("TRANSFERIR"), userId: z.string().uuid().or(z.literal("")).optional(), motivo: z.string().max(200).optional() }),
  z.object({ type: z.literal("REGISTRAR_CLIENTE"), unitId: z.string().uuid().or(z.literal("")).optional() }),
]);

export async function saveFlowAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("automations.manage");
    const id = optStr(fd, "id");
    const trigger = z.enum(Object.keys(TRIGGERS) as [FlowTrigger, ...FlowTrigger[]]).parse(fd.get("trigger"));
    const actions = z.array(actionSchema).min(1, "Adicione ao menos uma ação.").max(10).parse(JSON.parse(str(fd, "actions") || "[]")) as FlowAction[];
    const triggerConfig = z.record(z.string(), z.union([z.string(), z.number()])).parse(JSON.parse(str(fd, "triggerConfig") || "{}"));
    const unitId = optStr(fd, "unitId");
    if (unitId) assertUnit(user, unitId);
    // referências precisam ser da mesma empresa
    for (const a of actions) {
      const agentId = "agentId" in a ? a.agentId : null, tagId = "tagId" in a ? a.tagId : null, userId = "userId" in a ? a.userId : null;
      if (agentId && !(await prisma.agent.findFirst({ where: { id: agentId, organizationId: user.organizationId } }))) throw new Error("Agente inválido.");
      if (tagId && !(await prisma.tag.findFirst({ where: { id: tagId, organizationId: user.organizationId } }))) throw new Error("Etiqueta inválida.");
      if (userId && !(await prisma.user.findFirst({ where: { id: userId, organizationId: user.organizationId } }))) throw new Error("Usuário inválido.");
    }
    const data = { name: z.string().trim().min(3, "Dê um nome ao fluxo.").max(80).parse(fd.get("name")), unitId, trigger, triggerConfig, actions: actions as unknown as Prisma.InputJsonValue };
    if (id) {
      const f = await prisma.flow.findUniqueOrThrow({ where: { id } });
      if (f.organizationId !== user.organizationId) throw new ForbiddenError();
      await prisma.flow.update({ where: { id }, data: { ...data, active: false } });
      await audit({ type: "USUARIO", userId: user.id }, "fluxo.editar", "Flow", id, { nome: data.name }, unitId);
      return "Fluxo salvo e DESATIVADO. Revise e ative.";
    }
    const f = await prisma.flow.create({ data: { ...data, organizationId: user.organizationId, active: false } });
    await audit({ type: "USUARIO", userId: user.id }, "fluxo.criar", "Flow", f.id, { nome: data.name }, unitId);
    return "Fluxo criado (desativado). Ative quando estiver pronto.";
  }, "/automacoes");
}

export async function toggleFlowAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("automations.manage");
    const f = await prisma.flow.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (f.organizationId !== user.organizationId) throw new ForbiddenError();
    const sendsMarketing = f.trigger === "CLIENTE_SEM_RETORNO" && (f.actions as FlowAction[]).some((a) => a.type === "ENVIAR_MENSAGEM");
    if (!f.active && sendsMarketing && user.role !== "ADMIN" && user.role !== "GERENTE") throw new ForbiddenError("Fluxos que enviam mensagens promocionais precisam de aprovação da gestão.");
    await prisma.flow.update({ where: { id: f.id }, data: { active: !f.active } });
    await audit({ type: "USUARIO", userId: user.id }, f.active ? "fluxo.desativar" : "fluxo.ativar", "Flow", f.id, sendsMarketing ? { aprovacaoMarketing: true } : undefined, f.unitId);
    return f.active ? "Fluxo desativado." : "Fluxo ativado.";
  }, "/automacoes");
}

export async function deleteFlowAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("automations.manage");
    const f = await prisma.flow.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    if (f.organizationId !== user.organizationId) throw new ForbiddenError();
    await prisma.flow.delete({ where: { id: f.id } });
    await audit({ type: "USUARIO", userId: user.id }, "fluxo.excluir", "Flow", f.id, { nome: f.name });
    return "Fluxo excluído.";
  }, "/automacoes");
}

async function ownAutomation(id: string) {
  const user = await assertUser("automations.manage");
  const a = await prisma.automation.findUniqueOrThrow({ where: { id } });
  if (a.organizationId !== user.organizationId) throw new ForbiddenError();
  if (a.unitId) assertUnit(user, a.unitId);
  return { user, a };
}

export async function saveAutomationAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, a } = await ownAutomation(str(fd, "id"));
    const unitId = optStr(fd, "unitId");
    if (unitId) assertUnit(user, unitId);
    const params = { ...((a.params ?? {}) as Record<string, unknown>) };
    for (const k of ["dias", "horasAntes"]) if (fd.has(k)) params[k] = Math.max(1, Number(str(fd, k)) || 1);
    if (fd.has("oferta")) {
      const oferta = str(fd, "oferta");
      if (oferta !== params.oferta) { params.oferta = oferta; delete params.approvedById; delete params.approvedAt; } // mudou a oferta: precisa nova aprovação
    }
    await prisma.automation.update({
      where: { id: a.id },
      data: {
        name: z.string().trim().min(3).max(80).parse(fd.get("name")),
        objective: str(fd, "objective"), audience: str(fd, "audience"),
        messageBody: z.string().trim().min(5, "Mensagem muito curta.").max(2000).parse(fd.get("messageBody")),
        waTemplateName: optStr(fd, "waTemplateName"),
        runAtTime: z.string().regex(/^\d{2}:\d{2}$/, "Horário inválido.").parse(fd.get("runAtTime")),
        frequency: z.enum(["DIARIA", "SEMANAL", "A_CADA_HORA"]).parse(fd.get("frequency")),
        unitId, params: params as Prisma.InputJsonValue,
      },
    });
    await audit({ type: "USUARIO", userId: user.id }, "automacao.editar", "Automation", a.id, undefined, unitId);
    return "Rotina salva.";
  }, "/automacoes");
}

export async function toggleAutomationAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, a } = await ownAutomation(str(fd, "id"));
    if (!a.active && a.kind === "PROMOCAO" && !(a.params as { approvedById?: string }).approvedById) throw new Error("Aprove a promoção antes de ativar.");
    await prisma.automation.update({ where: { id: a.id }, data: { active: !a.active } });
    await audit({ type: "USUARIO", userId: user.id }, a.active ? "automacao.pausar" : "automacao.ativar", "Automation", a.id, undefined, a.unitId);
    return a.active ? "Rotina pausada." : "Rotina ativada.";
  }, "/automacoes");
}

export async function approvePromoAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, a } = await ownAutomation(str(fd, "id"));
    if (user.role !== "ADMIN" && user.role !== "GERENTE") throw new ForbiddenError("Somente a gestão aprova promoções.");
    const p = (a.params ?? {}) as Record<string, unknown>;
    if (!String(p.oferta ?? "").trim()) throw new Error("Descreva a oferta antes de aprovar.");
    await prisma.automation.update({ where: { id: a.id }, data: { params: { ...p, approvedById: user.id, approvedAt: new Date().toISOString() } as Prisma.InputJsonValue } });
    await audit({ type: "USUARIO", userId: user.id }, "automacao.aprovar_promocao", "Automation", a.id, { oferta: String(p.oferta) }, a.unitId);
    return "Promoção aprovada.";
  }, "/automacoes");
}

export async function runNowAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const { user, a } = await ownAutomation(str(fd, "id"));
    if (!a.active) throw new Error("Ative a rotina antes de executar.");
    const r = await runAutomation(a);
    await audit({ type: "USUARIO", userId: user.id }, "automacao.executar", "Automation", a.id, r, a.unitId);
    return `Executada: ${r.eligible} elegíveis, ${r.sent} enviadas, ${r.skipped} ignoradas, ${r.failed} falharam.`;
  }, "/automacoes");
}

