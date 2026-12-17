-- Campo livre para a gestão orientar o processo de análise e decisão do agente.
ALTER TABLE "Agent"
  ADD COLUMN "reasoningInstructions" TEXT NOT NULL DEFAULT '';
