-- Parâmetros explícitos de fontes, estratégia de resposta e fallback dos agentes.
ALTER TABLE "Agent"
  ADD COLUMN "informationSource" TEXT NOT NULL DEFAULT 'SYSTEM_AND_KNOWLEDGE',
  ADD COLUMN "reasoningPolicy" TEXT NOT NULL DEFAULT 'CONSULT_AND_VALIDATE',
  ADD COLUMN "unknownAnswerPolicy" TEXT NOT NULL DEFAULT 'ASK_OR_HANDOFF';

-- Garantir que novos agentes usem o modelo padrão OpenAI configurado pelo projeto.
ALTER TABLE "Agent" ALTER COLUMN "model" SET DEFAULT 'gpt-6.2-sol';
