"use client";
import { useState, useTransition, useEffect } from "react";
import { getSlotsAction, searchClientsAction, createAppointmentAction } from "./actions";
import type { AvailableSlots } from "@/lib/booking";
import { ActionForm } from "@/components/action-form";
import clsx from "clsx";

type Opt = { id: string; name: string };
const field = "w-full rounded-xl border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white focus:border-brand-500 focus:outline-none";

export function BookingForm({ units, services, professionals, defaultUnit, defaultDate, reschedule }: {
  units: Opt[]; services: (Opt & { unitId: string; durationMin: number; priceCents: number })[]; professionals: (Opt & { unitId: string })[];
  defaultUnit: string; defaultDate: string;
  reschedule?: { appointmentId: string; serviceId: string; professionalId: string; action: (prev: import("@/lib/action").ActionState, fd: FormData) => Promise<import("@/lib/action").ActionState> };
}) {
  const [unitId, setUnit] = useState(defaultUnit);
  const [serviceId, setService] = useState(reschedule?.serviceId ?? "");
  const [proId, setPro] = useState(reschedule?.professionalId ?? "");
  const [date, setDate] = useState(defaultDate);
  const [slots, setSlots] = useState<AvailableSlots[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<{ professionalId: string; startsAt: string; label: string } | null>(null);
  const [pending, start] = useTransition();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; name: string; phone: string }[]>([]);
  const [client, setClient] = useState<{ id: string; name: string } | null>(null);

  const unitServices = services.filter((s) => s.unitId === unitId);
  const unitPros = professionals.filter((p) => p.unitId === unitId);

  useEffect(() => {
    setPick(null); setSlots(null); setErr(null);
    if (!serviceId || !date) return;
    start(async () => {
      const r = await getSlotsAction({ unitId, serviceId, date, professionalId: proId || null });
      if (r.ok) setSlots(r.data); else setErr(r.message);
    });
  }, [unitId, serviceId, proId, date]);

  useEffect(() => {
    if (reschedule) return;
    const t = setTimeout(async () => setFound(q.trim().length >= 2 ? await searchClientsAction(q) : []), 250);
    return () => clearTimeout(t);
  }, [q, reschedule]);

  return (
    <div className="space-y-3">
      {!reschedule && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="mb-1 block text-xs text-ink-300">Unidade</span>
            <select className={field} value={unitId} onChange={(e) => { setUnit(e.target.value); setService(""); setPro(""); }}>
              {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <label className="block"><span className="mb-1 block text-xs text-ink-300">Serviço</span>
            <select className={field} value={serviceId} onChange={(e) => setService(e.target.value)}>
              <option value="">Selecione…</option>
              {unitServices.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.durationMin} min · {(s.priceCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</option>)}
            </select>
            {!unitServices.length && <span className="mt-1 block text-xs text-brand-300">Nenhum serviço cadastrado nesta unidade.</span>}
          </label>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-xs text-ink-300">Profissional</span>
          <select className={field} value={proId} onChange={(e) => setPro(e.target.value)}>
            <option value="">Primeiro disponível (todos)</option>
            {unitPros.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="block"><span className="mb-1 block text-xs text-ink-300">Data</span>
          <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>

      <div className="rounded-xl border border-ink-700 bg-ink-900 p-3">
        <div className="mb-2 text-xs font-medium text-ink-300">Horários livres (agenda consultada agora)</div>
        {pending && <p className="text-sm text-ink-400">Consultando agenda…</p>}
        {err && <p className="text-sm text-red-300">{err}</p>}
        {!pending && !serviceId && <p className="text-sm text-ink-400">Escolha o serviço para ver os horários.</p>}
        {!pending && slots?.map((p) => (
          <div key={p.professionalId} className="mb-2">
            <div className="mb-1 text-xs text-ink-400">{p.professionalName} {p.status === "FOLGA" && <span className="text-brand-300">· folga</span>}{p.status === "SEM_HORARIOS" && <span> · sem horários livres</span>}</div>
            <div className="flex flex-wrap gap-1.5">
              {p.slots.map((s) => {
                const on = pick?.startsAt === s.startsAt && pick.professionalId === p.professionalId;
                return (
                  <button type="button" key={s.startsAt} onClick={() => setPick({ professionalId: p.professionalId, startsAt: s.startsAt, label: `${s.time} com ${p.professionalName}` })}
                    className={clsx("rounded-lg border px-2.5 py-1 text-xs tabular-nums", on ? "border-brand-500 bg-brand-500 text-black" : "border-ink-600 text-ink-300 hover:border-brand-500")}>{s.time}</button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {reschedule ? (
        <ActionForm action={reschedule.action} submitLabel="Confirmar remarcação">
          <input type="hidden" name="id" value={reschedule.appointmentId} />
          <input type="hidden" name="startsAt" value={pick?.startsAt ?? ""} />
          <input type="hidden" name="professionalId" value={pick?.professionalId ?? ""} />
          {pick && <p className="text-sm text-brand-300">Novo horário: {pick.label}</p>}
        </ActionForm>
      ) : (
        <ActionForm action={createAppointmentAction} submitLabel="Registrar agendamento">
          <input type="hidden" name="unitId" value={unitId} />
          <input type="hidden" name="serviceId" value={serviceId} />
          <input type="hidden" name="professionalId" value={pick?.professionalId ?? ""} />
          <input type="hidden" name="startsAt" value={pick?.startsAt ?? ""} />
          <input type="hidden" name="clientId" value={client?.id ?? ""} />
          <div>
            <span className="mb-1 block text-xs text-ink-300">Cliente</span>
            {client ? (
              <div className="flex items-center justify-between rounded-xl border border-brand-500/40 bg-brand-500/10 px-3 py-2 text-sm">
                {client.name}<button type="button" className="text-xs text-ink-300 underline" onClick={() => setClient(null)}>trocar</button>
              </div>
            ) : (
              <>
                <input className={field} placeholder="Buscar por nome ou telefone…" value={q} onChange={(e) => setQ(e.target.value)} />
                {found.length > 0 && (
                  <div className="mt-1 divide-y divide-ink-800 rounded-xl border border-ink-700 bg-ink-900">
                    {found.map((c) => <button type="button" key={c.id} className="block w-full px-3 py-2 text-left text-sm hover:bg-ink-800" onClick={() => { setClient(c); setQ(""); setFound([]); }}>{c.name} <span className="text-ink-400">· {c.phone}</span></button>)}
                  </div>
                )}
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <input name="newName" className={field} placeholder="ou novo cliente: nome" />
                  <input name="newPhone" className={field} placeholder="telefone com DDD" inputMode="tel" />
                </div>
              </>
            )}
          </div>
          <input name="notes" className={field} placeholder="Observações (opcional)" />
          {pick && <p className="text-sm text-brand-300">Horário escolhido: {pick.label}</p>}
        </ActionForm>
      )}
    </div>
  );
}
