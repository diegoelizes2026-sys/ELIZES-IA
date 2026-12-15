import Link from "next/link";
import clsx from "clsx";
import type { ConversationStatus, Prisma } from "@prisma/client";
import { Bot, UserRound, Search, Smartphone } from "lucide-react";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { formatPhone } from "@/lib/phone";
import { formatDateTimeBR, formatTimeBR } from "@/lib/time";
import { PageHeader, Badge, Card, Select, Input, Field, type BadgeColor } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { Composer } from "./composer";
import { assumeAction, transferAction, releaseAction, finishAction, tagAction, saveTagAction, saveQuickReplyAction, deleteQuickReplyAction } from "./actions";

const STATUS: { key: ConversationStatus; label: string; color: BadgeColor }[] = [
  { key: "NOVA", label: "Novas", color: "blue" },
  { key: "IA", label: "Com a IA", color: "orange" },
  { key: "AGUARDANDO_HUMANO", label: "Aguardando funcionário", color: "yellow" },
  { key: "EM_ATENDIMENTO", label: "Em atendimento", color: "green" },
  { key: "FINALIZADA", label: "Finalizadas", color: "gray" },
];
const statusMeta = (s: ConversationStatus) => STATUS.find((x) => x.key === s)!;

const initials = (name?: string | null) => (name ? name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") : "#");

type SP = { status?: string; unidade?: string; atendente?: string; q?: string; etiqueta?: string; c?: string; aba?: string };

export default async function ConversasPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const user = await requireUser("conversations.view");
  const units = await visibleUnits(user);
  const unitIds = sp.unidade && user.unitIds.includes(sp.unidade) ? [sp.unidade] : user.unitIds;
  const q = sp.q?.trim();
  const digits = q?.replace(/\D/g, "");

  const where: Prisma.ConversationWhereInput = {
    organizationId: user.organizationId,
    AND: [
      { OR: [{ unitId: { in: unitIds } }, ...(sp.unidade ? [] : [{ unitId: null }])] },
      ...(q ? [{ OR: [{ client: { name: { contains: q, mode: "insensitive" as const } } }, { contactName: { contains: q, mode: "insensitive" as const } }, ...(digits && digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] }] : []),
    ],
    ...(sp.status && STATUS.some((s) => s.key === sp.status) ? { status: sp.status as ConversationStatus } : { status: { not: "FINALIZADA" as const } }),
    ...(sp.atendente ? { assignedUserId: sp.atendente === "eu" ? user.id : sp.atendente } : {}),
    ...(sp.etiqueta ? { tags: { some: { tagId: sp.etiqueta } } } : {}),
  };

  const [convs, counts, tags, users, agents, quickReplies] = await Promise.all([
    prisma.conversation.findMany({
      where, orderBy: { lastMessageAt: { sort: "desc", nulls: "last" } }, take: 80,
      include: { client: true, unit: true, assignedUser: true, agent: true, tags: { include: { tag: true } }, messages: { orderBy: { createdAt: "desc" }, take: 1 } },
    }),
    prisma.conversation.groupBy({ by: ["status"], where: { organizationId: user.organizationId, OR: [{ unitId: { in: user.unitIds } }, { unitId: null }] }, _count: true }),
    prisma.tag.findMany({ where: { organizationId: user.organizationId }, orderBy: [{ category: "asc" }, { name: "asc" }] }),
    prisma.user.findMany({ where: { organizationId: user.organizationId, active: true, role: { not: "BARBEIRO" } }, orderBy: { name: "asc" } }),
    prisma.agent.findMany({ where: { organizationId: user.organizationId, active: true }, orderBy: { name: "asc" } }),
    prisma.quickReply.findMany({ where: { organizationId: user.organizationId }, orderBy: { shortcut: "asc" } }),
  ]);
  const countOf = (s: ConversationStatus) => counts.find((c) => c.status === s)?._count ?? 0;

  const selected = sp.c
    ? await prisma.conversation.findFirst({
        where: { id: sp.c, organizationId: user.organizationId, OR: [{ unitId: { in: user.unitIds } }, { unitId: null }] },
        include: {
          client: { include: { visits: { orderBy: { performedAt: "desc" }, take: 5 }, appointments: { where: { startsAt: { gte: new Date() }, status: { in: ["AGENDADO", "CONFIRMADO"] } }, include: { professional: true, service: true }, orderBy: { startsAt: "asc" }, take: 3 } } },
          unit: true, assignedUser: true, agent: true, whatsappNumber: true, tags: { include: { tag: true } },
          messages: { orderBy: { createdAt: "asc" }, take: 300, include: { user: true } },
        },
      })
    : null;
  if (selected?.unread) await prisma.conversation.update({ where: { id: selected.id }, data: { unread: 0 } });

  const link = (patch: Partial<SP>) => {
    const p = new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/conversas?${p.toString()}`;
  };
  const mine = selected?.assignedUserId === user.id && selected.humanControl;
  const windowOpen = Boolean(selected?.lastInboundAt && Date.now() - selected.lastInboundAt.getTime() < 24 * 3600000);

  return (
    <div>
      <AutoRefresh ms={5000} />
      <PageHeader title="Conversas" subtitle="Atendimento ao vivo pelo WhatsApp oficial. A IA para de responder assim que alguém assume a conversa.">
        <Link href={link({ aba: sp.aba === "config" ? undefined : "config" })} className="text-sm text-brand-400 hover:underline">
          {sp.aba === "config" ? "Voltar às conversas" : "Etiquetas e respostas rápidas"}
        </Link>
      </PageHeader>

      {sp.aba === "config" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Etiquetas" subtitle="Categorize conversas (ex.: Reclamação, Quer retornar, VIP).">
            <div className="mb-4 flex flex-wrap gap-1.5">{tags.map((t) => <Badge key={t.id} color={t.color as BadgeColor}>{t.category} · {t.name}</Badge>)}</div>
            <ActionForm action={saveTagAction} submitLabel="Salvar etiqueta" resetOnSuccess>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Nome"><Input name="name" required /></Field>
                <Field label="Categoria"><Input name="category" placeholder="Geral" /></Field>
                <Field label="Cor"><Select name="color">{["orange", "green", "red", "blue", "yellow", "gray"].map((c) => <option key={c}>{c}</option>)}</Select></Field>
              </div>
            </ActionForm>
          </Card>
          <Card title="Respostas rápidas" subtitle="Digite o atalho (ex.: /aguarde) no campo de mensagem.">
            <ul className="mb-4 divide-y divide-ink-800">
              {quickReplies.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <div><span className="font-mono text-brand-400">{r.shortcut}</span> <span className="text-white">{r.title}</span><p className="text-xs text-ink-400">{r.body}</p></div>
                  <ActionForm action={deleteQuickReplyAction} submitLabel="Remover" variant="danger" inline><input type="hidden" name="id" value={r.id} /></ActionForm>
                </li>
              ))}
            </ul>
            <ActionForm action={saveQuickReplyAction} submitLabel="Salvar resposta" resetOnSuccess>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Atalho"><Input name="shortcut" placeholder="/endereco" required /></Field>
                <Field label="Título"><Input name="title" required /></Field>
              </div>
              <Field label="Texto" hint="Use apenas informações reais e atualizadas."><textarea name="body" required className="min-h-20 w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm" /></Field>
            </ActionForm>
          </Card>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5">
            <Link href={link({ status: undefined, c: undefined })} className={clsx("rounded-full border px-3 py-1 text-xs", !sp.status ? "border-brand-500 bg-brand-500/15 text-brand-300" : "border-ink-700 text-ink-300")}>Abertas</Link>
            {STATUS.map((s) => (
              <Link key={s.key} href={link({ status: s.key, c: undefined })} className={clsx("rounded-full border px-3 py-1 text-xs", sp.status === s.key ? "border-brand-500 bg-brand-500/15 text-brand-300" : "border-ink-700 text-ink-300")}>
                {s.label} <span className="ml-1 text-ink-400">{countOf(s.key)}</span>
              </Link>
            ))}
          </div>
          <form className="mb-4 grid gap-2 sm:grid-cols-5">
            {sp.status && <input type="hidden" name="status" value={sp.status} />}
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-400" />
              <Input name="q" defaultValue={sp.q} placeholder="Buscar por nome ou telefone" className="pl-9" />
            </div>
            <Select name="unidade" defaultValue={sp.unidade ?? ""}><option value="">Todas as unidades</option>{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select>
            <Select name="atendente" defaultValue={sp.atendente ?? ""}><option value="">Qualquer atendente</option><option value="eu">Minhas conversas</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
            <div className="flex gap-2">
              <Select name="etiqueta" defaultValue={sp.etiqueta ?? ""}><option value="">Etiqueta</option>{tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
              <button className="rounded-xl bg-brand-500 px-3 text-sm font-semibold text-black">Filtrar</button>
            </div>
          </form>

          <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
            <div className={clsx("overflow-hidden rounded-2xl border border-ink-700 bg-ink-850", selected && "hidden lg:block")}>
              <ul className="scroll-thin max-h-[70vh] divide-y divide-ink-800 overflow-y-auto">
                {convs.length === 0 && <li className="p-6 text-center text-sm text-ink-400">Nenhuma conversa. As mensagens chegam pelo webhook do WhatsApp oficial (conecte em “Conectar WhatsApp”).</li>}
                {convs.map((c) => {
                  const st = statusMeta(c.status);
                  return (
                    <li key={c.id}>
                      <Link href={link({ c: c.id })} className={clsx("block px-3 py-3 hover:bg-ink-800", selected?.id === c.id && "bg-ink-800")}>
                        <div className="flex items-start gap-2.5">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-500/15 text-sm font-bold text-brand-300">{initials(c.client?.name ?? c.contactName)}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className={clsx("truncate text-sm text-white", c.unread > 0 ? "font-bold" : "font-medium")}>{c.client?.name ?? c.contactName ?? formatPhone(c.phone)}</span>
                              <span className={clsx("shrink-0 text-[11px]", c.unread > 0 ? "font-semibold text-brand-400" : "text-ink-400")}>{c.lastMessageAt ? formatTimeBR(c.lastMessageAt) : ""}</span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-ink-400">{c.messages[0] ? `${c.messages[0].direction === "OUT" ? (c.messages[0].author === "IA" ? "IA: " : "Você: ") : ""}${c.messages[0].body}` : "—"}</p>
                          </div>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <Badge color={st.color}>{st.label}</Badge>
                          {c.humanControl ? <Badge color="gray"><UserRound className="mr-1 h-3 w-3" />Humano</Badge> : c.agent && <Badge color="orange"><Bot className="mr-1 h-3 w-3" />IA</Badge>}
                          {c.messages[0]?.origin === "APP_CELULAR" && <Badge color="blue"><Smartphone className="mr-1 h-3 w-3" />Celular</Badge>}
                          {c.assignedUser && <Badge color="gray">{c.assignedUser.name.split(" ")[0]}</Badge>}
                          {c.unit && <span className="text-[11px] text-ink-400">{shortUnit(c.unit.name)}</span>}
                          {c.tags.slice(0, 2).map((t) => <Badge key={t.tagId} color={t.tag.color as BadgeColor}>{t.tag.name}</Badge>)}
                          {c.unread > 0 && <span className="ml-auto rounded-full bg-brand-500 px-1.5 text-[11px] font-bold text-black">{c.unread}</span>}
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>

            {selected ? (
              <div className="grid gap-4 xl:grid-cols-[1fr_280px]">
                <div className="flex h-[70vh] flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-850">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-700 px-4 py-3">
                    <div>
                      <Link href={link({ c: undefined })} className="mr-2 text-xs text-brand-400 lg:hidden">← voltar</Link>
                      <span className="font-semibold text-white">{selected.client?.name ?? selected.contactName ?? "Contato não cadastrado"}</span>
                      <span className="ml-2 text-xs text-ink-400">{formatPhone(selected.phone)}</span>
                      <div className="mt-0.5 text-xs text-ink-400">
                        {selected.humanControl ? <>Atendimento humano{selected.assignedUser ? `: ${selected.assignedUser.name}` : " (na fila)"}</> : <>IA: {selected.agent?.name ?? "nenhum agente"}</>}
                        {selected.handoffReason && <> · motivo: {selected.handoffReason}</>}
                      </div>
                      <div className={clsx("mt-0.5 text-[11px]", windowOpen ? "text-emerald-300" : "text-ink-400")}>
                        {windowOpen ? `Janela de 24h aberta até ${formatDateTimeBR(new Date(selected.lastInboundAt!.getTime() + 24 * 3600000))}` : "Janela de 24h fechada: só modelos aprovados pela Meta podem ser enviados"}
                      </div>
                    </div>
                    <Badge color={statusMeta(selected.status).color}>{statusMeta(selected.status).label}</Badge>
                  </div>
                  <div className="scroll-thin flex-1 space-y-2 overflow-y-auto p-4">
                    {selected.messages.map((m) => (
                      <div key={m.id} className={clsx("flex", m.direction === "OUT" ? "justify-end" : "justify-start")}>
                        <div className={clsx("max-w-[80%] rounded-2xl px-3 py-2 text-sm",
                          m.direction === "IN" ? "bg-ink-800 text-white" : m.author === "IA" ? "border border-brand-500/40 bg-brand-500/10 text-white" : "bg-ink-700 text-white")}>
                          <div className="mb-0.5 text-[10px] uppercase tracking-wide text-ink-400">
                            {m.direction === "IN" ? "Cliente" : m.author === "IA" ? "IA" : m.author === "USUARIO" ? m.user?.name ?? "Atendente" : "Sistema"}
                            {m.templateName && ` · modelo ${m.templateName}`}
                            {m.origin === "APP_CELULAR" && " · enviada pelo celular"}
                            {m.origin === "HISTORICO" && " · histórico importado"}
                          </div>
                          <p className="whitespace-pre-wrap">{m.body}</p>
                          <div className="mt-1 text-right text-[10px] text-ink-400">
                            {formatDateTimeBR(m.createdAt)}
                            {m.direction === "OUT" && <span className={clsx("ml-1", m.status === "falhou" && "text-red-300")}>· {m.status}{m.error ? `: ${m.error}` : ""}</span>}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <Composer
                    conversationId={selected.id}
                    quickReplies={quickReplies}
                    disabled={!mine}
                    reason={mine ? undefined : "Assuma a conversa para responder. Enquanto isso, a IA continua o atendimento (se houver agente ativo)."}
                  />
                </div>

                <div className="space-y-4">
                  <Card title="Ações">
                    <div className="space-y-3">
                      {!mine && <ActionForm action={assumeAction} submitLabel={selected.humanControl ? "Assumir atendimento" : "Pausar IA e assumir"}><input type="hidden" name="id" value={selected.id} /></ActionForm>}
                      <ActionForm action={transferAction} submitLabel="Transferir" variant="secondary">
                        <input type="hidden" name="id" value={selected.id} />
                        <Select name="userId" defaultValue=""><option value="">Fila (qualquer atendente)</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>
                      </ActionForm>
                      <ActionForm action={releaseAction} submitLabel="Devolver para a IA" variant="secondary">
                        <input type="hidden" name="id" value={selected.id} />
                        <Select name="agentId" defaultValue={selected.agentId ?? ""}><option value="">Agente atual</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
                      </ActionForm>
                      {selected.status !== "FINALIZADA" && <ActionForm action={finishAction} submitLabel="Finalizar conversa" variant="danger"><input type="hidden" name="id" value={selected.id} /></ActionForm>}
                    </div>
                  </Card>
                  <Card title="Etiquetas">
                    <div className="mb-2 flex flex-wrap gap-1">
                      {selected.tags.map((t) => (
                        <ActionForm key={t.tagId} action={tagAction} submitLabel={`✕ ${t.tag.name}`} variant="secondary" inline>
                          <input type="hidden" name="id" value={selected.id} /><input type="hidden" name="tagId" value={t.tagId} /><input type="hidden" name="mode" value="remove" />
                        </ActionForm>
                      ))}
                    </div>
                    <ActionForm action={tagAction} submitLabel="Adicionar" variant="secondary" inline>
                      <input type="hidden" name="id" value={selected.id} />
                      <Select name="tagId" className="w-40">{tags.filter((t) => !selected.tags.some((x) => x.tagId === t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
                    </ActionForm>
                  </Card>
                  <Card title="Cliente">
                    {selected.client ? (
                      <div className="space-y-2 text-sm">
                        <Link href={`/clientes/${selected.client.id}`} className="font-medium text-brand-400 hover:underline">{selected.client.name}</Link>
                        <div className="flex flex-wrap gap-1">
                          {selected.client.vip && <Badge color="orange">VIP</Badge>}
                          {selected.client.optOutAt ? <Badge color="red">Descadastrado</Badge> : selected.client.consentWhatsapp ? <Badge color="green">Aceita mensagens</Badge> : <Badge>Sem consentimento</Badge>}
                        </div>
                        <div className="text-xs text-ink-400">Unidade: {selected.unit ? shortUnit(selected.unit.name) : "—"} · Número: {selected.whatsappNumber?.label ?? "—"}</div>
                        <div>
                          <div className="text-xs font-medium text-ink-300">Próximos agendamentos</div>
                          {selected.client.appointments.length ? selected.client.appointments.map((a) => <div key={a.id} className="text-xs text-ink-400">{formatDateTimeBR(a.startsAt)} · {a.service.name} · {a.professional.name}</div>) : <div className="text-xs text-ink-400">Nenhum</div>}
                        </div>
                        <div>
                          <div className="text-xs font-medium text-ink-300">Últimas visitas</div>
                          {selected.client.visits.length ? selected.client.visits.map((v) => <div key={v.id} className="text-xs text-ink-400">{formatDateTimeBR(v.performedAt)} · {v.serviceName}</div>) : <div className="text-xs text-ink-400">Sem histórico</div>}
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-ink-400">Telefone sem cadastro. A IA pergunta o nome antes de agendar, ou cadastre em <Link href="/clientes" className="text-brand-400">Clientes</Link>.</p>
                    )}
                  </Card>
                </div>
              </div>
            ) : (
              <div className="hidden items-center justify-center rounded-2xl border border-dashed border-ink-700 text-sm text-ink-400 lg:flex">
                <div className="text-center"><UserRound className="mx-auto mb-2 h-8 w-8 text-ink-600" />Selecione uma conversa</div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
