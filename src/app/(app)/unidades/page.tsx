import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { Card, PageHeader, Input, Field, Select, Badge } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { saveUnitAction } from "./actions";

export default async function UnidadesPage() {
  await requireUser("units.manage");
  const units = await prisma.unit.findMany({
    orderBy: [{ isPilot: "desc" }, { name: "asc" }],
    include: { _count: { select: { professionals: { where: { active: true } }, services: { where: { active: true } }, clients: true } } },
  });
  return (
    <>
      <PageHeader title="Unidades" subtitle={`Cada unidade tem profissionais, agenda, clientes, campanhas e configurações próprias. Piloto: ${units.find((u) => u.isPilot)?.name ?? "nenhuma"}.`} />
      <div className="grid gap-4 lg:grid-cols-3">
        {units.map((u) => {
          const s = u.settings as { minLeadMin?: number; maxDaysAhead?: number };
          return (
            <Card key={u.id} title={u.name} subtitle={`${u._count.professionals} profissionais · ${u._count.services} serviços · ${u._count.clients} clientes`}
              action={<div className="flex gap-1">{u.isPilot && <Badge color="orange">piloto</Badge>}{u.enabled ? <Badge color="green">IA ativa</Badge> : <Badge>IA desligada</Badge>}</div>}>
              <ActionForm action={saveUnitAction}>
                <input type="hidden" name="id" value={u.id} />
                <Field label="Nome"><Input name="name" defaultValue={u.name} required /></Field>
                <Field label="Endereço"><Input name="address" defaultValue={u.address ?? ""} /></Field>
                <Field label="Telefone"><Input name="phone" defaultValue={u.phone ?? ""} /></Field>
                <Field label="Link de avaliação no Google"><Input name="googleReviewUrl" defaultValue={u.googleReviewUrl ?? ""} placeholder="https://g.page/r/..." /></Field>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Intervalo (min)"><Select name="slotStepMin" defaultValue={String(u.slotStepMin)}>{[5, 10, 15, 20, 30, 60].map((n) => <option key={n}>{n}</option>)}</Select></Field>
                  <Field label="Antecedência (min)"><Input name="minLeadMin" type="number" defaultValue={s.minLeadMin ?? 30} /></Field>
                  <Field label="Agenda até (dias)"><Input name="maxDaysAhead" type="number" defaultValue={s.maxDaysAhead ?? 60} /></Field>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Agenda oficial" hint="AppBarber: a IA consulta e agenda direto no AppBarber.">
                    <Select name="agendaSource" defaultValue={u.agendaSource}><option value="LOCAL">Agenda própria (SEU ELIZES IA)</option><option value="APPBARBER">AppBarber</option></Select>
                  </Field>
                  <Field label="Código no AppBarber" hint="establishment_code da unidade"><Input name="appbarberCode" inputMode="numeric" defaultValue={u.appbarberCode ?? ""} /></Field>
                </div>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={u.enabled} className="mt-1 accent-orange-500" /><span>Habilitar IA e automações nesta unidade<span className="block text-xs text-ink-400">Deixe desmarcado nas unidades atendidas por outro sistema (ex.: Lifty).</span></span></label>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="isPilot" defaultChecked={u.isPilot} className="mt-1 accent-orange-500" /><span>Unidade piloto<span className="block text-xs text-ink-400">A primeira a usar a IA própria. Só uma por vez; o passo a passo do Painel segue esta unidade.</span></span></label>
              </ActionForm>
            </Card>
          );
        })}
      </div>
    </>
  );
}
