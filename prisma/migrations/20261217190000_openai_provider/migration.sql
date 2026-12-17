-- Add the OpenAI provider without removing the legacy Claude provider.
ALTER TYPE "Provider" ADD VALUE 'OPENAI';

-- Existing agents were configured for Claude models; switch them to the default OpenAI model.
ALTER TABLE "Agent" ALTER COLUMN "model" SET DEFAULT 'gpt-6.2-sol';
UPDATE "Agent" SET "model" = 'gpt-6.2-sol' WHERE "model" LIKE 'claude-%';
