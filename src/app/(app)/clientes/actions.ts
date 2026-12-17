"use server";
import { assertUser, assertUnit } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { normalizePhone } from "@/lib/phone";
import { audit } from "@/lib/audit";
import { importRows, parseSheet } from "@/lib/import";
import { appBarber } from "@/lib/appbarber";

export async function saveClientAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("clients.manage");
    const id = optStr(fd, "id");
    const name = str(fd, "name");
    const phone = normalizePhone(str(fd, "phone"));
    if (name.length < 2) throw new Error("Informe o nome.");
    if (!phone) throw new Error("Telefone inválido. Use DDD + número.");
    const unitId = str(fd, "unitId");
    assertUnit(user, unitId);
    const birth = optStr(fd, "birthDate");
    const consent = fd.get("consentWhatsapp") === "on";
    const data = { name, phone, unitId, email: optStr(fd, "email"), birthDate: birth ? new Date(birth) : null, vip: fd.get("vip") === "on", notes: optStr(fd, "notes") };
    if (id) {
      const before = await prisma.client.findUniqueOrThrow({ where: { id } });
      assertUnit(user, before.unitId);
      await prisma.client.update({
        where: { id },
        data: { ...data, consentWhatsapp: consent, ...(consent && !before.consentWhatsapp ? { consentAt: new Date(), consentSource: "painel", optOutAt: null } : {}) },
      });
      await audit({ type: "USUARIO", userId: user.id }, "cliente.editar", "Client", id, { consentimento: consent }, unitId);
      return "Cliente atualizado.";
    }
    if (await prisma.client.findUnique({ where: { organizationId_phone: { organizationId: user.organizationId, phone } } })) throw new Error("Já existe cliente com este telefone.");
    const c = await prisma.client.create({ data: { ...data, organizationId: user.organizationId, consentWhatsapp: consent, consentAt: consent ? new Date() : null, consentSource: "painel" } });
    await audit({ type: "USUARIO", userId: user.id }, "cliente.cadastrar", "Client", c.id, { nome: name }, unitId);
    return "Cliente cadastrado.";
  }, "/clientes");
}

export async function optOutAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("clients.manage");
    const c = await prisma.client.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    assertUnit(user, c.unitId);
    const optOut = fd.get("mode") === "out";
    await prisma.client.update({ where: { id: c.id }, data: optOut ? { optOutAt: new Date(), consentWhatsapp: false } : { optOutAt: null } });
    await audit({ type: "USUARIO", userId: user.id }, optOut ? "cliente.descadastro" : "cliente.recadastro", "Client", c.id, undefined, c.unitId);
    return optOut ? "Cliente descadastrado das mensagens automáticas." : "Descadastro removido (o cliente pediu para voltar a receber).";
  }, "/clientes");
}

/** LGPD: anonimiza dados pessoais mantendo o histórico financeiro agregado. */
export async function anonymizeAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("users.manage");
    const c = await prisma.client.findUniqueOrThrow({ where: { id: str(fd, "id") } });
    const future = await prisma.appointment.count({ where: { clientId: c.id, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gt: new Date() } } });
    if (future) throw new Error("Cancele os agendamentos futuros antes de anonimizar.");
    await prisma.$transaction([
      prisma.client.update({ where: { id: c.id }, data: { name: "Cliente anonimizado", phone: `anon-${c.id}`, email: null, birthDate: null, notes: null, consentWhatsapp: false, optOutAt: new Date() } }),
      prisma.message.updateMany({ where: { conversation: { clientId: c.id } }, data: { body: "[removido a pedido do titular — LGPD]" } }),
      prisma.conversation.updateMany({ where: { clientId: c.id }, data: { phone: `anon-${c.id}` } }),
    ]);
    await audit({ type: "USUARIO", userId: user.id }, "cliente.anonimizar_lgpd", "Client", c.id, undefined, c.unitId);
    return "Dados pessoais anonimizados.";
  }, "/clientes");
}

export async function importAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("clients.manage");
    const unitId = str(fd, "unitId");
    assertUnit(user, unitId);
    const file = fd.get("file");
    if (!(file instanceof File) || !file.size) throw new Error("Selecione o arquivo CSV ou XLSX.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Arquivo muito grande (máx. 10 MB).");
    const unit = await prisma.unit.findUniqueOrThrow({ where: { id: unitId } });
    const rows = await parseSheet(file);
    if (!rows.length) throw new Error("Planilha vazia ou sem cabeçalho.");
    const kind = str(fd, "kind") === "historico" ? "historico" : "clientes";
    const r = await importRows(kind, rows, unitId, { type: "USUARIO", userId: user.id }, unit.timezone);
    const err = r.errors.length ? ` ${r.errors.length} linha(s) com erro: ${r.errors.slice(0, 5).join("; ")}${r.errors.length > 5 ? "…" : ""}` : "";
    return kind === "clientes" ? `Importação concluída: ${r.created} novos, ${r.updated} atualizados.${err}` : `Importação concluída: ${r.visits} atendimentos registrados.${err}`;
  }, ["/clientes", "/crm"]);
}


/** Importação manual da base de clientes, limitada ao Shopping Eusébio. */
export async function syncAppBarberClientsAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("clients.manage");
    const unitId = str(fd, "unitId");
    assertUnit(user, unitId);
    const unit = await prisma.unit.findFirst({ where: { id: unitId, organizationId: user.organizationId } });
    if (!unit || !unit.name.toLocaleLowerCase("pt-BR").includes("shopping")) {
      throw new Error("Esta sincronização está restrita à unidade Shopping Eusébio.");
    }
    const rawPage = fd.get("startPage");
    const startPage = rawPage == null || String(rawPage).trim() === "" ? 0 : Number(rawPage);
    if (!Number.isInteger(startPage) || startPage < 0) throw new Error("Informe uma página inicial válida (zero ou maior).");
    let r;
    try {
      r = await appBarber.syncClients(user.organizationId, unitId, startPage);
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : "Falha ao importar clientes do AppBarber.");
    }
    const next = r.nextPage === null
      ? "Importação concluída."
      : `Para continuar, informe ${r.nextPage} no campo Página inicial e clique novamente.`;
    const total = r.totalPages === null ? "Total de páginas não informado pela API." : `Total informado: ${r.totalPages} páginas.`;
    return `Shopping Eusébio: páginas ${r.pages ? `${r.startPage} a ${r.startPage + r.pages - 1}` : "nenhuma"} consultadas. ${total} ${r.created} novos, ${r.updated} atualizados. Ignorados: ${r.skippedNoCellphone} sem celular, ${r.skippedOtherUnit} vinculados a outra unidade, ${r.skippedConflict} com conflito. Consentimento de WhatsApp não foi presumido. ${next}`;
  }, ["/clientes", "/crm", "/clientes/importar"]);
}

/** Importa histórico realizado em um período máximo de 31 dias, exclusivamente no Shopping Eusébio. */
export async function syncAppBarberHistoryAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("clients.manage");
    const unitId = str(fd, "unitId");
    assertUnit(user, unitId);
    const unit = await prisma.unit.findFirst({ where: { id: unitId, organizationId: user.organizationId } });
    if (!unit || !unit.name.toLocaleLowerCase("pt-BR").includes("shopping")) {
      throw new Error("Esta sincronização está restrita à unidade Shopping Eusébio.");
    }
    const startDate = str(fd, "startDate");
    const endDate = str(fd, "endDate");
    try {
      const r = await appBarber.syncClientHistory(user.organizationId, unitId, startDate, endDate);
      return `Histórico do Shopping Eusébio (${startDate} a ${endDate}): ${r.visits} atendimento(s) importado(s), ${r.clientsCreated} cliente(s) criado(s), ${r.duplicates} duplicado(s) ignorado(s), ${r.skipped} registro(s) incompleto(s) ignorado(s), ${r.skippedOtherUnit} telefone(s) já vinculado(s) a outra unidade.`;
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : "Falha ao importar histórico do AppBarber.");
    }
  }, ["/clientes", "/crm", "/clientes/importar"]);
}
