import ExcelJS from "exceljs";
import { prisma } from "./db";
import { normalizePhone } from "./phone";
import { attributeRecovery } from "./booking";
import { audit, type Actor } from "./audit";
import { zonedToUtc, isValidDateStr } from "./time";

/** Lê CSV (; ou ,) ou XLSX e devolve linhas com cabeçalhos normalizados (minúsculos, sem acento). */
export async function parseSheet(file: File): Promise<Record<string, string>[]> {
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, "_");
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    const rows: Record<string, string>[] = [];
    let headers: string[] = [];
    ws.eachRow((row, i) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v && typeof v === "object" && "text" in (v as object) ? String((v as { text: string }).text) : String(v ?? "").trim()));
      if (i === 1) headers = vals.map(norm);
      else rows.push(Object.fromEntries(headers.map((h, j) => [h, vals[j] ?? ""])));
    });
    return rows;
  }
  const text = (await file.text()).replace(/^﻿/, "");
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = (lines[0].match(/;/g)?.length ?? 0) >= (lines[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const split = (line: string) => {
    const out: string[] = []; let cur = "", q = false;
    for (const ch of line) {
      if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ""; } else cur += ch;
    }
    out.push(cur);
    return out.map((s) => s.trim());
  };
  const headers = split(lines[0]).map(norm);
  return lines.slice(1).map((l) => { const v = split(l); return Object.fromEntries(headers.map((h, i) => [h, v[i] ?? ""])); });
}

function parseDate(s: string): string | null {
  s = s.trim();
  if (isValidDateStr(s.slice(0, 10))) return s.slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (m) { const d = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; return isValidDateStr(d) ? d : null; }
  return null;
}
function parseMoney(s: string) {
  const raw = s.replace(/\s|R\$/g, "");
  const v = Number(raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw);
  return Number.isFinite(v) ? Math.round(v * 100) : null;
}
const yes = (s?: string) => /^(s|sim|y|yes|1|true|x)$/i.test((s ?? "").trim());

export type ImportResult = { created: number; updated: number; visits: number; errors: string[] };

/**
 * Clientes: colunas nome, telefone, [email], [nascimento], [consentimento]
 * Histórico: colunas telefone, data, servico, [profissional], valor
 */
export async function importRows(kind: "clientes" | "historico", rows: Record<string, string>[], unitId: string, actor: Actor, tz: string): Promise<ImportResult> {
  const res: ImportResult = { created: 0, updated: 0, visits: 0, errors: [] };
  const pros = await prisma.professional.findMany({ where: { unitId } });
  const { organizationId } = await prisma.unit.findUniqueOrThrow({ where: { id: unitId } });
  for (const [i, r] of rows.entries()) {
    const line = i + 2;
    const phone = normalizePhone(r.telefone ?? r.celular ?? r.whatsapp ?? "");
    if (!phone) { res.errors.push(`Linha ${line}: telefone inválido`); continue; }
    try {
      if (kind === "clientes") {
        const name = (r.nome ?? r.cliente ?? "").trim();
        if (!name) { res.errors.push(`Linha ${line}: nome vazio`); continue; }
        const birth = r.nascimento || r.data_nascimento ? parseDate(r.nascimento || r.data_nascimento) : null;
        const existing = await prisma.client.findUnique({ where: { organizationId_phone: { organizationId, phone } } });
        const consent = yes(r.consentimento);
        if (existing) {
          await prisma.client.update({ where: { id: existing.id }, data: { name, email: r.email || existing.email, birthDate: birth ? new Date(birth) : existing.birthDate, ...(consent && !existing.optOutAt ? { consentWhatsapp: true, consentAt: new Date(), consentSource: "importacao" } : {}) } });
          res.updated++;
        } else {
          await prisma.client.create({ data: { organizationId, name, phone, unitId, email: r.email || null, birthDate: birth ? new Date(birth) : null, consentWhatsapp: consent, consentAt: consent ? new Date() : null, consentSource: "importacao" } });
          res.created++;
        }
      } else {
        const client = await prisma.client.findUnique({ where: { organizationId_phone: { organizationId, phone } } });
        if (!client) { res.errors.push(`Linha ${line}: cliente ${phone} não cadastrado (importe clientes primeiro)`); continue; }
        const date = parseDate(r.data ?? "");
        const amount = parseMoney(r.valor ?? "");
        const serviceName = (r.servico ?? r.serviço ?? "").trim() || "Atendimento";
        if (!date || amount == null) { res.errors.push(`Linha ${line}: data ou valor inválido`); continue; }
        const pro = pros.find((p) => p.name.toLowerCase() === (r.profissional ?? "").trim().toLowerCase());
        const performedAt = zonedToUtc(date, 12 * 60, tz);
        const dup = await prisma.visit.findFirst({ where: { clientId: client.id, performedAt, serviceName, amountCents: amount } });
        if (dup) continue;
        await prisma.$transaction(async (tx) => {
          const v = await tx.visit.create({ data: { unitId, clientId: client.id, professionalId: pro?.id ?? null, serviceName, performedAt, amountCents: amount, source: "IMPORTACAO" } });
          await attributeRecovery(tx, client.id, v.id, performedAt, amount);
        });
        res.visits++;
      }
    } catch (e) {
      res.errors.push(`Linha ${line}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  await audit(actor, `importacao.${kind}`, "Import", null, { ...res, errors: res.errors.length }, unitId);
  return res;
}
