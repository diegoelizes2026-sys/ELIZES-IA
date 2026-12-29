// ============================================================================
// Integração AppBarber — API de parceiros (OpenAPI "API AppBarber" 1.0.0)
// Base: https://api.appbarber.com · Autenticação: cabeçalho X-API-Key
// Somente endpoints documentados:
//   GET  /v1/establishment/branches   (teste de conexão / filiais)
//   GET  /v1/services                 (catálogo e preços)
//   GET  /v1/professional-list        (profissionais)
//   GET  /v1/professionals            (profissionais que fazem um serviço; service_code obrigatório)
//   GET  /v1/availability             (horários livres em uma data)
//   POST /v1/appointments             (criar agendamento)
//   GET  /v1/appointments/history     (agendamentos por período, até 31 dias)
// A documentação NÃO tem endpoint para cancelar ou remarcar: essas ações ficam
// com a recepção, direto no AppBarber (o sistema detecta cancelamentos na sincronização).
// Cada requisição bem-sucedida é cobrada pelo AppBarber; limite 1.000/h por chave.
// ============================================================================
import { prisma } from "./db";
import { getIntegration, logIntegration, setIntegrationStatus, type AppBarberConfig, type AppBarberSecrets, type AppBarberOperation } from "./integrations";
import { addDaysStr, todayStr, isValidDateStr, zonedToUtc } from "./time";
import { normalizePhone } from "./phone";

export const APPBARBER_DEFAULT_BASE = "https://api.appbarber.com";

export class AppBarberUnavailableError extends Error {
  constructor(public operation: AppBarberOperation, message?: string) {
    super(message ?? `A operação "${operation}" não está disponível na API do AppBarber. Encaminhe para a recepção concluir no AppBarber.`);
    this.name = "AppBarberUnavailableError";
  }
}

/** Dados de uma chamada com erro, para enviar ao suporte do AppBarber (sem a chave da API). */
export type AppBarberDiag = { path: string; at: string; status: number; rayId?: string; correlationId?: string; requestId?: string; errorCode?: string; body?: string };

export class AppBarberApiError extends Error {
  diag?: AppBarberDiag;
  constructor(message: string, public status: number, public errorCode?: number | string, public correlationId?: string, public rayId?: string) {
    super(message);
    this.name = "AppBarberApiError";
  }
  /** 422 com errorCode 2xxxx = regra de agendamento (choque de horário, antecedência...). */
  get isSchedulingRule() { return this.status === 422 && String(this.errorCode ?? "").startsWith("2"); }
}

export type OperationStatus = "ATIVA" | "SEM_SUPORTE_NA_API" | "NAO_ATIVADA";
export const APPBARBER_OPERATIONS: { op: AppBarberOperation; label: string; status: OperationStatus; note?: string }[] = [
  { op: "listServices", label: "Serviços e preços", status: "ATIVA", note: "GET /v1/services" },
  { op: "listProfessionals", label: "Profissionais e serviços que cada um faz", status: "ATIVA", note: "GET /v1/professional-list e /v1/professionals" },
  { op: "availableSlots", label: "Horários livres (consulta em tempo real)", status: "ATIVA", note: "GET /v1/availability" },
  { op: "createAppointment", label: "Criar agendamento", status: "ATIVA", note: "POST /v1/appointments" },
  { op: "listAppointments", label: "Detectar cancelamentos feitos no AppBarber", status: "ATIVA", note: "GET /v1/appointments/history" },
  { op: "cancelAppointment", label: "Cancelar / remarcar pelo sistema", status: "SEM_SUPORTE_NA_API", note: "A API não oferece esse endpoint: a recepção faz no AppBarber." },
  { op: "listClients", label: "Importar clientes", status: "ATIVA", note: "GET /v1/establishment/clients — sincronização manual restrita ao Shopping Eusébio." },
  { op: "clientHistory", label: "Histórico de visitas realizadas", status: "ATIVA", note: "GET /v1/appointments/history (status_type=2) — períodos manuais de até 31 dias no Shopping Eusébio." },
];
export const APPBARBER_IMPLEMENTED = APPBARBER_OPERATIONS.filter((o) => o.status === "ATIVA").map((o) => o.op);

async function load(organizationId: string) {
  return getIntegration<AppBarberConfig, AppBarberSecrets>(organizationId, "APPBARBER");
}

/** A API recusa emojis/caracteres de 4 bytes em campos de texto. */
export const safeText = (s: string, max = 500) => s.replace(/[\u{10000}-\u{10FFFF}]/gu, "").replace(/\s+/g, " ").trim().slice(0, max);

type Envelope<T> = { correlationId?: string; data?: T };

async function call<T>(organizationId: string, path: string, opts: { method?: "GET" | "POST" | "PUT"; query?: Record<string, string | number | undefined>; body?: unknown } = {}): Promise<T> {
  const { config, secrets } = await load(organizationId);
  if (!secrets.apiKey) throw new AppBarberApiError("Chave da API do AppBarber não configurada (Integrações → AppBarber).", 0, "NOT_CONFIGURED");

  const bridgeBase = process.env.APPBARBER_BRIDGE_ENDPOINT?.trim() || process.env.APPBARBER_BRIDGE_URL?.trim();
  const bridgeToken = process.env.APPBARBER_BRIDGE_TOKEN?.trim();
  if (bridgeBase && !bridgeToken) throw new AppBarberApiError("A ponte AppBarber está configurada, mas falta APPBARBER_BRIDGE_TOKEN na Vercel.", 0, "BRIDGE_NOT_CONFIGURED");

  let requestUrl: URL;
  let requestInit: RequestInit;
  if (bridgeBase) {
    try {
      const base = new URL(bridgeBase);
      if (base.protocol !== "https:" || base.username || base.password) throw new Error("URL inválida");
      requestUrl = new URL("/proxy", base);
    } catch {
      throw new AppBarberApiError("APPBARBER_BRIDGE_URL deve ser uma URL HTTPS válida.", 0, "BRIDGE_URL_INVALID");
    }
    requestInit = {
      method: "POST",
      headers: {
        "X-Bridge-Token": bridgeToken!,
        "X-API-Key": secrets.apiKey,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ path, method: opts.method ?? "GET", query: opts.query ?? {}, ...(opts.body !== undefined ? { body: opts.body } : {}) }),
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    };
  } else {
    const url = new URL(path, config.baseUrl || APPBARBER_DEFAULT_BASE);
    if (url.protocol !== "https:") throw new AppBarberApiError("A URL da API do AppBarber deve usar HTTPS.", 0, "NOT_HTTPS");
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    requestUrl = url;
    requestInit = {
      method: opts.method ?? "GET",
      headers: { "X-API-Key": secrets.apiKey, Accept: "application/json", "ngrok-skip-browser-warning": "1", ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    };
  }

  let res: Response;
  try {
    res = await fetch(requestUrl, requestInit);
  } catch (e) {
    throw new AppBarberApiError(`Falha de comunicação com o AppBarber: ${(e as Error).message}`, 0, "NETWORK");
  }
  const rawText = await res.text().catch(() => "");
  let json: Envelope<T> & { error?: string; message?: string; errorCode?: number; correlation_id?: string; requestId?: string } = {};
  try { json = rawText ? JSON.parse(rawText) : {}; } catch { /* corpo não-JSON: guardado em diag.body */ }
  if (!res.ok) {
    const hint: Record<number, string> = {
      401: "Chave recusada (ausente ou inválida).",
      403: "Acesso negado: chave inativa, saldo zerado ou IP não liberado pelo AppBarber.",
      429: "Limite de requisições do AppBarber atingido; tente em alguns minutos.",
    };
    const h = (k: string) => res.headers.get(k) ?? undefined;
    const rayId = h("cf-ray") ?? h("x-upstream-ray") ?? h("x-upstream-cf-ray") ?? undefined;
    const correlationId = json.correlationId ?? json.correlation_id ?? h("x-correlation-id") ?? h("x-upstream-correlation-id");
    const requestId = json.requestId ?? h("x-request-id") ?? h("x-amzn-requestid") ?? h("x-amz-cf-id") ?? h("x-upstream-request-id");
    const ids = [rayId ? `RayID ${rayId}` : "", correlationId ? `correlationId ${correlationId}` : "", requestId ? `requestId ${requestId}` : ""].filter(Boolean).join(", ");
    if (bridgeBase && /endpoint not allowed/i.test(String(json.error ?? json.message ?? rawText))) {
      const err = new AppBarberApiError(`Ponte (VPS) ${res.status}: o endpoint ${path} não está liberado na lista da ponte. A chamada não chegou ao AppBarber — libere esse caminho na VPS.`, res.status, "BRIDGE_ENDPOINT_NOT_ALLOWED");
      err.diag = { path, at: new Date().toISOString(), status: res.status, errorCode: "BRIDGE_ENDPOINT_NOT_ALLOWED", body: rawText.slice(0, 300) };
      throw err;
    }
    const err = new AppBarberApiError(`AppBarber ${res.status}: ${json.message ?? hint[res.status] ?? "erro"}${hint[res.status] && json.message ? ` — ${hint[res.status]}` : ""}${ids ? ` (${ids})` : ""}`, res.status, json.errorCode ?? json.error, correlationId, rayId);
    err.diag = {
      path, at: new Date().toISOString(), status: res.status, rayId, correlationId, requestId,
      errorCode: json.errorCode !== undefined || json.error !== undefined ? String(json.errorCode ?? json.error) : undefined,
      body: rawText ? rawText.split(secrets.apiKey).join("[chave]").replace(/\s+/g, " ").slice(0, 300) : undefined,
    };
    throw err;
  }
  // Diagnóstico (sem valores, só o formato) das consultas que o totem usa e que estão voltando vazias.
  if (path === "/v1/invoice/search" || path === "/v1/appointments/history" || path === "/v1/availability") {
    const d = (json as { data?: unknown }).data;
    console.info("[appbarber] formato", JSON.stringify({
      path, status: res.status, via: bridgeBase ? "ponte" : "direto", chaves: Object.keys(json ?? {}).slice(0, 10), tipoData: Array.isArray(d) ? "lista" : typeof d,
      itens: Array.isArray(d) ? d.length : undefined, camposItem: Array.isArray(d) && d[0] && typeof d[0] === "object" ? Object.keys(d[0]).slice(0, 20) : undefined,
      erroItem: Array.isArray(d) && d[0] && typeof d[0] === "object" ? (d[0] as { error?: unknown; error_code?: unknown; result?: unknown }).error_code ?? null : undefined,
      resultItem: Array.isArray(d) && d[0] && typeof d[0] === "object" ? String((d[0] as { result?: unknown }).result ?? "").slice(0, 80) : undefined,
      tamanho: rawText.length, query: Object.keys(opts.query ?? {}),
      ...(path === "/v1/availability" && Array.isArray(d) && !d.length ? { correlationId: (json as { correlationId?: string }).correlationId, avisoAppBarber: Object.fromEntries(Object.entries(json as Record<string, unknown>).filter(([k]) => k !== "data" && k !== "correlationId").map(([k, v]) => [k, String(v).slice(0, 120)])) } : {}),
      ...(path === "/v1/availability" && Array.isArray(d) ? {
        data: opts.query?.start_date, servico: opts.query?.service_code,
        porProfissional: (d as { employee_code?: unknown; available?: { scheduling_time?: string }[] }[]).slice(0, 15).map((e) => ({ cod: e.employee_code, livres: (e.available ?? []).length, primeiro: e.available?.[0]?.scheduling_time, ultimo: e.available?.[(e.available?.length ?? 1) - 1]?.scheduling_time, camposHorario: e.available?.[0] ? Object.keys(e.available[0]) : undefined })),
      } : {}),
    }));
  }
  return json.data as T;
}

/** IP de saída como o próprio servidor do AppBarber (Cloudflare) o vê — sem serviço de terceiros. */
async function egressIp(baseUrl?: string): Promise<string | null> {
  const bridgeBase = process.env.APPBARBER_BRIDGE_ENDPOINT?.trim() || process.env.APPBARBER_BRIDGE_URL?.trim();
  const bridgeToken = process.env.APPBARBER_BRIDGE_TOKEN?.trim();
  if (bridgeBase && !bridgeToken) return null;
  try {
    const url = bridgeBase
      ? new URL("/egress-ip", bridgeBase)
      : new URL("/cdn-cgi/trace", baseUrl || APPBARBER_DEFAULT_BASE);
    if (url.protocol !== "https:") return null;
    const res = await fetch(url, {
      headers: bridgeBase ? { "X-Bridge-Token": bridgeToken! } : { "ngrok-skip-browser-warning": "1" },
      signal: AbortSignal.timeout(bridgeBase ? 7000 : 5000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    if (bridgeBase) {
      const data = await res.json() as { ip?: string | null };
      return data.ip ?? null;
    }
    const m = (await res.text()).match(/^ip=(.+)$/m);
    return m ? m[1].trim() : null;
  } catch { return null; }
}

const toCents = (v: string | number | null | undefined) => Math.round(Number(String(v ?? "0").replace(",", ".")) * 100) || 0;
const clockToMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };

type AbService = { service_code: number; service_description: string; service_interval: number; service_value: string | null; service_image?: string | null };
type AbEmployee = { employee_code: number; employee_name: string; employee_nickname?: string | null; employee_image?: string | null };
/** Só aceita foto em HTTPS (o totem exibe direto no navegador). */
const safePhoto = (u: string | null | undefined) => (u && /^https:\/\/[^\s"'<>]+$/i.test(u) && u.length < 500 ? u : null);
type AbAvailability = AbEmployee & { available?: { scheduling_time: string; scheduling_value?: number | null }[] };
type AbCreated = { appointment_codes?: number[]; appointment_code?: number | string | null; error?: number; error_code?: number | null; result?: string | null; confirmation_link?: string | null };
type AbClient = {
  person_code: number;
  person_name?: string | null;
  person_email?: string | null;
  person_cellphone?: string | null;
  person_birth_date?: string | null;
  total_pages?: string | number;
};
type AbResult = { error?: number; error_code?: number | null; error_type?: string | null; result?: string | null };
export type AbInvoiceItem = { invoice_item_code?: number; item_description?: string | null; item_quantity?: number | null; item_value?: number | string | null; item_type?: string | null };
export type AbInvoiceSummary = { invoice_code?: number | string | null; invoice_date?: string | null; invoice_status?: string | null; total_value?: string | number | null; client_name?: string | null; client_phone?: string | null; error?: number; items?: AbInvoiceItem[] };
export type AbInvoiceDetail = { invoice_code?: number | string | null; invoice_value?: number | string | null; invoice_payed_value?: number | string | null; person_name?: string | null; payment_type_code?: number | null; error?: number };
/** "5585999998888" / "(85) 99999-8888" → "85999998888" (formato pedido pelo AppBarber, sem DDI). */
export function phoneWithoutDdi(phone: string) {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length > 11 && d.startsWith("55") ? d.slice(2) : d;
}
export type AbHistory = {
  appointment_code: number;
  /** A API em produção devolve o código como scheduling_code (a documentação diz appointment_code). */
  scheduling_code?: number | string | null;
  invoice_code?: number | string | null;
  scheduling_status?: string;
  client_name?: string | null;
  client_phone?: string | null;
  scheduling_start?: string;
  service_description?: string | null;
  service_value?: string | number | null;
  employee_name?: string | null;
  invoice_payment_type?: string | null;
};

/** Valor monetário do AppBarber: aceita 16522.9, "16522.90", "16.522,90" ou "R$ 10,00". */
export function moneyToCents(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) : null;
  const raw = String(v).replace(/\s|R\$/g, "");
  const norm = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const n = Number(norm);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

type AbCash = { cash_code?: number; cash_description?: string | null; cash_status?: string | null; cash_balance?: string | number | null; cash_initial_value?: string | number | null; cash_start_date?: string | null; cash_end_date?: string | null };
type AbFinancial = { balance?: number | string | null; inflows?: { total?: string | number | null; total_net?: string | number | null } | null; outflows?: { total?: string | number | null } | null };
type AbOpenInvoice = { invoice_code?: number | null; invoice_value?: number | string | null; error?: number };
type AbProduct = { item_code?: number; item_description?: string | null };

type Metric<T> = { ok: true; value: T } | { ok: false; error: string; diag?: AppBarberDiag };
export type DaySnapshot = {
  kind: "daySnapshot";
  unitId: string;
  unitName: string;
  date: string;
  fetchedAt: string;
  cash: Metric<{ registers: number; open: number; balanceCents: number; initialCents: number }>;
  billed: Metric<{ grossCents: number; netCents: number | null; outflowCents: number | null }>;
  openInvoices: Metric<{ count: number; totalCents: number }>;
  professionals: Metric<{ names: string[]; scheduled: number; done: number; doneValueCents?: number; clients?: number; perProfessional?: { name: string; done: number; scheduled: number; valueCents: number; clients?: number }[] }>;
  products: Metric<{ count: number }>;
  /** IP de saída visto pelo AppBarber no momento da consulta (só quando houve erro). */
  egressIp?: string | null;
}

async function metric<T>(fn: () => Promise<T>): Promise<Metric<T>> {
  try { return { ok: true, value: await fn() }; } catch (e) {
    const diag = e instanceof AppBarberApiError ? e.diag : undefined;
    return { ok: false, error: (e as Error).message.slice(0, 300), ...(diag ? { diag } : {}) };
  }
}

async function unitWithCode(unitId: string) {
  const unit = await prisma.unit.findUniqueOrThrow({ where: { id: unitId } });
  if (!unit.appbarberCode) throw new AppBarberUnavailableError("availableSlots", `Unidade ${unit.name} sem código de estabelecimento do AppBarber (Unidades → Código no AppBarber).`);
  return unit as typeof unit & { appbarberCode: number };
}

/** Professional/Service têm nome único por unidade: evita colisão ao importar. */
async function uniqueName(kind: "professional" | "service", unitId: string, name: string, code: number, selfId?: string) {
  const clash = kind === "professional"
    ? await prisma.professional.findFirst({ where: { unitId, name, NOT: selfId ? { id: selfId } : undefined } })
    : await prisma.service.findFirst({ where: { unitId, name, NOT: selfId ? { id: selfId } : undefined } });
  return clash && clash.appbarberId && clash.appbarberId !== String(code) ? `${name} (${code})` : name;
}

export const appBarber = {
  isImplemented(op: AppBarberOperation) {
    return APPBARBER_IMPLEMENTED.includes(op);
  },

  /** Teste real: lista as filiais de cada unidade configurada. */
  async testConnection(organizationId: string): Promise<{ ok: boolean; message: string }> {
    const units = await prisma.unit.findMany({ where: { organizationId, appbarberCode: { not: null } }, orderBy: { name: "asc" } });
    if (!units.length) {
      await setIntegrationStatus(organizationId, "APPBARBER", "NAO_CONFIGURADA", "Nenhuma unidade com código do AppBarber.");
      return { ok: false, message: "Informe o código do estabelecimento no AppBarber em pelo menos uma unidade (menu Unidades)." };
    }
    try {
      const lines: string[] = [];
      for (const u of units) {
        const branches = await call<{ establishment_code: number; establishment_name: string | null; establishment_status: string | null }[]>(organizationId, "/v1/establishment/branches", { query: { establishment_code: u.appbarberCode! } });
        const me = branches?.find((b) => b.establishment_code === u.appbarberCode);
        lines.push(`${u.name} → ${me?.establishment_name ?? `código ${u.appbarberCode}`}${me?.establishment_status ? ` (${me.establishment_status})` : ""}`);
        // Mostra as filiais com seus códigos, para preencher as outras unidades.
        const others = (branches ?? []).filter((b) => b.establishment_code !== u.appbarberCode);
        if (others.length) lines.push(`Filiais no AppBarber: ${others.map((b) => `${b.establishment_name ?? "sem nome"} = código ${b.establishment_code}`).join("; ")}`);
      }
      const ip = await egressIp((await load(organizationId)).config.baseUrl);
      const message = `Conectado ao AppBarber. ${lines.join(" · ")}${ip ? ` · IP de saída: ${ip}` : ""}`;
      await setIntegrationStatus(organizationId, "APPBARBER", "OK", null);
      await logIntegration(organizationId, "APPBARBER", "info", "Teste de conexão OK", { unidades: lines });
      return { ok: true, message };
    } catch (e) {
      const err = e as AppBarberApiError;
      const ip = err.status === 403 ? await egressIp((await load(organizationId)).config.baseUrl) : null;
      const message = ip ? `${err.message} — IP de saída do painel nesta tentativa: ${ip} (na Vercel esse IP muda; não é fixo).` : err.message;
      await setIntegrationStatus(organizationId, "APPBARBER", "ERRO", message);
      await logIntegration(organizationId, "APPBARBER", "error", "Teste de conexão falhou", { error: err.message, status: err.status ?? null, rayId: err.rayId ?? null, correlationId: err.correlationId ?? null, ipSaida: ip, em: new Date().toISOString() });
      return { ok: false, message };
    }
  },

  /**
   * Importa a lista de clientes do AppBarber somente para a unidade informada.
   * A API usa páginas começando em zero; cada página bem-sucedida é cobrada.
   * Consentimento de WhatsApp nunca é presumido a partir do cadastro do AppBarber.
   */
  async syncClients(organizationId: string, unitId: string, startPage = 0) {
    const unit = await unitWithCode(unitId);
    if (!unit.name.toLocaleLowerCase("pt-BR").includes("shopping")) {
      throw new AppBarberApiError("A importação via API está restrita à unidade Shopping Eusébio.", 400, "UNIT_SCOPE");
    }
    if (!Number.isInteger(startPage) || startPage < 0) {
      throw new AppBarberApiError("Informe uma página inicial válida (zero ou maior).", 400, "INVALID_PAGE");
    }

    // Lotes de 20 páginas por execução: evita ultrapassar o limite de 30 chamadas/minuto.
    const maxPagesPerRun = 20;
    let page = startPage;
    let totalPages: number | null = null;
    let created = 0, updated = 0, skippedNoCellphone = 0, skippedOtherUnit = 0, skippedConflict = 0;
    let processed = 0, pagesImported = 0;

    while (pagesImported < maxPagesPerRun) {
      const rows = (await call<AbClient[]>(organizationId, "/v1/establishment/clients", {
        query: { establishment_code: unit.appbarberCode, pages: page },
      })) ?? [];

      if (rows.length) {
        const advertised = Number(rows[0].total_pages ?? NaN);
        if (Number.isInteger(advertised) && advertised > 0) totalPages = advertised;
      }
      if (!rows.length) break;

      for (const row of rows) {
        processed++;
        const phone = normalizePhone(row.person_cellphone ?? "");
        const personCode = String(row.person_code ?? "");
        if (!phone || !/^\d+$/.test(personCode)) {
          skippedNoCellphone++;
          continue;
        }

        const sameCode = await prisma.client.findFirst({ where: { organizationId, appbarberId: personCode } });
        if (sameCode && sameCode.phone !== phone) {
          skippedConflict++;
          continue;
        }

        const existing = await prisma.client.findUnique({ where: { organizationId_phone: { organizationId, phone } } });
        if (existing && existing.unitId !== unitId) {
          skippedOtherUnit++;
          continue;
        }
        if (existing?.appbarberId && existing.appbarberId !== personCode) {
          skippedConflict++;
          continue;
        }

        const name = safeText(row.person_name || "Cliente AppBarber", 120);
        const email = row.person_email ? safeText(row.person_email, 160) : null;
        const birthRaw = String(row.person_birth_date ?? "").slice(0, 10);
        const birthDate = isValidDateStr(birthRaw) ? new Date(`${birthRaw}T00:00:00.000Z`) : null;

        if (existing) {
          await prisma.client.update({
            where: { id: existing.id },
            data: {
              name,
              email: email || existing.email,
              birthDate: birthDate ?? existing.birthDate,
              appbarberId: personCode,
            },
          });
          updated++;
        } else {
          await prisma.client.create({
            data: {
              organizationId,
              unitId,
              name,
              phone,
              email,
              birthDate,
              appbarberId: personCode,
              consentWhatsapp: false,
              consentAt: null,
              consentSource: null,
            },
          });
          created++;
        }
      }
      pagesImported++;
      page++;
      if (totalPages !== null && page >= totalPages) break;
    }

    const nextPage = totalPages !== null && page < totalPages ? page : null;
    const result = { pages: pagesImported, startPage, nextPage, totalPages, processed, created, updated, skippedNoCellphone, skippedOtherUnit, skippedConflict };
    await logIntegration(organizationId, "APPBARBER", "info", "Importação de clientes do AppBarber (Shopping Eusébio)", result);
    return result;
  },

  /**
   * Importa apenas atendimentos realizados e faturados, em um intervalo máximo de 31 dias.
   * O AppBarber não oferece consulta histórica em períodos maiores por chamada.
   */
  async syncClientHistory(organizationId: string, unitId: string, startDate: string, endDate: string) {
    const unit = await unitWithCode(unitId);
    if (!unit.name.toLocaleLowerCase("pt-BR").includes("shopping")) {
      throw new AppBarberApiError("A importação via API está restrita à unidade Shopping Eusébio.", 400, "UNIT_SCOPE");
    }
    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
      throw new AppBarberApiError("Informe datas válidas no formato AAAA-MM-DD.", 400, "INVALID_DATE");
    }
    const startMs = Date.parse(`${startDate}T00:00:00.000Z`);
    const endMs = Date.parse(`${endDate}T00:00:00.000Z`);
    const daySpan = (endMs - startMs) / 86400000;
    if (daySpan < 0 || daySpan > 30) {
      throw new AppBarberApiError("O histórico deve ser consultado em períodos de até 31 dias.", 400, "DATE_RANGE");
    }

    const rows = (await call<AbHistory[]>(organizationId, "/v1/appointments/history", {
      query: { establishment_code: unit.appbarberCode, start_date: startDate, end_date: endDate, status_type: 2 },
    })) ?? [];
    const { attributeRecovery } = await import("./booking");

    let visits = 0, clientsCreated = 0, duplicates = 0, skipped = 0, skippedOtherUnit = 0;
    const professionals = await prisma.professional.findMany({ where: { unitId } });

    for (const row of rows) {
      const status = String(row.scheduling_status ?? "").trim();
      const invoiceCode = String(row.invoice_code ?? "").trim();
      const phone = normalizePhone(row.client_phone ?? "");
      const start = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/.exec(String(row.scheduling_start ?? "").trim());
      const amountRaw = String(row.service_value ?? "").trim().replace(/\s|R\$/g, "");
      const amountNumber = Number(amountRaw.includes(",") ? amountRaw.replace(/\./g, "").replace(",", ".") : amountRaw);
      if ((status && !/realizado/i.test(status)) || !invoiceCode || !phone || !start || !Number.isFinite(amountNumber) || amountNumber < 0) {
        skipped++;
        continue;
      }

      const dateStr = `${start[3]}-${start[2]}-${start[1]}`;
      const hour = Number(start[4]), minute = Number(start[5]);
      if (!isValidDateStr(dateStr) || hour > 23 || minute > 59) {
        skipped++;
        continue;
      }
      const performedAt = zonedToUtc(dateStr, hour * 60 + minute, unit.timezone);
      const serviceName = safeText(row.service_description || "Atendimento", 120);
      const amountCents = Math.round(amountNumber * 100);

      let client = await prisma.client.findUnique({
        where: { organizationId_phone: { organizationId, phone } },
      });
      if (client && client.unitId !== unitId) {
        skippedOtherUnit++;
        continue;
      }
      if (!client) {
        client = await prisma.client.create({
          data: {
            organizationId,
            unitId,
            phone,
            name: safeText(row.client_name || "Cliente AppBarber", 120),
            consentWhatsapp: false,
          },
        });
        clientsCreated++;
      }

      const duplicate = await prisma.visit.findFirst({
        where: { clientId: client.id, performedAt, serviceName, amountCents },
      });
      if (duplicate) {
        duplicates++;
        continue;
      }
      const professionalName = safeText(row.employee_name || "", 120).toLocaleLowerCase("pt-BR");
      const professional = professionals.find((p) => p.name.toLocaleLowerCase("pt-BR") === professionalName);
      await prisma.$transaction(async (tx) => {
        const visit = await tx.visit.create({
          data: {
            unitId,
            clientId: client!.id,
            professionalId: professional?.id ?? null,
            serviceName,
            performedAt,
            amountCents,
            paymentMethod: row.invoice_payment_type ? safeText(row.invoice_payment_type, 80) : null,
            source: "APPBARBER",
          },
        });
        await attributeRecovery(tx, client!.id, visit.id, performedAt, amountCents);
      });
      visits++;
    }

    const result = { returned: rows.length, visits, clientsCreated, duplicates, skipped, skippedOtherUnit, startDate, endDate };
    await logIntegration(organizationId, "APPBARBER", "info", "Importação do histórico realizado do AppBarber (Shopping Eusébio)", result);
    return result;
  },

  /** Importa serviços, profissionais e quem faz o quê. Itens que sumiram do AppBarber ficam inativos. */
  async syncCatalog(organizationId: string, unitId: string) {
    const unit = await unitWithCode(unitId);
    const est = unit.appbarberCode;
    const services = (await call<AbService[]>(organizationId, "/v1/services", { query: { establishment_code: est } })) ?? [];
    const employees = (await call<AbEmployee[]>(organizationId, "/v1/professional-list", { query: { establishment_code: est } })) ?? [];

    const serviceIds = new Map<number, string>();
    for (const s of services) {
      const name = safeText(s.service_description || `Serviço ${s.service_code}`, 120);
      const existing = await prisma.service.findFirst({ where: { unitId, OR: [{ appbarberId: String(s.service_code) }, { name: { equals: name, mode: "insensitive" }, appbarberId: null }] } });
      const data = { name: await uniqueName("service", unitId, name, s.service_code, existing?.id), durationMin: Math.max(5, Number(s.service_interval) || 30), priceCents: toCents(s.service_value), active: true, appbarberId: String(s.service_code), imageUrl: safePhoto(s.service_image) };
      const row = existing ? await prisma.service.update({ where: { id: existing.id }, data }) : await prisma.service.create({ data: { ...data, unitId } });
      serviceIds.set(s.service_code, row.id);
    }
    const proIds = new Map<number, string>();
    for (const e of employees) {
      const name = safeText(e.employee_nickname || e.employee_name || `Profissional ${e.employee_code}`, 120).replace(/^\d+\s*-\s*/, "");
      const existing = await prisma.professional.findFirst({ where: { unitId, OR: [{ appbarberId: String(e.employee_code) }, { name: { equals: name, mode: "insensitive" }, appbarberId: null }] } });
      const data = { name: await uniqueName("professional", unitId, name, e.employee_code, existing?.id), active: true, appbarberId: String(e.employee_code), photoUrl: safePhoto(e.employee_image) };
      const row = existing ? await prisma.professional.update({ where: { id: existing.id }, data }) : await prisma.professional.create({ data: { ...data, unitId } });
      proIds.set(e.employee_code, row.id);
    }
    // Quem realiza cada serviço (uma consulta por serviço).
    let links = 0;
    for (const [code, serviceId] of serviceIds) {
      const pros = (await call<AbEmployee[]>(organizationId, "/v1/professionals", { query: { establishment_code: est, service_code: code } })) ?? [];
      await prisma.professionalService.deleteMany({ where: { serviceId } });
      for (const p of pros) {
        const professionalId = proIds.get(p.employee_code);
        if (!professionalId) continue;
        // A lista geral às vezes vem sem foto; a lista por serviço pode trazer.
        const photo = safePhoto(p.employee_image);
        if (photo) await prisma.professional.updateMany({ where: { id: professionalId, photoUrl: null }, data: { photoUrl: photo } });
        await prisma.professionalService.create({ data: { professionalId, serviceId } }).catch(() => undefined);
        links++;
      }
    }
    const deactivatedServices = await prisma.service.updateMany({ where: { unitId, appbarberId: { notIn: [...serviceIds.keys()].map(String) }, NOT: { appbarberId: null } }, data: { active: false } });
    const deactivatedPros = await prisma.professional.updateMany({ where: { unitId, appbarberId: { notIn: [...proIds.keys()].map(String) }, NOT: { appbarberId: null } }, data: { active: false } });
    return { services: serviceIds.size, professionals: proIds.size, links, deactivated: deactivatedServices.count + deactivatedPros.count };
  },

  /** Horários livres reais do AppBarber para um serviço em uma data. */
  async availability(organizationId: string, p: { unitId: string; serviceAppbarberId: string; dateStr: string }) {
    const unit = await unitWithCode(p.unitId);
    const rows = (await call<AbAvailability[]>(organizationId, "/v1/availability", { query: { establishment_code: unit.appbarberCode, start_date: p.dateStr, service_code: p.serviceAppbarberId } })) ?? [];
    return rows.map((r) => ({
      employeeCode: String(r.employee_code),
      name: r.employee_nickname || r.employee_name,
      slots: (r.available ?? []).map((a) => ({ minutes: clockToMin(a.scheduling_time), value: a.scheduling_value ?? null })),
    }));
  },

  /** Cria o agendamento no AppBarber. Só retorna com sucesso confirmado (error = 0 e código do agendamento). */
  async createAppointment(p: {
    organizationId: string; unitId: string; professionalAppbarberId: string | null; serviceAppbarberId: string | null;
    durationMin: number; localDateTime: string; clientName: string; clientPhone: string; observation?: string;
    /** Serviços adicionais no mesmo atendimento (o AppBarber aceita vários em services[]). */
    extraServices?: { appbarberId: string; durationMin: number }[];
  }): Promise<{ id: string; confirmationLink: string | null }> {
    const unit = await unitWithCode(p.unitId);
    if (!p.professionalAppbarberId || !p.serviceAppbarberId) {
      throw new AppBarberUnavailableError("createAppointment", "Profissional ou serviço ainda não sincronizado com o AppBarber. Rode a sincronização ou encaminhe para a recepção.");
    }
    const phone = p.clientPhone.replace(/\D/g, "");
    const data = await call<AbCreated>(p.organizationId, "/v1/appointments", {
      method: "POST",
      body: {
        customer_phone: Number(phone),
        customer_name: safeText(p.clientName),
        establishment_code: unit.appbarberCode,
        observation: safeText(p.observation ?? "Agendado pelo WhatsApp (SEU ELIZES IA)"),
        start_date: p.localDateTime,
        professionals: [{ professional_code: Number(p.professionalAppbarberId) }],
        services: [{ service_code: Number(p.serviceAppbarberId), duration: p.durationMin }, ...(p.extraServices ?? []).map((x) => ({ service_code: Number(x.appbarberId), duration: x.durationMin }))],
      },
    });
    const code = data?.appointment_codes?.[0] ?? (data?.appointment_code != null ? String(data.appointment_code).split(",")[0] : null);
    if (!data || (data.error ?? 0) !== 0 || !code) {
      throw new AppBarberApiError(`AppBarber não confirmou o agendamento${data?.result ? `: ${data.result}` : ""}.`, 200, data?.error_code ?? undefined);
    }
    await logIntegration(p.organizationId, "APPBARBER", "info", "Agendamento criado no AppBarber", { codigo: String(code), unidade: unit.name, inicio: p.localDateTime });
    return { id: String(code), confirmationLink: data.confirmation_link ?? null };
  },

  /** Agendamentos da unidade num período (máx. 31 dias). status_type: 1 Agendado, 2 Realizado, 3 Cancelado, 4 Bloqueado, 5 Ausente. */
  async appointmentsInRange(organizationId: string, unitId: string, startDate: string, endDate: string, statusType: 1 | 2 | 3 | 4 | 5 = 1): Promise<AbHistory[]> {
    const unit = await unitWithCode(unitId);
    return ((await call<AbHistory[]>(organizationId, "/v1/appointments/history", { query: { establishment_code: unit.appbarberCode, start_date: startDate, end_date: endDate, status_type: statusType } })) ?? [])
      .map((r) => (r && r.appointment_code == null && r.scheduling_code != null && /^\d+$/.test(String(r.scheduling_code)) ? { ...r, appointment_code: Number(r.scheduling_code) } : r))
      .filter((r) => r && r.appointment_code != null);
  },

  /** PUT /v1/appointments/{code}/status — 3 = "No local" (check-in). Só retorna se o AppBarber confirmar (error = 0). */
  async setAppointmentStatus(organizationId: string, unitId: string, appointmentCode: string, statusType: 1 | 2 | 3) {
    const unit = await unitWithCode(unitId);
    if (!/^\d+$/.test(appointmentCode)) throw new AppBarberApiError("Código de agendamento inválido.", 0, "INVALID");
    const data = await call<AbResult>(organizationId, `/v1/appointments/${appointmentCode}/status`, { method: "PUT", body: { establishment_code: unit.appbarberCode, status_type: statusType } });
    if (!data || (data.error ?? 0) !== 0) throw new AppBarberApiError(`AppBarber não confirmou a mudança de status${data?.result ? `: ${data.result}` : ""}.`, 200, data?.error_code ?? undefined);
    return data.result ?? "ok";
  },

  /** GET /v1/invoice/search — comandas do cliente pelo telefone (DDD + número, sem 55). */
  async searchInvoices(organizationId: string, unitId: string, phone: string): Promise<AbInvoiceSummary[]> {
    const unit = await unitWithCode(unitId);
    const local = phoneWithoutDdi(phone);
    if (local.length < 10) throw new AppBarberApiError("Telefone inválido.", 0, "INVALID");
    return ((await call<AbInvoiceSummary[]>(organizationId, "/v1/invoice/search", { query: { establishment_code: unit.appbarberCode, customer_phone: local } })) ?? [])
      .filter((r) => r && r.invoice_code != null && !r.error);
  },

  /** GET /v1/invoice/{code} — dados atuais da comanda (valor total e quanto já foi pago). */
  async getInvoice(organizationId: string, unitId: string, invoiceCode: string): Promise<AbInvoiceDetail> {
    const unit = await unitWithCode(unitId);
    if (!/^\d+$/.test(invoiceCode)) throw new AppBarberApiError("Código de comanda inválido.", 0, "INVALID");
    const data = await call<AbInvoiceDetail>(organizationId, `/v1/invoice/${invoiceCode}`, { query: { establishment_code: unit.appbarberCode } });
    if (!data || data.invoice_code == null) throw new AppBarberApiError("Comanda não encontrada no AppBarber.", 404, "INVOICE_NOT_FOUND");
    return data;
  },

  /** GET /v1/payment-types — formas de pagamento cadastradas no AppBarber (para mapear Pix/crédito/débito). */
  async paymentTypes(organizationId: string, unitId: string): Promise<{ code: number; description: string; isCard: boolean }[]> {
    const unit = await unitWithCode(unitId);
    const rows = (await call<{ payment_type_code?: number; payment_type_description?: string; payment_is_card?: number; error?: number }[]>(organizationId, "/v1/payment-types", { query: { establishment_code: unit.appbarberCode } })) ?? [];
    return rows.filter((r) => r.payment_type_code != null && !r.error).map((r) => ({ code: Number(r.payment_type_code), description: String(r.payment_type_description ?? r.payment_type_code), isCard: r.payment_is_card === 1 }));
  },

  /**
   * PUT /v1/invoice/{code} — registra o pagamento e lança no caixa (insert_cash = 1).
   * Chamar SOMENTE depois que o Mercado Pago confirmou o pagamento por consulta (GET).
   */
  async payInvoice(organizationId: string, unitId: string, invoiceCode: string, p: { valueCents: number; paymentTypeCode: number }) {
    const unit = await unitWithCode(unitId);
    if (!/^\d+$/.test(invoiceCode)) throw new AppBarberApiError("Código de comanda inválido.", 0, "INVALID");
    if (!Number.isInteger(p.valueCents) || p.valueCents <= 0) throw new AppBarberApiError("Valor inválido.", 0, "INVALID");
    const data = await call<AbResult>(organizationId, `/v1/invoice/${invoiceCode}`, {
      method: "PUT",
      body: { establishment_code: unit.appbarberCode, insert_cash: 1, payment_value: p.valueCents / 100, payment_type_code: p.paymentTypeCode, installment_quantity: 1, periodicity: 30 },
    });
    if (!data || (data.error ?? 0) !== 0) throw new AppBarberApiError(`AppBarber não confirmou o fechamento da comanda${data?.result ? `: ${data.result}` : ""}.`, 200, data?.error_code ?? undefined);
    await logIntegration(organizationId, "APPBARBER", "info", "Comanda paga pelo totem", { comanda: invoiceCode, unidade: unit.name, valor: p.valueCents, forma: p.paymentTypeCode });
    return data.result ?? "ok";
  },

  async cancelAppointment(_: { organizationId: string; unitId: string; appbarberId: string }): Promise<void> {
    throw new AppBarberUnavailableError("cancelAppointment", "A API do AppBarber não permite cancelar ou remarcar. Faça no AppBarber; o sistema reconhece o cancelamento na próxima sincronização.");
  },

  /** Marca como cancelados aqui os agendamentos cancelados no AppBarber (próximos 31 dias). */
  async syncCancellations(organizationId: string, unitId: string) {
    const unit = await unitWithCode(unitId);
    const start = todayStr(unit.timezone);
    const cancelled = (await call<AbHistory[]>(organizationId, "/v1/appointments/history", { query: { establishment_code: unit.appbarberCode, start_date: start, end_date: addDaysStr(start, 30), status_type: 3 } })) ?? [];
    const codes = cancelled.map((c) => String(c.appointment_code));
    if (!codes.length) return 0;
    const r = await prisma.appointment.updateMany({
      where: { unitId, appbarberId: { in: codes }, status: { in: ["AGENDADO", "CONFIRMADO"] } },
      data: { status: "CANCELADO", cancelledAt: new Date(), cancelReason: "Cancelado no AppBarber" },
    });
    return r.count;
  },

  /**
   * Resumo do dia de uma unidade, só com GETs documentados (cada chamada é cobrada):
   * caixa (/v1/establishment/cash), faturado (/v1/reports/financial), comandas abertas (/v1/invoice),
   * profissionais com atendimento (/v1/appointments/history status 1 e 2) e produtos (/v1/products).
   * A API não devolve quantidade em estoque — isso não é inventado aqui.
   */
  async daySnapshot(organizationId: string, unitId: string, date?: string): Promise<DaySnapshot> {
    const unit = await unitWithCode(unitId);
    const code = unit.appbarberCode;
    const day = date ?? todayStr(unit.timezone);
    if (!isValidDateStr(day)) throw new AppBarberApiError("Data inválida.", 400, "INVALID_DATE");
    const histQ = (status_type: number) => ({ establishment_code: code, start_date: day, end_date: day, status_type });

    const [cash, billed, openInvoices, professionals, products] = await Promise.all([
      metric(async () => {
        const rows = (await call<AbCash[]>(organizationId, "/v1/establishment/cash", { query: { establishment_code: code, cash_date: day } })) ?? [];
        return {
          registers: rows.length,
          open: rows.filter((r) => /aberto/i.test(String(r.cash_status ?? ""))).length,
          balanceCents: rows.reduce((t, r) => t + (moneyToCents(r.cash_balance) ?? 0), 0),
          initialCents: rows.reduce((t, r) => t + (moneyToCents(r.cash_initial_value) ?? 0), 0),
        };
      }),
      metric(async () => {
        const rows = (await call<AbFinancial[]>(organizationId, "/v1/reports/financial", { query: { establishment_code: code, start_date: day, end_date: day } })) ?? [];
        const sum = (f: (r: AbFinancial) => unknown) => rows.some((r) => moneyToCents(f(r)) !== null) ? rows.reduce((t, r) => t + (moneyToCents(f(r)) ?? 0), 0) : null;
        return { grossCents: sum((r) => r.inflows?.total) ?? 0, netCents: sum((r) => r.inflows?.total_net), outflowCents: sum((r) => r.outflows?.total) };
      }),
      metric(async () => {
        const start = zonedToUtc(day, 0, unit.timezone);
        const end = new Date(zonedToUtc(addDaysStr(day, 1), 0, unit.timezone).getTime() - 1000);
        const rows = ((await call<AbOpenInvoice[]>(organizationId, "/v1/invoice", { query: { establishment_code: code, start_date: start.toISOString().replace(/\.\d{3}Z$/, "Z"), end_date: end.toISOString().replace(/\.\d{3}Z$/, "Z") } })) ?? [])
          .filter((r) => r.invoice_code != null && !r.error);
        return { count: rows.length, totalCents: rows.reduce((t, r) => t + (moneyToCents(r.invoice_value) ?? 0), 0) };
      }),
      metric(async () => {
        const [scheduled, done] = await Promise.all([
          call<AbHistory[]>(organizationId, "/v1/appointments/history", { query: histQ(1) }),
          call<AbHistory[]>(organizationId, "/v1/appointments/history", { query: histQ(2) }),
        ]);
        const per = new Map<string, { name: string; done: number; scheduled: number; valueCents: number }>();
        const row = (r: AbHistory) => {
          const name = String(r.employee_name ?? "").trim() || "Sem profissional";
          let p = per.get(name);
          if (!p) per.set(name, (p = { name, done: 0, scheduled: 0, valueCents: 0 }));
          return p;
        };
        for (const r of scheduled ?? []) row(r).scheduled++;
        let doneValueCents = 0;
        // Cliente atendido = telefone (ou nome) distinto entre os atendimentos realizados: corte + barba do mesmo cliente conta 1.
        const clientKey = (r: AbHistory) => (String(r.client_phone ?? "").replace(/\D/g, "") || String(r.client_name ?? "").trim().toLowerCase() || `ag:${r.appointment_code}`);
        const clientsBy = new Map<string, Set<string>>();
        const allClients = new Set<string>();
        for (const r of done ?? []) {
          const p = row(r); p.done++;
          const v = moneyToCents(r.service_value) ?? 0; p.valueCents += v; doneValueCents += v;
          const k = clientKey(r); allClients.add(k);
          if (!clientsBy.has(p.name)) clientsBy.set(p.name, new Set());
          clientsBy.get(p.name)!.add(k);
        }
        const perProfessional = [...per.values()].map((p) => ({ ...p, clients: clientsBy.get(p.name)?.size ?? 0 }))
          .sort((a, b) => b.done + b.scheduled - (a.done + a.scheduled) || a.name.localeCompare(b.name, "pt-BR"));
        const names = perProfessional.map((p) => p.name).filter((n) => n !== "Sem profissional").sort((a, b) => a.localeCompare(b, "pt-BR"));
        return { names, scheduled: (scheduled ?? []).length, done: (done ?? []).length, doneValueCents, clients: allClients.size, perProfessional };
      }),
      metric(async () => ({ count: ((await call<AbProduct[]>(organizationId, "/v1/products", { query: { establishment_code: code } })) ?? []).filter((p) => p.item_code != null).length })),
    ]);
    const anyFailed = [cash, billed, openInvoices, professionals, products].some((m) => !m.ok);
    const ip = anyFailed ? await egressIp((await load(organizationId)).config.baseUrl) : undefined;
    return { kind: "daySnapshot", unitId, unitName: unit.name, date: day, fetchedAt: new Date().toISOString(), cash, billed, openInvoices, professionals, products, ...(anyFailed ? { egressIp: ip } : {}) };
  },

  /** Sincronização das unidades com agenda no AppBarber. */
  async sync(organizationId: string): Promise<{ ran: AppBarberOperation[]; message: string }> {
    const { secrets } = await load(organizationId);
    if (!secrets.apiKey) return { ran: [], message: "AppBarber não configurado (falta a chave da API)." };
    const units = await prisma.unit.findMany({ where: { organizationId, appbarberCode: { not: null } }, orderBy: { name: "asc" } });
    if (!units.length) return { ran: [], message: "Nenhuma unidade com código do AppBarber." };
    const parts: string[] = [];
    let failed = false;
    for (const u of units) {
      try {
        const c = await this.syncCatalog(organizationId, u.id);
        const cancelled = u.agendaSource === "APPBARBER" ? await this.syncCancellations(organizationId, u.id) : 0;
        parts.push(`${u.name}: ${c.services} serviços, ${c.professionals} profissionais${c.deactivated ? `, ${c.deactivated} inativados` : ""}${cancelled ? `, ${cancelled} cancelamentos` : ""}`);
      } catch (e) {
        failed = true;
        parts.push(`${u.name}: ERRO — ${(e as Error).message}`);
        await logIntegration(organizationId, "APPBARBER", "error", `Sincronização falhou (${u.name})`, { error: (e as Error).message });
      }
    }
    const message = `Sincronização ${failed ? "com erros" : "concluída"}. ${parts.join(" · ")}`;
    await setIntegrationStatus(organizationId, "APPBARBER", failed ? "ERRO" : "OK", failed ? message.slice(0, 500) : null, { lastSyncAt: new Date() });
    await logIntegration(organizationId, "APPBARBER", failed ? "warn" : "info", message.slice(0, 500));
    return { ran: ["listServices", "listProfessionals", "listAppointments"], message };
  },
};
