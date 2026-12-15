import { registerJob, runDueJobs, enqueueJob } from "./jobs";
import { replyToConversation } from "./ai/assistant";
import { processCampaignBatch } from "./campaigns";
import { runDueAutomations } from "./automations";
import { appBarber } from "./appbarber";
import { prisma } from "./db";
import { runFlows, runScheduledFlows, type FlowEvent } from "./flows";
import type { AppBarberConfig } from "./integrations";

let registered = false;
export function registerHandlers() {
  if (registered) return;
  registered = true;
  registerJob("ai.reply", async (p) => { await replyToConversation(String(p.conversationId)); });
  registerJob("campaign.send", async (p) => {
    const r = await processCampaignBatch(String(p.campaignId));
    // Lotes espaçados respeitam limites de envio da Meta.
    return r.done ? undefined : { requeueInMs: 30000 };
  });
  registerJob("automations.run", async () => { await runDueAutomations(); });
  registerJob("flow.event", async (p) => { await runFlows(p as unknown as FlowEvent); });
  registerJob("flows.scheduled", async () => { await runScheduledFlows(); });
  registerJob("appbarber.sync", async (p) => { await appBarber.sync(String(p.organizationId)); });
}

/** Um "tique" do agendador: enfileira tarefas periódicas e executa a fila. */
export async function tick(now = new Date()) {
  registerHandlers();
  const minuteKey = now.toISOString().slice(0, 16);
  await enqueueJob("automations.run", {}, { uniqueKey: `automations:${minuteKey.slice(0, 15)}` }); // a cada ~10 min
  await enqueueJob("flows.scheduled", {}, { uniqueKey: `flows:${minuteKey.slice(0, 15)}` });
  for (const ab of await prisma.integration.findMany({ where: { provider: "APPBARBER" } })) {
    const cfg = (ab.config ?? {}) as AppBarberConfig;
    if (!cfg.syncIntervalMin || cfg.syncIntervalMin <= 0) continue; // padrão: somente manual (requisições são cobradas)
    const slot = Math.floor(now.getTime() / (cfg.syncIntervalMin * 60000));
    await enqueueJob("appbarber.sync", { organizationId: ab.organizationId }, { uniqueKey: `appbarber.sync:${ab.organizationId}:${slot}` });
  }
  return runDueJobs(25);
}
