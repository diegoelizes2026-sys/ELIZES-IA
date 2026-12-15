import type { BadgeColor } from "@/components/ui";

export const STATUS: Record<string, { label: string; color: BadgeColor }> = {
  RASCUNHO: { label: "Rascunho", color: "gray" }, AGUARDANDO_APROVACAO: { label: "Aguardando aprovação", color: "yellow" },
  APROVADA: { label: "Aprovada", color: "blue" }, ENVIANDO: { label: "Enviando", color: "orange" },
  CONCLUIDA: { label: "Concluída", color: "green" }, CANCELADA: { label: "Cancelada", color: "red" },
};
