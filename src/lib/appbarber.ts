// ============================================================================
// Integração AppBarber
// ----------------------------------------------------------------------------
// SITUAÇÃO: não encontramos documentação pública oficial da API do AppBarber.
// Por isso NENHUM endpoint foi inventado. Este módulo:
//   - guarda URL/credenciais (criptografadas) e testa a conexão de verdade
//     (requisição HTTP à URL configurada, mostrando o status retornado);
//   - expõe as operações como métodos que lançam AppBarberUnavailableError
//     até que a documentação oficial seja obtida e cada método implementado;
//   - o sistema funciona com a agenda própria (Unit.agendaSource = LOCAL) e
//     permite importar clientes/histórico exportados do AppBarber (CSV/XLSX).
// Para implementar: preencha os métodos abaixo seguindo a documentação oficial.
// ============================================================================
import { getIntegration, logIntegration, setIntegrationStatus, type AppBarberConfig, type AppBarberSecrets, type AppBarberOperation } from "./integrations";

export class AppBarberUnavailableError extends Error {
  constructor(public operation: AppBarberOperation) {
    super(
      `A operação "${operation}" do AppBarber ainda não está disponível: falta a documentação oficial da API e a liberação de acesso. ` +
        `Encaminhe para a recepção concluir no AppBarber.`,
    );
    this.name = "AppBarberUnavailableError";
  }
}

/** Operações efetivamente implementadas (vazio até haver documentação oficial). */
export const APPBARBER_IMPLEMENTED: AppBarberOperation[] = [];

export const APPBARBER_OPERATIONS: { op: AppBarberOperation; label: string }[] = [
  { op: "listClients", label: "Consultar / importar clientes" },
  { op: "clientHistory", label: "Histórico de visitas" },
  { op: "listProfessionals", label: "Consultar profissionais" },
  { op: "listServices", label: "Consultar serviços e preços" },
  { op: "listAppointments", label: "Consultar agenda / agendamentos" },
  { op: "availableSlots", label: "Consultar horários livres" },
  { op: "createAppointment", label: "Criar agendamento" },
  { op: "cancelAppointment", label: "Cancelar / alterar agendamento" },
];

async function load(organizationId: string) {
  return getIntegration<AppBarberConfig, AppBarberSecrets>(organizationId, "APPBARBER");
}

export const appBarber = {
  isImplemented(op: AppBarberOperation) {
    return APPBARBER_IMPLEMENTED.includes(op);
  },

  /** Teste real: faz uma requisição à URL configurada e registra o resultado. */
  async testConnection(organizationId: string): Promise<{ ok: boolean; message: string }> {
    const { config, secrets } = await load(organizationId);
    if (!config.baseUrl) {
      await setIntegrationStatus(organizationId, "APPBARBER", "NAO_CONFIGURADA", "URL da API não informada.");
      return { ok: false, message: "Informe a URL da API do AppBarber." };
    }
    let url: URL;
    try {
      url = new URL((config.healthPath || "/").replace(/^\/?/, "/"), config.baseUrl);
    } catch {
      return { ok: false, message: "URL inválida." };
    }
    if (url.protocol !== "https:") return { ok: false, message: "Use uma URL https://." };
    const headers: Record<string, string> = { Accept: "application/json" };
    if (secrets.apiKey) {
      headers[config.authHeader || "Authorization"] = config.authPrefix ? `${config.authPrefix} ${secrets.apiKey}` : secrets.apiKey;
    } else if (secrets.username && secrets.password) {
      headers.Authorization = "Basic " + Buffer.from(`${secrets.username}:${secrets.password}`).toString("base64");
    }
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000), redirect: "manual" });
      const ok = res.status >= 200 && res.status < 300;
      const message = ok
        ? `Servidor respondeu HTTP ${res.status}. Conexão estabelecida — as operações ainda precisam ser implementadas conforme a documentação oficial.`
        : `Servidor respondeu HTTP ${res.status} ${res.statusText}. ${res.status === 401 || res.status === 403 ? "Credenciais recusadas." : ""}`;
      await setIntegrationStatus(organizationId, "APPBARBER", ok ? "OK" : "ERRO", ok ? null : message);
      await logIntegration(organizationId, "APPBARBER", ok ? "info" : "error", "Teste de conexão", { url: url.origin + url.pathname, status: res.status });
      return { ok, message };
    } catch (e) {
      const message = `Falha de comunicação: ${(e as Error).message}`;
      await setIntegrationStatus(organizationId, "APPBARBER", "ERRO", message);
      await logIntegration(organizationId, "APPBARBER", "error", "Teste de conexão falhou", { error: (e as Error).message });
      return { ok: false, message };
    }
  },

  // ---- Operações (implementar a partir da documentação oficial) ----
  async createAppointment(_: {
    organizationId: string; unitId: string; clientAppbarberId: string | null; professionalAppbarberId: string | null; serviceAppbarberId: string | null;
    startsAt: Date; clientName: string; clientPhone: string;
  }): Promise<{ id: string }> {
    throw new AppBarberUnavailableError("createAppointment");
  },
  async cancelAppointment(_: { organizationId: string; unitId: string; appbarberId: string }): Promise<void> {
    throw new AppBarberUnavailableError("cancelAppointment");
  },
  async listClients(): Promise<never> {
    throw new AppBarberUnavailableError("listClients");
  },

  /** Sincronização automática: executa as operações implementadas e registra erros. */
  async sync(organizationId: string): Promise<{ ran: AppBarberOperation[]; message: string }> {
    const { row, config } = await load(organizationId);
    if (!row || !config.baseUrl) return { ran: [], message: "AppBarber não configurado." };
    if (APPBARBER_IMPLEMENTED.length === 0) {
      const message = "Sincronização não executada: nenhuma operação da API do AppBarber foi implementada (aguardando documentação oficial).";
      await logIntegration(organizationId, "APPBARBER", "warn", message);
      return { ran: [], message };
    }
    // Quando houver operações implementadas, chamá-las aqui e atualizar lastSyncAt.
    await setIntegrationStatus(organizationId, "APPBARBER", "OK", null, { lastSyncAt: new Date() });
    return { ran: APPBARBER_IMPLEMENTED, message: "Sincronização concluída." };
  },
};
