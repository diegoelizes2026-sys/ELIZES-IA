import type { Campaign, Service, Unit } from "@prisma/client";
import { SENTIMOS_SUA_FALTA_MESSAGE } from "@/lib/campaigns";
import { shortUnit } from "@/lib/scope";
import { Input, Select, Textarea, Field } from "@/components/ui";

export function CampaignFields({ c, units, services }: { c?: Campaign | null; units: Unit[]; services: (Service & { unit: Unit })[] }) {
  const valid = c?.validUntil ? new Date(c.validUntil.getTime() - 3 * 3600000).toISOString().slice(0, 10) : "";
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Nome"><Input name="name" defaultValue={c?.name ?? "SENTIMOS SUA FALTA"} required /></Field>
        <Field label="Tipo"><Select name="type" defaultValue={c?.type ?? "SENTIMOS_SUA_FALTA"}><option value="SENTIMOS_SUA_FALTA">Sentimos sua falta (150+ dias)</option><option value="RECUPERACAO">Recuperação</option><option value="PROMOCAO">Promoção</option></Select></Field>
        <Field label="Unidade"><Select name="unitId" defaultValue={c?.unitId ?? ""}><option value="">Todas</option>{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
        <Field label="Mínimo de dias sem visita"><Input name="minDaysInactive" type="number" min={15} defaultValue={c?.minDaysInactive ?? 150} /></Field>
        <Field label="Máximo de dias (opcional)"><Input name="maxDaysInactive" type="number" defaultValue={c?.maxDaysInactive ?? ""} /></Field>
        <Field label="Modelo aprovado na Meta" hint="Obrigatório para iniciar o envio."><Input name="waTemplateName" defaultValue={c?.waTemplateName ?? ""} placeholder="sentimos_sua_falta" /></Field>
        <Field label="Desconto (%)"><Input name="discountPct" type="number" min={1} max={90} defaultValue={c?.discountPct ?? ""} /></Field>
        <Field label="Preço promocional (R$)"><Input name="promoPrice" defaultValue={c?.promoPriceCents != null ? (c.promoPriceCents / 100).toFixed(2).replace(".", ",") : ""} /></Field>
        <Field label="Válido até"><Input name="validUntil" type="date" defaultValue={valid} /></Field>
      </div>
      <Field label="Serviços participantes" hint="Vazio = todos.">
        <div className="grid max-h-40 gap-1 overflow-y-auto rounded-xl border border-ink-700 p-2 sm:grid-cols-2">
          {services.length === 0 && <span className="text-xs text-ink-400">Nenhum serviço cadastrado.</span>}
          {services.map((s) => <label key={s.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="serviceIds" value={s.id} defaultChecked={c?.serviceIds.includes(s.id)} className="accent-orange-500" />{s.name} <span className="text-xs text-ink-400">({shortUnit(s.unit.name)})</span></label>)}
        </div>
      </Field>
      <Field label="Mensagem" hint="Variáveis: {{nome}}, {{unidade}}, {{oferta}}, {{profissional}}. O texto do modelo aprovado na Meta deve corresponder a esta mensagem.">
        <Textarea name="messageBody" defaultValue={c?.messageBody ?? SENTIMOS_SUA_FALTA_MESSAGE} className="min-h-40" />
      </Field>
    </>
  );
}
