import { Prisma } from "@prisma/client";
import { prisma } from "./db";

export async function enqueueJob(type: string, payload: Prisma.InputJsonValue, opts: { runAt?: Date; uniqueKey?: string; maxAttempts?: number } = {}) {
  try {
    return await prisma.job.create({
      data: { type, payload, runAt: opts.runAt ?? new Date(), uniqueKey: opts.uniqueKey ?? null, maxAttempts: opts.maxAttempts ?? 5 },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null; // já enfileirado
    throw e;
  }
}

type Handler = (payload: Record<string, unknown>) => Promise<void | { requeueInMs?: number }>;
const handlers = new Map<string, Handler>();
export function registerJob(type: string, fn: Handler) { handlers.set(type, fn); }

/** Reivindica jobs vencidos com FOR UPDATE SKIP LOCKED (seguro com vários workers). */
async function claim(limit: number, types?: string[]) {
  const onlyTypes = types?.length ? Prisma.sql`AND type IN (${Prisma.join(types)})` : Prisma.empty;
  return prisma.$queryRaw<{ id: string; type: string; payload: Record<string, unknown>; attempts: number; maxAttempts: number }[]>`
    UPDATE "Job" SET status = 'EXECUTANDO', "lockedAt" = now(), attempts = attempts + 1, "updatedAt" = now()
    WHERE id IN (
      SELECT id FROM "Job"
      WHERE ((status = 'PENDENTE' AND "runAt" <= now())
         OR (status = 'EXECUTANDO' AND "lockedAt" < now() - interval '10 minutes'))
         ${onlyTypes}
      ORDER BY "runAt" LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, type, payload, attempts, "maxAttempts"
  `;
}

/** Executa os jobs vencidos. Com `types`, só os desses tipos (ex.: responder a IA logo que a mensagem chega). */
export async function runDueJobs(limit = 20, types?: string[]) {
  const jobs = await claim(limit, types);
  const results: { id: string; type: string; ok: boolean; error?: string }[] = [];
  for (const job of jobs) {
    const fn = handlers.get(job.type);
    try {
      if (!fn) throw new Error(`Tipo de job desconhecido: ${job.type}`);
      const r = await fn(job.payload);
      if (r && r.requeueInMs != null) {
        await prisma.job.update({ where: { id: job.id }, data: { status: "PENDENTE", runAt: new Date(Date.now() + r.requeueInMs), attempts: 0, lockedAt: null } });
      } else {
        await prisma.job.update({ where: { id: job.id }, data: { status: "CONCLUIDO", lockedAt: null, lastError: null } });
      }
      results.push({ id: job.id, type: job.type, ok: true });
    } catch (e) {
      const msg = (e as Error).message?.slice(0, 2000) ?? String(e);
      const final = job.attempts >= job.maxAttempts;
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: final ? "FALHOU" : "PENDENTE",
          lastError: msg,
          lockedAt: null,
          runAt: new Date(Date.now() + Math.min(60000 * 2 ** job.attempts, 3600000)),
        },
      });
      results.push({ id: job.id, type: job.type, ok: false, error: msg });
    }
  }
  return results;
}
