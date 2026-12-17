// Construtor de agentes: valores padrão e utilidades.
import type { AgentKind } from "@prisma/client";

export const AGENT_KIND_LABEL: Record<AgentKind, string> = {
  ATENDIMENTO: "Atendimento",
  AGENDAMENTO: "Agendamento",
  RECUPERACAO: "Recuperação de clientes",
  PERSONALIZADO: "Personalizado",
};

const READ = ["listar_unidades", "listar_servicos", "listar_profissionais", "consultar_horarios", "meu_cadastro", "salvar_nome", "registrar_consentimento"];
const BOOK = ["criar_agendamento", "meus_agendamentos", "cancelar_agendamento", "remarcar_agendamento"];

export const DEFAULT_AGENT_TOOLS: Record<AgentKind, string[]> = {
  ATENDIMENTO: [...READ, "meus_agendamentos"],
  AGENDAMENTO: [...READ, ...BOOK],
  RECUPERACAO: [...READ, ...BOOK, "registrar_interesse_retorno"],
  PERSONALIZADO: ["listar_unidades", "listar_servicos"],
};

export const EFFORTS = [
  { value: "low", label: "Baixo (mais rápido e econômico)" },
  { value: "medium", label: "Médio" },
  { value: "high", label: "Alto (casos complexos)" },
];

export const MODELS = [
  { value: "gpt-6.2-sol", label: "GPT-6.2 Sol (recomendado — equilíbrio)" },
  { value: "gpt-6-luna", label: "GPT-6 Luna (mais econômico)" },
  { value: "gpt-6.3-astra", label: "GPT-6.3 Astra (mais avançado)" },
  { value: "gpt-6.1-terra", label: "GPT-6.1 Terra (rápido)" },
];

export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
