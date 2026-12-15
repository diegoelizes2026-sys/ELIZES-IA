import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { Card, PageHeader, Input, Field, brl, Badge, Alert } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { saveServiceAction } from "./actions";

export default async function ServicosPage() {
  const user = await requireUser("services.manage");
  const units = await visibleUnits(user);
  const services = await prisma.service.findMany({ where: { unitId: { in: units.map((u) => u.id) } }, orderBy: [{ name: "asc" }] });
  return (
    <>
      <PageHeader title="Serviços e preços" subtitle="A assistente informa exatamente estes valores e durações. Nada é inventado." />
      {!services.length && <div className="mb-4"><Alert title="Nenhum serviço cadastrado">Cadastre os serviços reais com preço e duração para liberar agendamentos.</Alert></div>}
      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {units.map((u) => {
            const list = services.filter((s) => s.unitId === u.id);
            return (
              <Card key={u.id} title={shortUnit(u.name)} subtitle={`${list.filter((s) => s.active).length} serviço(s) ativo(s)`}>
                <div className="space-y-2">
                  {list.map((s) => (
                    <details key={s.id} className="rounded-xl border border-ink-700 px-3 py-2">
                      <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm">
                        <span className="font-medium text-white">{s.name}</span>
                        <span className="flex items-center gap-2 text-ink-300">{s.durationMin} min · {brl(s.priceCents)} {!s.active && <Badge>inativo</Badge>}</span>
                      </summary>
                      <div className="mt-3">
                        <ActionForm action={saveServiceAction} inline>
                          <input type="hidden" name="id" value={s.id} />
                          <Field label="Nome"><Input name="name" defaultValue={s.name} /></Field>
                          <Field label="Duração (min)"><Input name="durationMin" type="number" min={5} defaultValue={s.durationMin} className="w-24" /></Field>
                          <Field label="Preço (R$)"><Input name="price" defaultValue={(s.priceCents / 100).toFixed(2).replace(".", ",")} className="w-28" /></Field>
                          <Field label="ID AppBarber"><Input name="appbarberId" defaultValue={s.appbarberId ?? ""} className="w-28" /></Field>
                          <label className="flex items-center gap-1.5 pb-2 text-sm"><input type="checkbox" name="active" defaultChecked={s.active} className="accent-orange-500" /> ativo</label>
                        </ActionForm>
                      </div>
                    </details>
                  ))}
                  {!list.length && <p className="text-sm text-ink-400">Nenhum serviço nesta unidade.</p>}
                </div>
              </Card>
            );
          })}
        </div>
        <Card title="Novo serviço">
          <ActionForm action={saveServiceAction} submitLabel="Cadastrar" resetOnSuccess>
            <Field label="Nome"><Input name="name" required placeholder="Ex.: Corte masculino" /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Duração (min)"><Input name="durationMin" type="number" min={5} required /></Field>
              <Field label="Preço (R$)"><Input name="price" required placeholder="0,00" /></Field>
            </div>
            <div>
              <span className="mb-1 block text-xs text-ink-300">Unidades</span>
              {units.map((u) => <label key={u.id} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" name="unitIds" value={u.id} defaultChecked={u.isPilot} className="accent-orange-500" />{shortUnit(u.name)}</label>)}
            </div>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
