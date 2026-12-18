// Parâmetros da IA por unidade — no mesmo formato da tela "Parâmetros da IA" da Lifty.
// Ficam em Unit.settings.aiParams (sem migração de banco) e entram nas instruções do agente:
// a gestão preenche os campos e a IA passa a usar esses dados ao atender cada unidade.
import type { Unit } from "@prisma/client";

export const AI_PARAM_FIELDS = [
  { key: "nome_loja", label: "nome_loja", hint: "Nome da unidade como a IA deve falar para o cliente.", rows: 2 },
  { key: "site_loja", label: "site_loja", hint: "Link do aplicativo ou site de agendamento.", rows: 2 },
  { key: "contatos_e_horarios", label: "contatos_e_horarios", hint: "Telefone, endereço, como chegar e horários de funcionamento.", rows: 5 },
  { key: "cumprimento_inicial", label: "cumprimento_inicial", hint: "Como a IA cumprimenta o cliente no primeiro contato.", rows: 4 },
  { key: "confirmacao_agendamento", label: "confirmacao_agendamento", hint: "Mensagem enviada quando o horário é confirmado. Use [nome do cliente], [data escolhida], [horário escolhido], [profissional], [serviço] e [unidade].", rows: 5 },
  { key: "encerramento", label: "encerramento", hint: "Como a IA se despede ao final do atendimento.", rows: 4 },
  { key: "instrucoes_adicionais", label: "instrucoes_adicionais", hint: "Regras e orientações extras (atrasos, pagamentos, crianças, planos…).", rows: 6 },
] as const;

export type AiParamKey = (typeof AI_PARAM_FIELDS)[number]["key"];
export type AiParams = Partial<Record<AiParamKey, string>>;

const MAX_LEN = 4000;

export function unitAiParams(settings: unknown): AiParams {
  const raw = ((settings ?? {}) as { aiParams?: unknown }).aiParams;
  if (!raw || typeof raw !== "object") return {};
  const out: AiParams = {};
  for (const f of AI_PARAM_FIELDS) {
    const v = (raw as Record<string, unknown>)[f.key];
    if (typeof v === "string" && v.trim()) out[f.key] = v.trim();
  }
  return out;
}

/** Normaliza o que veio do formulário (só campos conhecidos, texto limitado). */
export function cleanAiParams(input: Record<string, unknown>): AiParams {
  const out: AiParams = {};
  for (const f of AI_PARAM_FIELDS) {
    const v = input[f.key];
    if (typeof v === "string" && v.trim()) out[f.key] = v.trim().slice(0, MAX_LEN);
  }
  return out;
}

type UnitLike = Pick<Unit, "id" | "name" | "settings" | "appbarberCode">;

/** Bloco de instruções com os parâmetros das unidades (a unidade da conversa vem marcada). */
export function unitParamsPrompt(units: UnitLike[], currentUnitId?: string | null) {
  const blocks = units
    .map((u) => ({ u, p: unitAiParams(u.settings) }))
    .filter(({ p }) => Object.keys(p).length)
    .sort((a, b) => Number(b.u.id === currentUnitId) - Number(a.u.id === currentUnitId))
    .map(({ u, p }) => {
      const lines = [`### ${p.nome_loja || u.name}${u.id === currentUnitId ? " (unidade desta conversa)" : ""}`];
      if (p.nome_loja) lines.push(`nome_loja: ${p.nome_loja}`);
      if (u.appbarberCode) lines.push(`codigo_empresa (AppBarber): ${u.appbarberCode}`);
      if (p.site_loja) lines.push(`site_loja: ${p.site_loja}`);
      if (p.contatos_e_horarios) lines.push(`contatos_e_horarios:\n${p.contatos_e_horarios}`);
      if (p.cumprimento_inicial) lines.push(`cumprimento_inicial (use como modelo na primeira resposta da conversa, adaptando "bom dia", "boa tarde" ou "boa noite" ao horário atual):\n${p.cumprimento_inicial}`);
      if (p.confirmacao_agendamento) lines.push(`confirmacao_agendamento: enviada automaticamente pelo sistema quando o agendamento é criado; não a repita.`);
      if (p.encerramento) lines.push(`encerramento (use como modelo ao se despedir, quando o atendimento terminar):\n${p.encerramento}`);
      if (p.instrucoes_adicionais) lines.push(`instrucoes_adicionais (siga sempre nesta unidade):\n${p.instrucoes_adicionais}`);
      return lines.join("\n");
    });
  if (!blocks.length) return "";
  return `PARÂMETROS DA IA POR UNIDADE (informações oficiais cadastradas pela gestão; valem como a base de conhecimento, abaixo das regras fixas; ao falar de uma unidade, use os dados dela):\n${blocks.join("\n\n")}`;
}

/** Modelo de confirmação da unidade, aceitando os marcadores da Lifty ([nome do cliente]…) e {{nome}}. */
export function confirmationTemplate(settings: unknown): string | null {
  const t = unitAiParams(settings).confirmacao_agendamento;
  if (!t) return null;
  const map: [RegExp, string][] = [
    [/\[\s*nome( do cliente)?\s*\]/gi, "{{nome}}"],
    [/\[\s*data( escolhida)?\s*\]/gi, "{{data}}"],
    [/\[\s*hor[aá]rio( escolhido)?\s*\]/gi, "{{horario}}"],
    [/\[\s*profissional\s*\]/gi, "{{profissional}}"],
    [/\[\s*servi[cç]o\s*\]/gi, "{{servico}}"],
    [/\[\s*unidade\s*\]/gi, "{{unidade}}"],
  ];
  const body = map.reduce((s, [re, v]) => s.replace(re, v), t);
  // Garante que o cliente receba dia e hora mesmo se o modelo não tiver os marcadores.
  return /\{\{\s*(data|horario)\s*\}\}/.test(body) ? body : `${body}\n📅 {{data}} às {{horario}} · {{profissional}}`;
}
