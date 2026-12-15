import { notFound } from "next/navigation";
import { requireUser, canAccessUnit } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { shortUnit } from "@/lib/scope";
import { minToHHMM, formatDateTimeBR, formatDateBR } from "@/lib/time";
import { Card, PageHeader, Input, Select, Field, Badge, Table, Td, brl } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { updateProfessionalAction, saveScheduleAction, addTimeOffAction, removeTimeOffAction, transferProfessionalAction } from "../actions";

const WD = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export default async function ProfessionalPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("professionals.manage");
  const { id } = await params;
  const pro = await prisma.professional.findUnique({
    where: { id },
    include: { unit: true, schedules: true, services: true, timeOffs: { where: { endsAt: { gte: new Date() } }, orderBy: { startsAt: "asc" } }, transfers: { orderBy: { createdAt: "desc" } } },
  });
  if (!pro || !canAccessUnit(user, pro.unitId)) notFound();
  const [services, visits] = await Promise.all([
    prisma.service.findMany({ where: { unitId: pro.unitId, active: true }, orderBy: { name: "asc" } }),
    prisma.visit.findMany({ where: { professionalId: pro.id }, include: { client: true }, orderBy: { performedAt: "desc" }, take: 15 }),
  ]);
  const allUnits = await prisma.unit.findMany({ orderBy: { name: "asc" } });
  return (
    <>
      <PageHeader title={pro.name} subtitle={shortUnit(pro.unit.name)} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Dados e serviços realizados" subtitle="Sem serviços marcados = realiza todos os serviços da unidade.">
          <ActionForm action={updateProfessionalAction}>
            <input type="hidden" name="id" value={pro.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome"><Input name="name" defaultValue={pro.name} required /></Field>
              <Field label="Telefone"><Input name="phone" defaultValue={pro.phone ?? ""} /></Field>
              <Field label="ID no AppBarber (opcional)"><Input name="appbarberId" defaultValue={pro.appbarberId ?? ""} /></Field>
              <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" name="active" defaultChecked={pro.active} className="accent-orange-500" /> Ativo</label>
            </div>
            <div className="flex flex-wrap gap-2">
              {services.length ? services.map((s) => (
                <label key={s.id} className="flex items-center gap-1.5 rounded-lg border border-ink-700 px-2 py-1 text-xs">
                  <input type="checkbox" name="services" value={s.id} defaultChecked={pro.services.some((x) => x.serviceId === s.id)} className="accent-orange-500" />{s.name}
                </label>
              )) : <span className="text-xs text-ink-400">Nenhum serviço cadastrado nesta unidade.</span>}
            </div>
          </ActionForm>
        </Card>

        <Card title="Jornada semanal, almoço e folga semanal" subtitle="Desmarque o dia para folga semanal. Horários no fuso da unidade.">
          <ActionForm action={saveScheduleAction} submitLabel="Salvar jornada">
            <input type="hidden" name="id" value={pro.id} />
            <div className="space-y-2">
              {WD.map((label, wd) => {
                const s = pro.schedules.find((x) => x.weekday === wd);
                return (
                  <div key={wd} className="grid grid-cols-[90px_1fr] items-center gap-2 text-sm sm:grid-cols-[100px_repeat(4,1fr)]">
                    <label className="flex items-center gap-1.5"><input type="checkbox" name={`on_${wd}`} defaultChecked={!!s} className="accent-orange-500" />{label}</label>
                    <div className="col-span-1 grid grid-cols-2 gap-2 sm:col-span-4 sm:grid-cols-4">
                      <Input type="time" name={`start_${wd}`} defaultValue={s ? minToHHMM(s.startMin) : "09:00"} aria-label="Início" />
                      <Input type="time" name={`end_${wd}`} defaultValue={s ? minToHHMM(s.endMin) : "19:00"} aria-label="Fim" />
                      <Input type="time" name={`bstart_${wd}`} defaultValue={s?.breakStartMin != null ? minToHHMM(s.breakStartMin) : ""} aria-label="Início almoço" title="Início do almoço" />
                      <Input type="time" name={`bend_${wd}`} defaultValue={s?.breakEndMin != null ? minToHHMM(s.breakEndMin) : ""} aria-label="Fim almoço" title="Fim do almoço" />
                    </div>
                  </div>
                );
              })}
              <p className="text-xs text-ink-400">Colunas: início · fim do expediente · início · fim do almoço/intervalo.</p>
            </div>
          </ActionForm>
        </Card>

        <Card title="Folgas, férias e bloqueios">
          <ActionForm action={addTimeOffAction} submitLabel="Registrar" resetOnSuccess>
            <input type="hidden" name="id" value={pro.id} />
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label="Tipo"><Select name="type"><option value="FOLGA">Folga</option><option value="FERIAS">Férias</option><option value="BLOQUEIO">Bloqueio de horário</option></Select></Field>
              <Field label="De"><Input type="date" name="from" required /></Field>
              <Field label="Até"><Input type="date" name="to" /></Field>
              <Field label="Hora início (opcional)"><Input type="time" name="startTime" /></Field>
              <Field label="Hora fim (opcional)"><Input type="time" name="endTime" /></Field>
              <Field label="Motivo"><Input name="reason" /></Field>
            </div>
          </ActionForm>
          <div className="mt-4 space-y-2">
            {pro.timeOffs.map((o) => (
              <div key={o.id} className="flex items-center justify-between rounded-xl border border-ink-700 px-3 py-2 text-sm">
                <span><Badge color="yellow">{o.type.toLowerCase()}</Badge> {formatDateTimeBR(o.startsAt, pro.unit.timezone)} → {formatDateTimeBR(o.endsAt, pro.unit.timezone)} {o.reason && <span className="text-ink-400">· {o.reason}</span>}</span>
                <ActionForm action={removeTimeOffAction} submitLabel="Remover" variant="secondary"><input type="hidden" name="offId" value={o.id} /></ActionForm>
              </div>
            ))}
            {!pro.timeOffs.length && <p className="text-sm text-ink-400">Nenhuma folga futura.</p>}
          </div>
        </Card>

        {can(user.role, "professionals.transfer") && (
          <Card title="Transferir para outra unidade" subtitle="Requer autorização administrativa. Fica registrado quem autorizou.">
            <ActionForm action={transferProfessionalAction} submitLabel="Transferir" variant="danger" confirm="Confirmar a transferência do profissional?">
              <input type="hidden" name="id" value={pro.id} />
              <Field label="Nova unidade"><Select name="toUnitId">{allUnits.filter((u) => u.id !== pro.unitId).map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
              <Field label="Motivo"><Input name="reason" /></Field>
            </ActionForm>
            {pro.transfers.length > 0 && <p className="mt-3 text-xs text-ink-400">{pro.transfers.length} transferência(s) registrada(s); última em {formatDateBR(pro.transfers[0].createdAt)}.</p>}
          </Card>
        )}

        <Card title="Histórico de atendimentos" className="lg:col-span-2">
          <Table head={["Data", "Cliente", "Serviço", "Valor"]}>
            {visits.map((v) => <tr key={v.id}><Td>{formatDateBR(v.performedAt)}</Td><Td className="text-white">{v.client.name}</Td><Td>{v.serviceName}</Td><Td>{brl(v.amountCents)}</Td></tr>)}
          </Table>
        </Card>
      </div>
    </>
  );
}
