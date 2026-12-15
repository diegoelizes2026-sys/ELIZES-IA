// Relatórios: monta as tabelas usadas na tela e na exportação (PDF/Excel).
import { prisma } from "./db";
import type { Table } from "./export";
import { brl } from "./export";
import {
  type Filters, dashboardKpis, financeSummary, attendanceReport, recoveryReport, byProfessional, revenueByUnit,
  messagingKpis, agentReport, attendantReport,
} from "./metrics";
import { formatDateTimeBR } from "./time";

export const REPORTS = {
  geral: "Resumo geral",
  atendimento: "Atendimento e conversões",
  agentes: "Agentes de IA",
  atendentes: "Atendentes",
  recuperacao: "Recuperação de clientes",
  profissionais: "Profissionais",
  unidades: "Unidades",
  agendamentos: "Agendamentos",
  financeiro: "Financeiro",
} as const;
export type ReportKind = keyof typeof REPORTS;

const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);
const STATUS_PT: Record<string, string> = { AGENDADO: "Agendado", CONFIRMADO: "Confirmado", CONCLUIDO: "Concluído", CANCELADO: "Cancelado", NAO_COMPARECEU: "Não compareceu" };

export async function buildReport(kind: ReportKind, organizationId: string, f: Filters): Promise<Table[]> {
  switch (kind) {
    case "geral": {
      const [k, m, fin] = await Promise.all([dashboardKpis(f), messagingKpis(organizationId, f), financeSummary(f)]);
      return [{
        title: "Indicadores do período", columns: ["Indicador", "Valor"],
        rows: [
          ["Mensagens recebidas", m.received], ["Mensagens enviadas", m.sent], ["Clientes atendidos (conversas)", m.clientsServed],
          ["Agendamentos pela IA", m.aiAppointments], ["Taxa de conversão (IA)", pct(m.conversionRate)], ["Transferências para a equipe", m.handoffs],
          ["Clientes cadastrados", k.totalClients], ["Clientes ativos", k.active], ["Clientes inativos", k.inactive], ["Clientes recuperados", k.recoveredClients],
          ["Agendamentos futuros", k.apptsFuture], ["Cancelamentos", k.cancels], ["Comparecimento", pct(k.attendanceRate)],
          ["Faturamento confirmado", brl(fin.confirmedCents)], ["Atendimentos concluídos", fin.visits], ["Ticket médio", brl(fin.avgTicketCents)],
          ["Faturamento estimado (agendamentos a realizar)", brl(fin.estimatedCents)], ["Faturamento recuperado", brl(k.recoveredRevenueCents)],
        ],
      }];
    }
    case "atendimento": {
      const [m, a] = await Promise.all([messagingKpis(organizationId, f), attendanceReport({ ...f })]);
      return [{
        title: "Atendimento", columns: ["Indicador", "Valor"],
        rows: [
          ["Mensagens recebidas", m.received], ["Mensagens enviadas", m.sent], ["Mensagens que falharam", m.failed],
          ["Clientes atendidos", m.clientsServed], ["Agendamentos pela IA", m.aiAppointments], ["Conversão", pct(m.conversionRate)],
          ["Transferências IA → equipe", m.handoffs], ["Tempo médio até a 1ª resposta", a.avgResponseSec == null ? "—" : `${Math.round(a.avgResponseSec)} s`],
          ["Agentes ativos", m.activeAgents], ["Números conectados", `${m.connectedNumbers} de ${m.totalNumbers}`],
        ],
      }];
    }
    case "agentes": {
      const rows = await agentReport(organizationId, f);
      return [{ title: "Agentes de IA", columns: ["Agente", "Status", "Execuções", "Respondeu", "Transferiu", "Erros", "Mensagens", "Agendamentos", "Tokens"],
        rows: rows.map((r) => [r.name, r.active ? "Ativo" : "Desativado", r.runs, r.replied, r.handoffs, r.errors, r.messages, r.appointments, r.tokens]) }];
    }
    case "atendentes": {
      const rows = await attendantReport(organizationId, f);
      return [{ title: "Atendentes", columns: ["Atendente", "Conversas assumidas", "Mensagens enviadas", "Agendamentos registrados"],
        rows: rows.map((r) => [r.name, r.conversations, r.messages, r.appointments]) }];
    }
    case "recuperacao": {
      const r = await recoveryReport(f);
      const camps = await prisma.campaign.findMany({ where: { organizationId, ...(f.unitIds ? { OR: [{ unitId: { in: f.unitIds } }, { unitId: null }] } : {}), createdAt: { lt: f.to } }, include: { recipients: { select: { status: true, recoveredCents: true } } }, orderBy: { createdAt: "desc" }, take: 50 });
      return [
        { title: "Operação Cliente de Volta", columns: ["Indicador", "Valor"], rows: [
          ["Clientes identificados", r.identified], ["Contatados", r.contacted], ["Responderam", r.responded], ["Agendaram", r.scheduled],
          ["Retornaram", r.returned], ["Taxa de retorno", pct(r.contacted ? r.returned / r.contacted : null)], ["Receita recuperada", brl(r.recoveredCents)],
        ] },
        { title: "Por campanha", columns: ["Campanha", "Status", "Lista", "Contatados", "Retornaram", "Receita"], rows: camps.map((c) => [
          c.name, c.status, c.recipients.length,
          c.recipients.filter((x) => ["ENVIADA", "RESPONDEU", "AGENDOU", "RETORNOU"].includes(x.status)).length,
          c.recipients.filter((x) => x.status === "RETORNOU").length, brl(c.recipients.reduce((s, x) => s + x.recoveredCents, 0)),
        ]) },
      ];
    }
    case "profissionais": {
      const rows = await byProfessional(f);
      return [{ title: "Profissionais", columns: ["Profissional", "Unidade", "Agendamentos", "Atendimentos", "Faltas", "Faturamento", "Ticket médio"],
        rows: rows.map((r) => [r.name, r.unit.replace("Barbearia Seu Elizes – ", ""), r.appointments, r.visits, r.noShows, brl(r.revenue * 100), brl(Math.round(r.avgTicket * 100))]) }];
    }
    case "unidades": {
      const rows = await revenueByUnit({ ...f, unitIds: f.unitIds });
      return [{ title: "Unidades", columns: ["Unidade", "Faturamento confirmado", "Estimado (a realizar)"], rows: rows.map((r) => [r.unit, brl(r.confirmed * 100), brl(r.estimated * 100)]) }];
    }
    case "agendamentos": {
      const appts = await prisma.appointment.findMany({
        where: { startsAt: { gte: f.from, lt: f.to }, ...(f.unitIds ? { unitId: { in: f.unitIds } } : {}), ...(f.professionalId ? { professionalId: f.professionalId } : {}), unit: { organizationId } },
        include: { client: true, professional: true, service: true, unit: true }, orderBy: { startsAt: "asc" }, take: 5000,
      });
      const by = (s: string) => appts.filter((a) => a.status === s).length;
      return [
        { title: "Resumo", columns: ["Status", "Quantidade"], rows: Object.entries(STATUS_PT).map(([k, l]) => [l, by(k)]) },
        { title: "Agendamentos", columns: ["Data/hora", "Unidade", "Cliente", "Serviço", "Profissional", "Origem", "Status"],
          rows: appts.map((a) => [formatDateTimeBR(a.startsAt), a.unit.name.replace("Barbearia Seu Elizes – ", ""), a.client.name, a.service.name, a.professional.name, a.source, STATUS_PT[a.status]]) },
      ];
    }
    case "financeiro": {
      const fin = await financeSummary(f);
      return [
        { title: "Financeiro", columns: ["Indicador", "Valor"], rows: [
          ["Faturamento confirmado (atendimentos concluídos)", brl(fin.confirmedCents)], ["Atendimentos", fin.visits], ["Ticket médio", brl(fin.avgTicketCents)],
          ["Faturamento estimado (agendamentos a realizar — não é receita)", brl(fin.estimatedCents)], ["Agendamentos a realizar", fin.estimatedCount],
          ["Atendimentos concluídos agendados pela IA", fin.aiConverted],
        ] },
        { title: "Receita recuperada por campanha", columns: ["Campanha", "Receita"], rows: fin.byCampaign.map((c) => [c.name, brl(c.cents)]) },
      ];
    }
  }
}
