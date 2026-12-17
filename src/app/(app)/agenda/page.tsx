import Link from "next/link";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { addDaysStr, todayStr, zonedToUtc, zonedParts, minToHHMM, weekdayOf, isValidDateStr, formatDateBR, weekdayNamePt } from "@/lib/time";
import { Card, PageHeader, Badge, brl, Alert, type BadgeColor } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { BookingForm } from "./booking-form";
import { confirmAction, noShowAction, cancelAction, completeAction, rescheduleAction } from "./actions";
import type { AppointmentStatus } from "@prisma/client";

const STATUS: Record<AppointmentStatus, { label: string; color: BadgeColor; block: string }> = {
  AGENDADO: { label: "Agendado", color: "orange", block: "border-brand-500/60 bg-brand-500/15" },
  CONFIRMADO: { label: "Confirmado", color: "green", block: "border-emerald-500/60 bg-emerald-500/15" },
  CONCLUIDO: { label: "Concluído", color: "blue", block: "border-sky-500/50 bg-sky-500/10" },
  CANCELADO: { label: "Cancelado", color: "gray", block: "border-ink-600 bg-ink-800 opacity-50 line-through" },
  NAO_COMPARECEU: { label: "Não compareceu", color: "red", block: "border-red-500/50 bg-red-500/10" },
};
const PX = 1.4; // pixels por minuto na visão diária
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

type SP = Promise<Record<string, string | undefined>>;

export default async function AgendaPage({ searchParams }: { searchParams: SP }) {
  const user = await requireUser("agenda.view");
  const sp = await searchParams;
  const units = await visibleUnits(user);
  if (!units.length) return <Alert>Seu usuário não está vinculado a nenhuma unidade.</Alert>;
  const unit = units.find((u) => u.id === sp.unidade) ?? units[0];
  const tz = unit.timezone;
  const date = sp.data && isValidDateStr(sp.data) ? sp.data : todayStr(tz);
  const view = (["dia", "semana", "mes"].includes(sp.visao ?? "") ? sp.visao : "dia") as "dia" | "semana" | "mes";
  const isBarber = user.role === "BARBEIRO";
  const manage = can(user.role, "agenda.manage");

  let rangeStart = date, rangeEnd = addDaysStr(date, 1);
  if (view === "semana") { rangeStart = addDaysStr(date, -weekdayOf(date)); rangeEnd = addDaysStr(rangeStart, 7); }
  if (view === "mes") { rangeStart = `${date.slice(0, 7)}-01`; const [y, m] = date.split("-").map(Number); rangeEnd = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); }

  const proFilter = isBarber ? user.professionalId ?? "none" : sp.profissional || undefined;
  const [pros, appts, offs, services] = await Promise.all([
    prisma.professional.findMany({ where: { unitId: unit.id, active: true, ...(proFilter ? { id: proFilter } : {}) }, include: { schedules: true }, orderBy: { name: "asc" } }),
    prisma.appointment.findMany({
      where: { unitId: unit.id, startsAt: { gte: zonedToUtc(rangeStart, 0, tz), lt: zonedToUtc(rangeEnd, 0, tz) }, ...(proFilter ? { professionalId: proFilter } : {}) },
      include: { client: true, service: true, professional: true }, orderBy: { startsAt: "asc" },
    }),
    prisma.timeOff.findMany({ where: { professional: { unitId: unit.id }, startsAt: { lt: zonedToUtc(rangeEnd, 0, tz) }, endsAt: { gt: zonedToUtc(rangeStart, 0, tz) } } }),
    manage ? prisma.service.findMany({ where: { unitId: { in: units.map((u) => u.id) }, active: true }, orderBy: { name: "asc" } }) : Promise.resolve([]),
  ]);
  const allPros = manage ? await prisma.professional.findMany({ where: { unitId: { in: units.map((u) => u.id) }, active: true }, orderBy: { name: "asc" } }) : [];
  const selected = sp.ag ? await prisma.appointment.findFirst({ where: { id: sp.ag, unitId: unit.id, ...(isBarber ? { professionalId: user.professionalId ?? "none" } : {}) }, include: { client: true, service: true, professional: true, visit: true } }) : null;

  const qs = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { unidade: unit.id, data: date, visao: view, profissional: sp.profissional, ...o };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/agenda?${p}`;
  };
  const step = view === "dia" ? 1 : view === "semana" ? 7 : 30;
  const nav = (dir: number) => (view === "mes" ? (() => { const [y, m] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + dir, 1)).toISOString().slice(0, 10); })() : addDaysStr(date, dir * step));
  const title = view === "dia" ? `${weekdayNamePt(date)}, ${date.split("-").reverse().join("/")}` : view === "semana" ? `Semana de ${rangeStart.split("-").reverse().join("/")}` : `${MONTHS[Number(date.slice(5, 7)) - 1]} de ${date.slice(0, 4)}`;

  return (
    <>
      <PageHeader title="Agenda" subtitle={`${shortUnit(unit.name)} · ${title}`}>
        {manage && <Link href={qs({ novo: "1", ag: undefined })} className="inline-flex items-center gap-1.5 rounded-xl bg-brand-500 px-3.5 py-2 text-sm font-semibold text-black hover:bg-brand-400"><Plus size={16} /> Novo agendamento</Link>}
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {units.length > 1 && (
          <div className="flex flex-wrap gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1">
            {units.map((u) => <Link key={u.id} href={qs({ unidade: u.id, profissional: undefined, ag: undefined })} className={clsx("rounded-lg px-3 py-1.5 text-xs", u.id === unit.id ? "bg-brand-500 text-black font-semibold" : "text-ink-300 hover:text-white")}>{shortUnit(u.name)}</Link>)}
          </div>
        )}
        <div className="flex gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1">
          {(["dia", "semana", "mes"] as const).map((v) => <Link key={v} href={qs({ visao: v, ag: undefined })} className={clsx("rounded-lg px-3 py-1.5 text-xs capitalize", v === view ? "bg-ink-700 text-white" : "text-ink-300")}>{v === "mes" ? "Mês" : v}</Link>)}
        </div>
        <div className="flex items-center gap-1">
          <Link href={qs({ data: nav(-1), ag: undefined })} className="rounded-lg border border-ink-700 p-1.5 text-ink-300 hover:text-white" aria-label="Anterior"><ChevronLeft size={16} /></Link>
          <Link href={qs({ data: todayStr(tz), ag: undefined })} className="rounded-lg border border-ink-700 px-3 py-1.5 text-xs text-ink-300 hover:text-white">Hoje</Link>
          <Link href={qs({ data: nav(1), ag: undefined })} className="rounded-lg border border-ink-700 p-1.5 text-ink-300 hover:text-white" aria-label="Próximo"><ChevronRight size={16} /></Link>
        </div>
        {!isBarber && pros.length + 0 > 0 && (
          <form className="ml-auto" action="/agenda">
            <input type="hidden" name="unidade" value={unit.id} /><input type="hidden" name="data" value={date} /><input type="hidden" name="visao" value={view} />
            <select name="profissional" defaultValue={sp.profissional ?? ""} className="rounded-xl border border-ink-600 bg-ink-900 px-3 py-1.5 text-xs text-white">
              <option value="">Todos os profissionais</option>
              {(await prisma.professional.findMany({ where: { unitId: unit.id, active: true }, orderBy: { name: "asc" } })).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button className="ml-1 rounded-xl border border-ink-600 px-2.5 py-1.5 text-xs text-ink-300">Filtrar</button>
          </form>
        )}
      </div>

      {unit.agendaSource === "APPBARBER" && <div className="mb-4"><Alert>A agenda oficial desta unidade está configurada como AppBarber. Os horários são consultados diretamente no AppBarber e novos agendamentos são enviados para lá. Cancelamentos e remarcações devem ser feitos no AppBarber.</Alert></div>}

      <div className={clsx("grid gap-4", (selected || (sp.novo && manage)) && "xl:grid-cols-[1fr_400px]")}>
        <Card className="overflow-hidden p-0 sm:p-0">
          {view === "dia" && <DayView pros={pros} appts={appts} offs={offs} date={date} tz={tz} link={(id) => qs({ ag: id, novo: undefined })} selectedId={selected?.id} />}
          {view === "semana" && <WeekView appts={appts} start={rangeStart} tz={tz} link={(id) => qs({ ag: id, novo: undefined })} dayLink={(d) => qs({ data: d, visao: "dia", ag: undefined })} />}
          {view === "mes" && <MonthView appts={appts} month={date.slice(0, 7)} tz={tz} dayLink={(d) => qs({ data: d, visao: "dia", ag: undefined })} today={todayStr(tz)} />}
        </Card>

        {sp.novo && manage && !selected && (
          <Card title="Novo agendamento" subtitle="Os horários vêm da agenda atualizada; conflitos são bloqueados pelo sistema." action={<Link href={qs({ novo: undefined })} className="text-xs text-ink-400">fechar</Link>}>
            <BookingForm
              units={units.map((u) => ({ id: u.id, name: shortUnit(u.name) }))}
              services={services.map((s) => ({ id: s.id, name: s.name, unitId: s.unitId, durationMin: s.durationMin, priceCents: s.priceCents }))}
              professionals={allPros.map((p) => ({ id: p.id, name: p.name, unitId: p.unitId }))}
              defaultUnit={unit.id} defaultDate={date < todayStr(tz) ? todayStr(tz) : date}
            />
          </Card>
        )}

        {selected && (
          <Card title={selected.client.name} subtitle={`${selected.service.name} · ${selected.professional.name}`} action={<Link href={qs({ ag: undefined })} className="text-xs text-ink-400">fechar</Link>}>
            <dl className="mb-4 grid grid-cols-2 gap-2 text-sm">
              <dt className="text-ink-400">Data</dt><dd>{formatDateBR(selected.startsAt, tz)}</dd>
              <dt className="text-ink-400">Horário</dt><dd>{minToHHMM(zonedParts(selected.startsAt, tz).minutes)}–{minToHHMM(zonedParts(selected.endsAt, tz).minutes)}</dd>
              <dt className="text-ink-400">Status</dt><dd><Badge color={STATUS[selected.status].color}>{STATUS[selected.status].label}</Badge></dd>
              <dt className="text-ink-400">Origem</dt><dd>{selected.source === "IA" ? "Assistente (WhatsApp)" : selected.source === "PAINEL" ? "Painel" : selected.source}</dd>
              <dt className="text-ink-400">Valor estimado</dt><dd>{brl(selected.estimatedCents)}</dd>
              {selected.visit && (<><dt className="text-ink-400">Valor recebido</dt><dd className="text-emerald-300">{brl(selected.visit.amountCents)}</dd></>)}
              {!isBarber && <><dt className="text-ink-400">Telefone</dt><dd><Link className="underline" href={`/clientes/${selected.clientId}`}>{selected.client.phone}</Link></dd></>}
              {selected.cancelReason && <><dt className="text-ink-400">Motivo</dt><dd>{selected.cancelReason}</dd></>}
              {selected.notes && <><dt className="text-ink-400">Obs.</dt><dd>{selected.notes}</dd></>}
            </dl>
            {manage && ["AGENDADO", "CONFIRMADO"].includes(selected.status) && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {selected.status === "AGENDADO" && <ActionForm action={confirmAction} submitLabel="Confirmar presença" variant="secondary"><input type="hidden" name="id" value={selected.id} /></ActionForm>}
                  <ActionForm action={noShowAction} submitLabel="Não compareceu" variant="secondary" confirm="Marcar que o cliente não compareceu?"><input type="hidden" name="id" value={selected.id} /></ActionForm>
                </div>
                <div className="rounded-xl border border-ink-700 p-3">
                  <div className="mb-2 text-xs font-semibold text-ink-300">Concluir atendimento (registra faturamento)</div>
                  <ActionForm action={completeAction} submitLabel="Concluir" inline>
                    <input type="hidden" name="id" value={selected.id} />
                    <input name="amount" required defaultValue={(selected.estimatedCents / 100).toFixed(2).replace(".", ",")} className="w-28 rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm" aria-label="Valor recebido" />
                    <select name="payment" className="rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm" aria-label="Forma de pagamento">
                      <option>PIX</option><option>Dinheiro</option><option>Cartão de débito</option><option>Cartão de crédito</option><option>Pacote/Assinatura</option><option>Outro</option>
                    </select>
                  </ActionForm>
                </div>
                <details className="rounded-xl border border-ink-700 p-3">
                  <summary className="cursor-pointer text-xs font-semibold text-ink-300">Remarcar</summary>
                  <div className="mt-3">
                    <BookingForm units={[{ id: unit.id, name: unit.name }]} services={[{ id: selected.serviceId, name: selected.service.name, unitId: unit.id, durationMin: selected.service.durationMin, priceCents: selected.service.priceCents }]}
                      professionals={allPros.filter((p) => p.unitId === unit.id).map((p) => ({ id: p.id, name: p.name, unitId: p.unitId }))} defaultUnit={unit.id} defaultDate={zonedParts(selected.startsAt, tz).dateStr}
                      reschedule={{ appointmentId: selected.id, serviceId: selected.serviceId, professionalId: selected.professionalId, action: rescheduleAction }} />
                  </div>
                </details>
                <ActionForm action={cancelAction} submitLabel="Cancelar agendamento" variant="danger" confirm="Cancelar este agendamento?">
                  <input type="hidden" name="id" value={selected.id} />
                  <input name="reason" required placeholder="Motivo do cancelamento" className="w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm" />
                </ActionForm>
              </div>
            )}
          </Card>
        )}
      </div>
    </>
  );
}

type Appt = Awaited<ReturnType<typeof prisma.appointment.findMany<{ include: { client: true; service: true; professional: true } }>>>[number];
type Pro = Awaited<ReturnType<typeof prisma.professional.findMany<{ include: { schedules: true } }>>>[number];

function DayView({ pros, appts, offs, date, tz, link, selectedId }: { pros: Pro[]; appts: Appt[]; offs: { professionalId: string; startsAt: Date; endsAt: Date; type: string }[]; date: string; tz: string; link: (id: string) => string; selectedId?: string }) {
  if (!pros.length) return <p className="p-8 text-center text-sm text-ink-400">Nenhum profissional ativo nesta unidade.</p>;
  const wd = weekdayOf(date);
  const scheds = pros.map((p) => p.schedules.find((s) => s.weekday === wd)).filter(Boolean) as Pro["schedules"];
  const startMin = Math.min(480, ...scheds.map((s) => s.startMin), ...appts.map((a) => zonedParts(a.startsAt, tz).minutes));
  const endMin = Math.max(1200, ...scheds.map((s) => s.endMin));
  const height = (endMin - startMin) * PX;
  const hours: number[] = [];
  for (let m = Math.ceil(startMin / 60) * 60; m < endMin; m += 60) hours.push(m);
  const dayStart = zonedToUtc(date, 0, tz).getTime();
  const toMin = (d: Date) => Math.round((d.getTime() - dayStart) / 60000);
  return (
    <div className="scroll-thin overflow-x-auto">
      <div className="flex min-w-max">
        <div className="sticky left-0 z-10 w-14 shrink-0 border-r border-ink-800 bg-ink-850">
          <div className="h-10 border-b border-ink-800" />
          <div className="relative" style={{ height }}>
            {hours.map((h) => <div key={h} className="absolute right-2 -translate-y-1/2 text-[10px] text-ink-400" style={{ top: (h - startMin) * PX }}>{minToHHMM(h)}</div>)}
          </div>
        </div>
        {pros.map((p) => {
          const s = p.schedules.find((x) => x.weekday === wd);
          const mine = appts.filter((a) => a.professionalId === p.id);
          const myOffs = offs.filter((o) => o.professionalId === p.id);
          return (
            <div key={p.id} className="w-44 shrink-0 border-r border-ink-800">
              <div className="flex h-10 items-center justify-between border-b border-ink-800 px-2 text-xs font-semibold text-white">
                <span className="truncate">{p.name}</span>{!s && <Badge color="yellow">folga</Badge>}
              </div>
              <div className="relative" style={{ height, background: s ? undefined : "repeating-linear-gradient(45deg,#f1f1f3,#f1f1f3 6px,#e9e9ec 6px,#e9e9ec 12px)" }}>
                {hours.map((h) => <div key={h} className="absolute inset-x-0 border-t border-ink-800/70" style={{ top: (h - startMin) * PX }} />)}
                {s && <>
                  <div className="absolute inset-x-0 bg-black/40" style={{ top: 0, height: Math.max(0, (s.startMin - startMin) * PX) }} />
                  <div className="absolute inset-x-0 bg-black/40" style={{ top: (s.endMin - startMin) * PX, bottom: 0 }} />
                  {s.breakStartMin != null && s.breakEndMin != null && (
                    <div className="absolute inset-x-1 grid place-items-center rounded-md border border-dashed border-ink-600 text-[10px] text-ink-400" style={{ top: (s.breakStartMin - startMin) * PX, height: (s.breakEndMin - s.breakStartMin) * PX }}>almoço</div>
                  )}
                </>}
                {myOffs.map((o, i) => {
                  const a = Math.max(startMin, toMin(o.startsAt)), b = Math.min(endMin, toMin(o.endsAt));
                  return b > a ? <div key={i} className="absolute inset-x-1 grid place-items-center rounded-md bg-yellow-500/10 text-[10px] text-yellow-200" style={{ top: (a - startMin) * PX, height: (b - a) * PX }}>{o.type.toLowerCase()}</div> : null;
                })}
                {mine.map((a) => {
                  const top = (toMin(a.startsAt) - startMin) * PX, h = Math.max(22, (toMin(a.endsAt) - toMin(a.startsAt)) * PX - 2);
                  return (
                    <Link key={a.id} href={link(a.id)} className={clsx("absolute inset-x-1 overflow-hidden rounded-lg border px-1.5 py-1 text-[11px] leading-tight hover:brightness-125", STATUS[a.status].block, selectedId === a.id && "ring-2 ring-white")} style={{ top, height: h }}>
                      <div className="font-semibold text-white">{minToHHMM(zonedParts(a.startsAt, tz).minutes)} {a.client.name}</div>
                      <div className="truncate text-ink-300">{a.service.name}{a.source === "IA" ? " · IA" : ""}</div>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function WeekView({ appts, start, tz, link, dayLink }: { appts: Appt[]; start: string; tz: string; link: (id: string) => string; dayLink: (d: string) => string }) {
  const days = Array.from({ length: 7 }, (_, i) => addDaysStr(start, i));
  return (
    <div className="grid divide-y divide-ink-800 md:grid-cols-7 md:divide-x md:divide-y-0">
      {days.map((d) => {
        const list = appts.filter((a) => zonedParts(a.startsAt, tz).dateStr === d);
        return (
          <div key={d} className="min-h-40 p-2">
            <Link href={dayLink(d)} className="mb-2 block text-xs font-semibold capitalize text-ink-300 hover:text-brand-300">{weekdayNamePt(d).slice(0, 3)} {d.slice(8)}/{d.slice(5, 7)} <span className="text-ink-400">({list.filter((a) => a.status !== "CANCELADO").length})</span></Link>
            <div className="space-y-1">
              {list.map((a) => (
                <Link key={a.id} href={link(a.id)} className={clsx("block rounded-lg border px-2 py-1 text-[11px]", STATUS[a.status].block)}>
                  <span className="font-semibold text-white">{minToHHMM(zonedParts(a.startsAt, tz).minutes)}</span> {a.client.name}
                  <div className="truncate text-ink-400">{a.professional.name} · {a.service.name}</div>
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MonthView({ appts, month, tz, dayLink, today }: { appts: Appt[]; month: string; tz: string; dayLink: (d: string) => string; today: string }) {
  const first = `${month}-01`;
  const lead = weekdayOf(first);
  const [y, m] = month.split("-").map(Number);
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => addDaysStr(first, i))];
  return (
    <div>
      <div className="grid grid-cols-7 border-b border-ink-800 text-center text-[11px] uppercase text-ink-400">{["dom", "seg", "ter", "qua", "qui", "sex", "sáb"].map((d) => <div key={d} className="py-2">{d}</div>)}</div>
      <div className="grid grid-cols-7">
        {cells.map((d, i) => {
          if (!d) return <div key={i} className="min-h-20 border-b border-r border-ink-800 bg-ink-900/40" />;
          const list = appts.filter((a) => zonedParts(a.startsAt, tz).dateStr === d && a.status !== "CANCELADO");
          return (
            <Link key={d} href={dayLink(d)} className={clsx("min-h-20 border-b border-r border-ink-800 p-1.5 hover:bg-ink-800 sm:min-h-24", d === today && "bg-brand-500/5")}>
              <div className={clsx("text-xs", d === today ? "font-bold text-brand-400" : "text-ink-300")}>{Number(d.slice(8))}</div>
              {list.length > 0 && <div className="mt-1 text-[11px] text-white"><span className="rounded bg-brand-500/20 px-1.5 py-0.5 text-brand-300">{list.length} agend.</span></div>}
              <div className="mt-1 hidden space-y-0.5 sm:block">{list.slice(0, 2).map((a) => <div key={a.id} className="truncate text-[10px] text-ink-400">{minToHHMM(zonedParts(a.startsAt, tz).minutes)} {a.client.name.split(" ")[0]}</div>)}</div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
