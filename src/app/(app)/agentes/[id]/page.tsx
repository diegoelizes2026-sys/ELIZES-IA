import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { AGENT_KIND_LABEL, MODELS, EFFORTS, WEEKDAYS } from "@/lib/agents";
import { TOOL_GROUPS } from "@/lib/ai/tools";
import { FIXED_RULES } from "@/lib/ai/assistant";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Input, Select, Textarea, Field, Table, Td } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { saveAgentAction, toggleAgentAction, duplicateAgentAction, deleteAgentAction, saveKnowledgeAction, deleteKnowledgeAction } from "../actions";
import { TestConsole } from "./test-console";

export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser("agents.manage");
  const agent = await prisma.agent.findFirst({
    where: { id, organizationId: user.organizationId },
    include: { knowledge: { orderBy: { title: "asc" } }, runs: { orderBy: { startedAt: "desc" }, take: 25, include: { conversation: { include: { client: true } } } } },
  });
  if (!agent) notFound();
  const units = await visibleUnits(user);
  const hours = (agent.businessHours ?? {}) as Record<string, [string, string]>;
  const always = Object.keys(hours).length === 0;

  return (
    <div className="space-y-6">
      <PageHeader title={agent.name} subtitle={`${AGENT_KIND_LABEL[agent.kind]} · ${agent.active ? "Ativo" : "Desativado"}`}>
        <Link href="/agentes" className="text-sm text-brand-400">← Agentes</Link>
        <ActionForm action={toggleAgentAction} submitLabel={agent.active ? "Desativar" : "Ativar"} variant={agent.active ? "danger" : "primary"} inline><input type="hidden" name="id" value={agent.id} /></ActionForm>
        <ActionForm action={duplicateAgentAction} submitLabel="Duplicar" variant="secondary" inline><input type="hidden" name="id" value={agent.id} /></ActionForm>
        <ActionForm action={deleteAgentAction} submitLabel="Excluir" variant="danger" inline confirm="Excluir este agente? O histórico de execuções também será removido."><input type="hidden" name="id" value={agent.id} /></ActionForm>
      </PageHeader>

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card title="Configuração">
          <ActionForm action={saveAgentAction} submitLabel="Salvar agente">
            <input type="hidden" name="id" value={agent.id} />
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Nome"><Input name="name" defaultValue={agent.name} required /></Field>
              <Field label="Tipo"><Select name="kind" defaultValue={agent.kind}>{Object.entries(AGENT_KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
              <Field label="Unidade"><Select name="unitId" defaultValue={agent.unitId ?? ""}><option value="">Todas as unidades</option>{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
            </div>
            <Field label="Descrição"><Input name="description" defaultValue={agent.description ?? ""} /></Field>
            <Field label="Objetivo"><Textarea name="objective" defaultValue={agent.objective} className="min-h-16" /></Field>
            <Field label="Personalidade e tom"><Textarea name="personality" defaultValue={agent.personality} className="min-h-16" /></Field>
            <Field label="Instruções" hint="Comandos específicos da gestão para conduzir o atendimento."><Textarea name="instructions" defaultValue={agent.instructions} className="min-h-32" /></Field>

            <fieldset className="space-y-3 rounded-xl border border-ink-700 p-3">
              <legend className="px-1 text-xs font-medium text-ink-300">Fontes de informação e comportamento da IA</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="De onde a IA deve tirar as informações" hint="O sistema fornece dados atualizados; a base de conhecimento contém regras e informações cadastradas pela gestão.">
                  <Select name="informationSource" defaultValue={agent.informationSource}>
                    <option value="SYSTEM_AND_KNOWLEDGE">Sistema + banco de dados + base de conhecimento (recomendado)</option>
                    <option value="INTERNAL_ONLY">Somente sistema e base de conhecimento oficiais</option>
                    <option value="KNOWLEDGE_FIRST">Base de conhecimento primeiro; sistema para dados atualizados</option>
                  </Select>
                </Field>
                <Field label="Como a IA deve raciocinar antes de responder" hint="A IA usa análise interna; não deve expor raciocínio interno ao cliente.">
                  <Select name="reasoningPolicy" defaultValue={agent.reasoningPolicy}>
                    <option value="CONSULT_AND_VALIDATE">Consultar, conferir os dados e depois responder (recomendado)</option>
                    <option value="FAST">Resposta rápida; consultar ferramentas quando precisar de dados atuais</option>
                    <option value="CAREFUL">Analisar com cuidado, confirmar contexto e perguntar quando faltar informação</option>
                  </Select>
                </Field>
                <Field label="Quando não encontrar a informação" hint="Define o que fazer quando o sistema e a base não trouxerem uma resposta confiável.">
                  <Select name="unknownAnswerPolicy" defaultValue={agent.unknownAnswerPolicy}>
                    <option value="ASK_OR_HANDOFF">Perguntar para esclarecer ou transferir para a equipe (recomendado)</option>
                    <option value="HANDOFF">Transferir diretamente para um atendente</option>
                  </Select>
                </Field>
              </div>
              <div className="rounded-lg bg-ink-900/70 p-3 text-xs text-ink-300">
                <b className="text-white">Ordem de confiança das informações:</b> agenda, serviços, preços e profissionais vêm das ferramentas conectadas ao sistema; cadastro e histórico vêm do banco do ELIZES-IA; políticas, endereço e orientações vêm da base de conhecimento cadastrada pela gestão. O conhecimento geral do GPT não pode substituir dados específicos da barbearia.
              </div>
              <Field label="Raciocínio personalizado da IA (instruções da gestão)" hint="Escreva como a IA deve analisar cada solicitação, quais etapas seguir, o que conferir antes de responder e quais critérios usar para decidir. Essas regras orientam a resposta; não exibem o raciocínio interno privado do modelo.">
                <Textarea name="reasoningInstructions" defaultValue={agent.reasoningInstructions} className="min-h-40" placeholder={"Exemplo:\n1. Identifique o que o cliente está pedindo.\n2. Confirme que o atendimento é da unidade selecionada.\n3. Consulte no sistema os serviços, valores e horários atualizados.\n4. Se faltar algum dado, faça uma pergunta objetiva.\n5. Só confirme um agendamento depois do retorno de sucesso da ferramenta.\n6. Se houver dúvida, reclamação ou falha, transfira para a equipe."} />
              </Field>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mensagem de boas-vindas (primeiro contato)" hint="Opcional. Escreva {saudacao} e o sistema troca por Bom dia, Boa tarde ou Boa noite conforme o horário."><Textarea name="welcomeMessage" defaultValue={agent.welcomeMessage ?? ""} className="min-h-16" /></Field>
              <Field label="Mensagem fora do horário" hint="Enviada no máximo 1 vez por dia por conversa."><Textarea name="outOfHoursMessage" defaultValue={agent.outOfHoursMessage ?? ""} className="min-h-16" /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Quando transferir para humano"><Textarea name="handoffRules" defaultValue={agent.handoffRules} className="min-h-16" /></Field>
              <Field label="Palavras que transferem na hora" hint="Separadas por vírgula."><Textarea name="handoffKeywords" defaultValue={agent.handoffKeywords.join(", ")} className="min-h-16" /></Field>
            </div>

            <fieldset className="rounded-xl border border-ink-700 p-3">
              <legend className="px-1 text-xs font-medium text-ink-300">Horário de funcionamento do agente</legend>
              <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" name="always" defaultChecked={always} className="accent-orange-500" /> Atende 24h (ignora a tabela abaixo)</label>
              <div className="grid gap-2 sm:grid-cols-2">
                {WEEKDAYS.map((d, i) => (
                  <div key={i} className="flex items-center gap-2 text-sm">
                    <label className="flex w-24 items-center gap-1.5"><input type="checkbox" name={`d${i}`} defaultChecked={!!hours[String(i)]} className="accent-orange-500" />{d}</label>
                    <Input type="time" name={`s${i}`} defaultValue={hours[String(i)]?.[0] ?? "08:00"} className="w-28" />
                    <Input type="time" name={`e${i}`} defaultValue={hours[String(i)]?.[1] ?? "20:00"} className="w-28" />
                  </div>
                ))}
              </div>
            </fieldset>

            <fieldset className="rounded-xl border border-ink-700 p-3">
              <legend className="px-1 text-xs font-medium text-ink-300">Ferramentas e integrações</legend>
              {TOOL_GROUPS.map((g) => (
                <div key={g.label} className="mb-2">
                  <div className="mb-1 text-xs text-ink-400">{g.label}</div>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {g.tools.map((t) => <label key={t.name} className="flex items-center gap-2 text-sm"><input type="checkbox" name="tools" value={t.name} defaultChecked={agent.tools.includes(t.name)} className="accent-orange-500" />{t.label}</label>)}
                  </div>
                </div>
              ))}
              <p className="text-xs text-ink-400">“Transferir para atendente” está sempre disponível. Unidades com agenda no AppBarber: criação/cancelamento só funcionam quando a integração oficial estiver disponível — caso contrário a IA encaminha para a equipe.</p>
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Modelo de IA"><Select name="model" defaultValue={agent.model}>{MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</Select></Field>
              <Field label="Nível de raciocínio"><Select name="effort" defaultValue={agent.effort}>{EFFORTS.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}</Select></Field>
            </div>
          </ActionForm>
        </Card>

        <div className="space-y-6">
          <Card title="Testar agente"><TestConsole agentId={agent.id} /></Card>
          <Card title="Base de conhecimento" subtitle="Informações oficiais que o agente pode usar (endereço, políticas, formas de pagamento…)." action={<Link href="/agentes/parametros" className="text-xs text-brand-400 hover:underline">Parâmetros da IA por unidade →</Link>}>
            <div className="space-y-3">
              {agent.knowledge.map((k) => (
                <details key={k.id} className="rounded-xl border border-ink-700 p-2">
                  <summary className="cursor-pointer text-sm text-white">{k.title}</summary>
                  <ActionForm action={saveKnowledgeAction} submitLabel="Salvar" className="mt-2">
                    <input type="hidden" name="agentId" value={agent.id} /><input type="hidden" name="id" value={k.id} />
                    <Input name="title" defaultValue={k.title} />
                    <Textarea name="content" defaultValue={k.content} />
                  </ActionForm>
                  <ActionForm action={deleteKnowledgeAction} submitLabel="Remover" variant="danger" className="mt-2"><input type="hidden" name="agentId" value={agent.id} /><input type="hidden" name="id" value={k.id} /></ActionForm>
                </details>
              ))}
              <ActionForm action={saveKnowledgeAction} submitLabel="Adicionar item" resetOnSuccess>
                <input type="hidden" name="agentId" value={agent.id} />
                <Input name="title" placeholder="Título (ex.: Formas de pagamento)" required />
                <Textarea name="content" placeholder="Conteúdo" required />
              </ActionForm>
            </div>
          </Card>
          <Card title="Regras fixas da plataforma" subtitle="Valem para todos os agentes e não podem ser desativadas.">
            <pre className="whitespace-pre-wrap text-xs text-ink-400">{FIXED_RULES}</pre>
          </Card>
        </div>
      </div>

      <Card title="Histórico de execuções">
        <Table head={["Quando", "Conversa", "Origem", "Resultado", "Ferramentas", "Tokens", "Erro"]} empty="Nenhuma execução ainda.">
          {agent.runs.map((r) => (
            <tr key={r.id}>
              <Td>{formatDateTimeBR(r.startedAt)}</Td>
              <Td>{r.conversation ? <Link className="text-brand-400" href={`/conversas?c=${r.conversationId}`}>{r.conversation.client?.name ?? r.conversation.phone}</Link> : "—"}</Td>
              <Td>{r.trigger}</Td>
              <Td><Badge color={r.outcome === "respondeu" ? "green" : r.outcome === "erro" ? "red" : r.outcome === "transferiu" ? "yellow" : "gray"}>{r.outcome ?? "em andamento"}</Badge></Td>
              <Td className="text-xs">{(r.toolCalls as { tool: string; ok: boolean }[]).map((t) => `${t.tool}${t.ok ? "" : " ✕"}`).join(", ") || "—"}</Td>
              <Td className="tabular-nums">{r.inputTokens + r.outputTokens}</Td>
              <Td className="max-w-60 truncate text-xs text-red-300">{r.error ?? ""}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
