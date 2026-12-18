import Link from "next/link";
import { Bot } from "lucide-react";
import { prisma } from "@/lib/db";
import { getIntegration, type OpenAIConfig, type OpenAISecrets } from "@/lib/integrations";
import { requireUser } from "@/lib/auth";
import { shortUnit } from "@/lib/scope";
import { AGENT_KIND_LABEL } from "@/lib/agents";
import { PageHeader, Card, Badge, Input, Select, Field, Alert } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { createAgentAction, toggleAgentAction } from "./actions";

export default async function AgentesPage() {
  const user = await requireUser("agents.manage");
  const since = new Date(Date.now() - 30 * 86400000);
  const [agents, openai] = await Promise.all([
    prisma.agent.findMany({
      where: { organizationId: user.organizationId, OR: [{ unitId: null }, { unitId: { in: user.unitIds } }] },
      include: { unit: true, _count: { select: { knowledge: true, conversations: true } } },
      orderBy: [{ active: "desc" }, { name: "asc" }],
    }),
    getIntegration<OpenAIConfig, OpenAISecrets>(user.organizationId, "OPENAI"),
  ]);
  const runs = await prisma.agentRun.groupBy({ by: ["agentId", "outcome"], where: { agentId: { in: agents.map((a) => a.id) }, startedAt: { gte: since } }, _count: true });
  const stat = (id: string, o?: string) => runs.filter((r) => r.agentId === id && (!o || r.outcome === o)).reduce((s, r) => s + r._count, 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Agentes de IA" subtitle="Crie agentes com personalidade, instruções, base de conhecimento, horários, regras de transferência e ferramentas próprias.">
        <Link href="/agentes/parametros" className="rounded-xl bg-brand-500 px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-600">Parâmetros da IA por unidade</Link>
      </PageHeader>
      {!openai.secrets.apiKey && !process.env.OPENAI_API_KEY && (
        <Alert title="IA ainda não configurada">Cadastre a chave da API da OpenAI em <Link href="/integracoes" className="underline">Integrações</Link>. Sem ela, nenhuma resposta automática é enviada: as conversas vão direto para a equipe.</Alert>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {agents.map((a) => (
          <Card key={a.id} className="flex flex-col">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded-xl bg-brand-500/15 p-2 text-brand-400"><Bot className="h-5 w-5" /></span>
                <div>
                  <Link href={`/agentes/${a.id}`} className="font-semibold text-white hover:text-brand-400">{a.name}</Link>
                  <div className="text-xs text-ink-400">{AGENT_KIND_LABEL[a.kind]} · {a.unit ? shortUnit(a.unit.name) : "Todas as unidades"}</div>
                </div>
              </div>
              <Badge color={a.active ? "green" : "gray"}>{a.active ? "Ativo" : "Desativado"}</Badge>
            </div>
            <p className="mt-3 line-clamp-3 flex-1 text-sm text-ink-300">{a.description || a.objective || "Sem descrição."}</p>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-lg bg-ink-800 p-2"><div className="text-lg font-bold text-white">{stat(a.id)}</div>execuções 30d</div>
              <div className="rounded-lg bg-ink-800 p-2"><div className="text-lg font-bold text-white">{stat(a.id, "transferiu")}</div>transferências</div>
              <div className="rounded-lg bg-ink-800 p-2"><div className="text-lg font-bold text-white">{a._count.knowledge}</div>itens de conhecimento</div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/agentes/${a.id}`} className="rounded-xl border border-ink-600 bg-ink-800 px-3.5 py-2 text-sm text-white hover:border-brand-500/60">Editar</Link>
              <ActionForm action={toggleAgentAction} submitLabel={a.active ? "Desativar" : "Ativar"} variant={a.active ? "danger" : "primary"} inline><input type="hidden" name="id" value={a.id} /></ActionForm>
            </div>
          </Card>
        ))}
      </div>
      <Card title="Novo agente" className="max-w-xl">
        <ActionForm action={createAgentAction} submitLabel="Criar agente">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome"><Input name="name" required placeholder="Ex.: Recepção JS Beauty" /></Field>
            <Field label="Tipo"><Select name="kind">{Object.entries(AGENT_KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}
