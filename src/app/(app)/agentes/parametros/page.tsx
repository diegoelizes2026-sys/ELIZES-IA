import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { AI_PARAM_FIELDS, unitAiParams } from "@/lib/ai/unit-params";
import { PageHeader, Card, Badge, Textarea, Alert } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { saveUnitAiParamsAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function ParametrosIAPage({ searchParams }: { searchParams: Promise<{ unidade?: string }> }) {
  const user = await requireUser("agents.manage");
  const sp = await searchParams;
  const units = (await visibleUnits(user)).filter((u) => u.organizationId === user.organizationId);
  const unit = units.find((u) => u.id === sp.unidade) ?? units.find((u) => u.enabled) ?? units[0];

  return (
    <div className="space-y-6">
      <PageHeader title="Parâmetros da IA" subtitle="Informações de cada unidade que a IA usa no atendimento, no mesmo formato da Lifty. Preencha e salve.">
        <Link href="/agentes" className="text-sm text-brand-500 hover:underline">← Agentes de IA</Link>
      </PageHeader>

      {!unit ? <Alert title="Nenhuma unidade">Cadastre uma unidade primeiro.</Alert> : (
        <>
          <div className="flex flex-wrap gap-2">
            {units.map((u) => (
              <Link key={u.id} href={`/agentes/parametros?unidade=${u.id}`}
                className={`rounded-xl border px-3.5 py-2 text-sm ${u.id === unit.id ? "border-brand-500 bg-brand-500/15 text-white" : "border-ink-600 bg-ink-800 text-ink-300 hover:border-brand-500/60"}`}>
                {shortUnit(u.name)} {Object.keys(unitAiParams(u.settings)).length ? "✓" : ""}
              </Link>
            ))}
          </div>

          <Card title={unit.name} action={unit.enabled ? <Badge color="green">IA ativa</Badge> : <Badge>IA desligada</Badge>}
            subtitle={unit.enabled ? "A IA usa estes parâmetros ao atender esta unidade." : "A IA não atende esta unidade (habilite em Unidades). Os dados servem só para informar clientes de outras unidades."}>
            <ActionForm action={saveUnitAiParamsAction} submitLabel="Salvar">
              <input type="hidden" name="unitId" value={unit.id} />
              <div className="overflow-hidden rounded-xl border border-ink-700">
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] border-b border-ink-700 bg-ink-800 text-sm font-semibold text-white">
                  <div className="p-3">Título do Parâmetro</div><div className="p-3">Valor</div>
                </div>
                <Row label="codigo_empresa" hint="Código do AppBarber (altere em Unidades).">
                  <div className="rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-ink-300">{unit.appbarberCode ?? "—"}</div>
                </Row>
                {AI_PARAM_FIELDS.map((f) => (
                  <Row key={f.key} label={f.label} hint={f.hint}>
                    <Textarea name={f.key} defaultValue={unitAiParams(unit.settings)[f.key] ?? ""} rows={f.rows} className="min-h-0" />
                  </Row>
                ))}
              </div>
            </ActionForm>
          </Card>
          <p className="text-xs text-ink-400">Preços, serviços, profissionais e horários livres a IA consulta sozinha no sistema/AppBarber; não é preciso escrever aqui. As regras fixas da plataforma continuam valendo acima destes parâmetros.</p>
        </>
      )}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] border-b border-ink-700 last:border-b-0">
      <div className="p-3"><div className="font-mono text-sm text-white">{label}</div><div className="mt-1 text-xs text-ink-400">{hint}</div></div>
      <div className="p-3">{children}</div>
    </div>
  );
}
