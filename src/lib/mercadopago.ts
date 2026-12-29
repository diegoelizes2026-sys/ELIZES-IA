import { getIntegration } from "./integrations";

/**
 * Mercado Pago Point (maquininha) pela API de Orders — documentação oficial:
 *   POST /v1/orders (type "point")        criar cobrança na maquininha
 *   GET  /v1/orders/{id}                  consultar (fonte da verdade do pagamento)
 *   POST /v1/orders/{id}/cancel           cancelar (status created / at_terminal)
 *   GET  /terminals/v1/list               listar maquininhas da conta
 *   PATCH /terminals/v1/setup             colocar a maquininha em modo PDV
 * O Access Token fica só no servidor (criptografado em Integrações). Nunca vai para o navegador.
 */
export const MP_BASE = "https://api.mercadopago.com";

export type MercadoPagoConfig = Record<string, never>;
export type MercadoPagoSecrets = { accessToken?: string };

export type TotemMethod = "PIX" | "CREDITO" | "DEBITO";
/** config.payment_method.default_type da order Point: restringe o que a maquininha aceita. */
export const METHOD_TO_DEFAULT_TYPE: Record<TotemMethod, "qr" | "credit_card" | "debit_card"> = {
  PIX: "qr",
  CREDITO: "credit_card",
  DEBITO: "debit_card",
};
export const METHOD_LABEL: Record<TotemMethod, string> = { PIX: "Pix", CREDITO: "Cartão de crédito", DEBITO: "Cartão de débito" };

export class MercadoPagoError extends Error {
  name = "MercadoPagoError";
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export type MpTerminal = { id: string; pos_id?: number; store_id?: string; external_pos_id?: string; operating_mode?: string };
export type MpOrderPayment = {
  id?: string;
  amount?: string;
  paid_amount?: string;
  status?: string;
  status_detail?: string;
  reference_id?: string;
  payment_method?: { id?: string; type?: string; installments?: number | string };
};
export type MpOrder = {
  id: string;
  type?: string;
  external_reference?: string;
  status?: string;
  status_detail?: string;
  total_paid_amount?: string;
  config?: { point?: { terminal_id?: string } };
  transactions?: { payments?: MpOrderPayment[] };
};

/** Centavos → "50.00" (a API exige string com até duas casas). */
export const centsToAmount = (cents: number) => (cents / 100).toFixed(2);
/** "50.00" / "50" / 50 → 5000. */
export const amountToCents = (v: string | number | undefined | null) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

/** Formato exigido pela documentação: TIPO__SERIE, ex.: NEWLAND_N950__SBX0000001. */
export const isTerminalId = (s: string) => /^[A-Z0-9_]+__[A-Za-z0-9]+$/.test(s);

async function token(organizationId: string) {
  const { secrets } = await getIntegration<MercadoPagoConfig, MercadoPagoSecrets>(organizationId, "MERCADOPAGO");
  if (!secrets.accessToken) throw new MercadoPagoError("Access Token do Mercado Pago não configurado (Totem → Mercado Pago).", 0, "NOT_CONFIGURED");
  return secrets.accessToken;
}

async function mpCall<T>(
  organizationId: string,
  path: string,
  opts: { method?: "GET" | "POST" | "PATCH"; body?: unknown; idempotencyKey?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; data: T }> {
  const accessToken = await token(organizationId);
  let res: Response;
  try {
    res = await fetch(new URL(path, MP_BASE), {
      method: opts.method ?? "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(opts.idempotencyKey ? { "X-Idempotency-Key": opts.idempotencyKey } : {}),
        ...(opts.headers ?? {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
  } catch (e) {
    throw new MercadoPagoError(`Falha de comunicação com o Mercado Pago: ${(e as Error).message}`, 0, "NETWORK");
  }
  const raw = await res.text().catch(() => "");
  let json: unknown = {};
  try { json = raw ? JSON.parse(raw) : {}; } catch { /* corpo não-JSON */ }
  if (!res.ok) {
    const j = json as { message?: string; error?: string; errors?: { code?: string; message?: string; details?: string[] }[] };
    const first = j.errors?.[0];
    const code = first?.code ?? j.error;
    const msg = first?.message ?? j.message ?? raw.split(accessToken).join("[token]").slice(0, 200);
    const hint: Record<number, string> = {
      401: "Access Token recusado. Confira se colou o token de PRODUÇÃO.",
      403: "Sem permissão para essa ação (a maquininha precisa estar vinculada a uma loja e caixa no Mercado Pago).",
      404: "Não encontrado no Mercado Pago.",
      409: "Conflito: já existe uma cobrança em andamento nessa maquininha.",
    };
    throw new MercadoPagoError(`Mercado Pago ${res.status}: ${msg || hint[res.status] || "erro"}${hint[res.status] && msg ? ` — ${hint[res.status]}` : ""}`, res.status, code);
  }
  return { status: res.status, data: json as T };
}

export type OrderState = "AGUARDANDO" | "APROVADO" | "FALHOU" | "CANCELADO" | "VERIFICAR";

/**
 * Lê a order consultada por GET e decide. Só é APROVADO quando:
 * status "processed", a referência é a nossa e o valor pago bate com o cobrado.
 * Qualquer divergência vira VERIFICAR (a recepção confere na maquininha) — nunca aprova por suposição.
 */
export function interpretOrder(order: MpOrder, expected: { externalReference: string; amountCents: number }): { state: OrderState; detail: string } {
  if (order.external_reference !== expected.externalReference) return { state: "VERIFICAR", detail: "Referência da cobrança não confere." };
  const status = order.status ?? "";
  const pay = order.transactions?.payments?.[0];
  switch (status) {
    case "created":
    case "at_terminal":
      return { state: "AGUARDANDO", detail: status === "at_terminal" ? "Na maquininha, aguardando o cliente." : "Enviada para a maquininha." };
    case "processed": {
      const paid = amountToCents(pay?.paid_amount ?? order.total_paid_amount ?? pay?.amount);
      if (paid === null || paid !== expected.amountCents) return { state: "VERIFICAR", detail: `Valor pago (${paid ?? "?"}) diferente do cobrado (${expected.amountCents}).` };
      if (pay?.status && !["processed", "approved"].includes(pay.status)) return { state: "VERIFICAR", detail: `Pagamento com status ${pay.status}.` };
      return { state: "APROVADO", detail: order.status_detail ?? "processed" };
    }
    case "canceled":
    case "expired":
      return { state: "CANCELADO", detail: order.status_detail ?? status };
    case "failed":
      return { state: "FALHOU", detail: pay?.status_detail ?? order.status_detail ?? "failed" };
    case "action_required":
      return { state: "VERIFICAR", detail: "A maquininha pede confirmação: veja o resultado na tela dela." };
    default:
      return { state: "VERIFICAR", detail: `Status desconhecido: ${status || "vazio"}.` };
  }
}

export const mercadoPago = {
  async listTerminals(organizationId: string): Promise<MpTerminal[]> {
    const { data } = await mpCall<{ data?: { terminals?: MpTerminal[] } }>(organizationId, "/terminals/v1/list?limit=50&offset=0");
    return data.data?.terminals ?? [];
  },

  async setPdvMode(organizationId: string, terminalId: string): Promise<string | undefined> {
    if (!isTerminalId(terminalId)) throw new MercadoPagoError("ID da maquininha inválido (formato TIPO__SERIE).", 0, "INVALID_TERMINAL");
    const { data } = await mpCall<{ terminals?: { id: string; operating_mode?: string }[] }>(organizationId, "/terminals/v1/setup", {
      method: "PATCH",
      body: { terminals: [{ id: terminalId, operating_mode: "PDV" }] },
    });
    return data.terminals?.find((t) => t.id === terminalId)?.operating_mode;
  },

  async createPointOrder(organizationId: string, p: { externalReference: string; idempotencyKey: string; amountCents: number; terminalId: string; method: TotemMethod; description: string }): Promise<MpOrder> {
    if (!Number.isInteger(p.amountCents) || p.amountCents <= 0) throw new MercadoPagoError("Valor inválido para cobrança.", 0, "INVALID_AMOUNT");
    const { data } = await mpCall<MpOrder>(organizationId, "/v1/orders", {
      method: "POST",
      idempotencyKey: p.idempotencyKey,
      body: {
        type: "point",
        external_reference: p.externalReference,
        expiration_time: "PT5M",
        description: p.description.slice(0, 150),
        transactions: { payments: [{ amount: centsToAmount(p.amountCents) }] },
        config: {
          point: { terminal_id: p.terminalId, print_on_terminal: "no_ticket" },
          payment_method: { default_type: METHOD_TO_DEFAULT_TYPE[p.method] },
        },
      },
    });
    if (!data?.id) throw new MercadoPagoError("O Mercado Pago não devolveu o número da cobrança.", 200, "NO_ORDER_ID");
    return data;
  },

  async getOrder(organizationId: string, orderId: string): Promise<MpOrder> {
    const { data } = await mpCall<MpOrder>(organizationId, `/v1/orders/${encodeURIComponent(orderId)}`);
    return data;
  },

  /** 200 = cancelada; 202 = pedido aceito, a maquininha confirma depois. */
  async cancelOrder(organizationId: string, orderId: string, idempotencyKey: string): Promise<{ accepted: boolean; status?: string }> {
    const { status, data } = await mpCall<MpOrder>(organizationId, `/v1/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      idempotencyKey,
      headers: { "x-allow-cancelable-status": "at_terminal" },
    });
    return { accepted: status === 200 || status === 202, status: data?.status };
  },
};
