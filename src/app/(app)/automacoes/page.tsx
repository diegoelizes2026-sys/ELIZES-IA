import Link from "next/link";
import clsx from "clsx";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { TRIGGERS, ACTIONS, type FlowAction } from "@/lib/flows";
import { AUTOMATION_KINDS } from "@/lib/automations";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Input, Select, Textarea, Field, Alert, Table, Td, statusText } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { FlowBuilder } from "./flow-builder";
import { saveFlowAction, toggleFlowAction, deleteFlowAction, saveAutomationAction, toggleAutomationAction, approvePromoAction, runNowAction } from "./actions";

const FREQ: Record<string, string> = { DIARIA: "Diária", SEMANAL: "Semanal", A_CADA_HORA: "A cada hora" };

export default async function AutomacoesPage({ searchParams }: { searchParams: Promise<{ aba?: string; fluxo?: string; rotina?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("automations.manage");
  const org = user.organizationId;
  const tab = sp.aba === "rotinas" ? "rotinas" : "fluxos";
  const unitScope = { OR: [{ unitId: null }, { unitId: { in: user.unitIds } }] };
  const units = await visibleUnits(user);

  const tabs = (
    <div className="mb-4 flex gap-1.5">
      {[["fluxos", "Fluxos (gatilho → ações)"], ["rotinas", "Rotinas de relacionamento"]].map(([k, l]) => (
        <Link key={k} href={`/automacoes?aba=${k}`} className={clsx("rounded-full border px-3 py-1 text-sm", tab === k ? "border-brand-500 bg-brand-500/15 text-brand-300" : "border-ink-700 text-ink-300")}>{l}</Link>
      ))}
    </div>
  );

  if (tab === "fluxos") {
    const [flows, agents, tags, users] = await Promise.all([
      prisma.flow.findMany({ where: { organizationId: org, ...unitScope }, include: { unit: true, runs: { orderBy: { createdAt: "desc" }, take: 1 }, _count: { select: { runs: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.agent.findMany({ where: { organizationId: org }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.tag.findMany({ where: { organizationId: org }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.user.findMany({ where: { organizationId: org, active: true, role: { not: "BARBEIRO" } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    const editing = sp.fluxo && sp.fluxo !== "novo" ? flows.find((f) => f.id === sp.fluxo) : null;
    const runs = editing ? await prisma.flowRun.findMany({ where: { flowId: editing.id }, orderBy: { createdAt: "desc" }, take: 20 }) : [];
    return (
      <div className="space-y-6">
        <PageHeader title="Automações" subtitle="Monte fluxos visuais: escolha um gatilho e encadeie ações. Todo fluxo nasce desativado." />
        {tabs}
        <Alert color="blue">Mensagens enviadas por fluxos seguem as regras do WhatsApp: fora da janela de 24h exigem modelo aprovado; mensagens promocionais exigem consentimento e respeitam o limite de frequência; clientes descadastrados nunca recebem.</Alert>
        <div className="grid gap-6 xl:grid-cols-[1fr_480px]">
          <Card title="Fluxos" action={<Link href="/automacoes?fluxo=novo" className="rounded-xl bg-brand-500 px-3 py-1.5 text-sm font-semibold text-black">Novo fluxo</Link>}>
            <Table head={["Nome", "Gatilho", "Ações", "Unidade", "Execuções", "Status", ""]} empty="Nenhum fluxo criado.">
              {flows.map((f) => (
                <tr key={f.id}>
                  <Td><Link href={`/automacoes?fluxo=${f.id}`} className="font-medium text-white hover:text-brand-400">{f.name}</Link></Td>
                  <Td>{TRIGGERS[f.trigger].label}</Td>
                  <Td className="text-xs">{(f.actions as FlowAction[]).map((a) => ACTIONS[a.type]).join(" → ")}</Td>
                  <Td>{f.unit ? shortUnit(f.unit.name) : "Todas"}</Td>
                  <Td>{f._count.runs}{f.runs[0] && <span className="ml-1 text-xs text-ink-400">(últ. {f.runs[0].status})</span>}</Td>
                  <Td><Badge color={f.active ? "green" : "gray"}>{f.active ? "Ativo" : "Desativado"}</Badge></Td>
                  <Td><ActionForm action={toggleFlowAction} submitLabel={f.active ? "Desativar" : "Ativar"} variant="secondary" inline><input type="hidden" name="id" value={f.id} /></ActionForm></Td>
                </tr>
              ))}
            </Table>
          </Card>
          {(sp.fluxo === "novo" || editing) && (
            <Card title={editing ? `Editar: ${editing.name}` : "Novo fluxo"}>
              <ActionForm action={saveFlowAction} submitLabel="Salvar fluxo" key={editing?.id ?? "novo"}>
                {editing && <input type="hidden" name="id" value={editing.id} />}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Nome"><Input name="name" defaultValue={editing?.name} required /></Field>
                  <Field label="Unidade"><Select name="unitId" defaultValue={editing?.unitId ?? ""}><option value="">Todas</option>{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
                </div>
                <FlowBuilder
                  triggers={TRIGGERS} actions={ACTIONS} agents={agents} tags={tags} users={users}
                  units={units.map((u) => ({ id: u.id, name: shortUnit(u.name) }))}
                  initial={editing ? { trigger: editing.trigger, triggerConfig: editing.triggerConfig as Record<string, unknown>, actions: editing.actions as never } : undefined}
                />
              </ActionForm>
              {editing && (
                <>
                  <div className="mt-3"><ActionForm action={deleteFlowAction} submitLabel="Excluir fluxo" variant="danger" confirm="Excluir este fluxo e seu histórico?"><input type="hidden" name="id" value={editing.id} /></ActionForm></div>
                  <h3 className="mb-2 mt-5 text-sm font-semibold text-white">Últimas execuções</h3>
                  <ul className="space-y-1 text-xs">
                    {runs.length === 0 && <li className="text-ink-400">Nenhuma execução.</li>}
                    {runs.map((r) => (
                      <li key={r.id} className="rounded-lg bg-ink-800 p-2">
                        <span className="text-ink-400">{formatDateTimeBR(r.createdAt)}</span> <Badge color={r.status === "ok" ? "green" : r.status === "erro" ? "red" : "yellow"}>{statusText(r.status)}</Badge>
                        <div className="mt-1 text-ink-300">{(r.log as { action: string; result: string }[]).map((l) => `${ACTIONS[l.action as keyof typeof ACTIONS] ?? l.action}: ${l.result}`).join(" · ")}</div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          )}
        </div>
      </div>
    );
  }

  const autos = await prisma.automation.findMany({
    where: { organizationId: org, ...unitScope },
    include: { unit: true, runs: { orderBy: { startedAt: "desc" }, take: 5 } },
    orderBy: { name: "asc" },
  });
  return (
    <div className="space-y-6">
      <PageHeader title="Automações" subtitle="Rotinas de relacionamento executadas automaticamente no horário definido. Todas começam pausadas." />
      {tabs}
      <div className="grid gap-4 lg:grid-cols-2">
        {autos.map((a) => {
          const meta = AUTOMATION_KINDS[a.kind];
          const p = (a.params ?? {}) as { dias?: number; horasAntes?: number; oferta?: string; approvedById?: string; approvedAt?: string };
          const open = sp.rotina === a.id;
          return (
            <Card key={a.id} title={a.name} subtitle={`${meta.kind === "MARKETING" ? "Promocional (exige consentimento)" : "Utilidade"} · ${FREQ[a.frequency]} às ${a.runAtTime} · ${a.unit ? shortUnit(a.unit.name) : "Todas as unidades"}`}
              action={<Badge color={a.active ? "green" : "gray"}>{a.active ? "Ativa" : "Pausada"}</Badge>}>
              <p className="text-sm text-ink-300">{a.objective}</p>
              {a.kind === "PROMOCAO" && <p className="mt-2 text-xs">{p.approvedById ? <Badge color="green">Aprovada em {formatDateTimeBR(new Date(p.approvedAt!))}</Badge> : <Badge color="yellow">Aguardando aprovação da gestão</Badge>}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <ActionForm action={toggleAutomationAction} submitLabel={a.active ? "Pausar" : "Ativar"} variant={a.active ? "danger" : "primary"} inline><input type="hidden" name="id" value={a.id} /></ActionForm>
                {a.kind === "PROMOCAO" && !p.approvedById && <ActionForm action={approvePromoAction} submitLabel="Aprovar promoção" variant="secondary" inline confirm="Confirmar aprovação desta promoção para envio?"><input type="hidden" name="id" value={a.id} /></ActionForm>}
                {a.active && <ActionForm action={runNowAction} submitLabel="Executar agora" variant="secondary" inline><input type="hidden" name="id" value={a.id} /></ActionForm>}
                <Link href={open ? "/automacoes?aba=rotinas" : `/automacoes?aba=rotinas&rotina=${a.id}`} className="rounded-xl border border-ink-600 bg-ink-800 px-3.5 py-2 text-sm text-white">{open ? "Fechar" : "Configurar"}</Link>
              </div>
              {open && (
                <div className="mt-4 border-t border-ink-700 pt-4">
                  <ActionForm action={saveAutomationAction} submitLabel="Salvar rotina">
                    <input type="hidden" name="id" value={a.id} />
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Nome"><Input name="name" defaultValue={a.name} /></Field>
                      <Field label="Unidade"><Select name="unitId" defaultValue={a.unitId ?? ""}><option value="">Todas</option>{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
                      <Field label="Objetivo"><Input name="objective" defaultValue={a.objective} /></Field>
                      <Field label="Público"><Input name="audience" defaultValue={a.audience} /></Field>
                      <Field label="Horário"><Input name="runAtTime" type="time" defaultValue={a.runAtTime} /></Field>
                      <Field label="Frequência"><Select name="frequency" defaultValue={a.frequency}>{Object.entries(FREQ).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
                      {a.kind === "LEMBRETE_AGENDAMENTO" && <Field label="Horas antes"><Input name="horasAntes" type="number" min={1} defaultValue={p.horasAntes ?? 24} /></Field>}
                      {["CLIENTE_INATIVO", "CAMPANHA_RETORNO", "CLIENTE_VIP"].includes(a.kind) && <Field label="Dias sem visita"><Input name="dias" type="number" min={1} defaultValue={p.dias ?? 30} /></Field>}
                      <Field label="Modelo aprovado na Meta" hint="Obrigatório para mensagens fora da janela de 24h."><Input name="waTemplateName" defaultValue={a.waTemplateName ?? ""} /></Field>
                      {a.kind === "PROMOCAO" && <Field label="Oferta" hint="Alterar a oferta exige nova aprovação."><Input name="oferta" defaultValue={p.oferta ?? ""} /></Field>}
                    </div>
                    <Field label="Mensagem" hint={meta.help}><Textarea name="messageBody" defaultValue={a.messageBody} /></Field>
                  </ActionForm>
                  <h3 className="mb-2 mt-4 text-sm font-semibold text-white">Histórico de resultados</h3>
                  <Table head={["Quando", "Elegíveis", "Enviadas", "Ignoradas", "Falhas"]} empty="Ainda não executada.">
                    {a.runs.map((r) => <tr key={r.id}><Td>{formatDateTimeBR(r.startedAt)}</Td><Td>{r.eligible}</Td><Td>{r.sent}</Td><Td>{r.skipped}</Td><Td>{r.failed}{r.log ? <span className="block max-w-xs truncate text-xs text-red-300">{r.log.split("\n")[0]}</span> : null}</Td></tr>)}
                  </Table>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
