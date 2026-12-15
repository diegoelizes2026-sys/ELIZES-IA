import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { Card, PageHeader, Select, Field, Alert } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { importAction } from "../actions";

export default async function ImportPage() {
  const user = await requireUser("clients.manage");
  const units = await visibleUnits(user);
  return (
    <>
      <PageHeader title="Importar clientes e histórico" subtitle="Use planilhas exportadas do AppBarber (ou de outro sistema) enquanto a integração por API não estiver liberada." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Enviar planilha (CSV ou XLSX)">
          <ActionForm action={importAction} submitLabel="Importar">
            <Field label="Tipo de dado"><Select name="kind"><option value="clientes">Clientes</option><option value="historico">Histórico de atendimentos</option></Select></Field>
            <Field label="Unidade"><Select name="unitId">{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
            <Field label="Arquivo"><input type="file" name="file" accept=".csv,.xlsx" required className="block w-full text-sm text-ink-300 file:mr-3 file:rounded-lg file:border-0 file:bg-ink-700 file:px-3 file:py-2 file:text-white" /></Field>
          </ActionForm>
        </Card>
        <Card title="Formato esperado (primeira linha = cabeçalho)">
          <div className="space-y-3 text-sm text-ink-300">
            <div><div className="font-semibold text-white">Clientes</div><code className="mt-1 block rounded-lg bg-ink-900 p-2 text-xs">nome;telefone;email;nascimento;consentimento</code><p className="mt-1 text-xs text-ink-400">nascimento em DD/MM/AAAA. consentimento = &quot;sim&quot; só se o cliente autorizou promoções.</p></div>
            <div><div className="font-semibold text-white">Histórico de atendimentos</div><code className="mt-1 block rounded-lg bg-ink-900 p-2 text-xs">telefone;data;servico;profissional;valor</code><p className="mt-1 text-xs text-ink-400">valor recebido (ex.: 45,00). O profissional deve ter o mesmo nome do cadastro. Linhas repetidas são ignoradas.</p></div>
            <Alert color="blue">Telefones são o identificador único. Reimportar a mesma planilha atualiza os clientes sem duplicar.</Alert>
          </div>
        </Card>
      </div>
    </>
  );
}
