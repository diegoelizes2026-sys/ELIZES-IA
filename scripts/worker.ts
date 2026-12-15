// Processo de fundo: executa a fila (respostas da IA, campanhas, automações, fluxos, sincronização) a cada 15s.
// Uso: npm run worker   (mantenha 1+ instância rodando em produção; a fila é segura para vários workers)
import { tick } from "../src/lib/worker";
import { prisma } from "../src/lib/db";

let stopping = false;
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });

async function main() {
  console.log(`[worker] iniciado ${new Date().toISOString()}`);
  while (!stopping) {
    try {
      const r = await tick();
      const failed = r.filter((x) => !x.ok);
      if (r.length) console.log(`[worker] ${r.length} tarefas, ${failed.length} falhas`, failed.map((f) => `${f.type}: ${f.error}`));
    } catch (e) {
      console.error("[worker] erro no ciclo", e);
    }
    await new Promise((res) => setTimeout(res, 15000));
  }
  await prisma.$disconnect();
  console.log("[worker] encerrado");
}
main();
