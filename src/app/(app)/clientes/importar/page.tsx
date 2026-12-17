import { requireUser } from "@/lib/auth";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { Card, PageHeader, Select, Field, Alert, Input } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { importAction, syncAppBarberClientsAction, syncAppBarberHistoryAction } from "../actions";
import { addDaysStr, todayStr } from "@/lib/time";

export default async function ImportPage() {
  const user = await requireUser("clients.manage");
  const units = await visibleUnits(user);
  const shoppingUnit = units.find((u) => u.name.toLocaleLowerCase("pt-BR").includes("shopping"));
  const historyEnd = shoppingUnit ? todayStr(shoppingUnit.timezone) : todayStr();
  const historyStart = addDaysStr(historyEnd, -30);
  return (
    <>
      <PageHeader title="Importar clientes e histórico" subtitle="Importe dados de planilhas ou sincronize a unidade Shopping Eusébio com o AppBarber." />
      <Card title="Sincronização AppBarber — Shopping Eusébio" subtitle="Importação manual, sem disparar mensagens ou campanhas.">
        {shoppingUnit?.appbarberCode ? (
          <div className="space-y-4">
            <p className="text-sm text-ink-300">Unidade vinculada: <b className="text-white">{shortUnit(shoppingUnit.name)}</b>. A importação é feita em lotes de até 20 páginas por execução para respeitar os limites da API; cada página bem-sucedida é cobrada.</p>
            <ActionForm action={syncAppBarberClientsAction} submitLabel="Importar lote de clientes (20 páginas)">
              <input type="hidden" name="unitId" value={shoppingUnit.id} />
              <Field label="Página inicial (0, 20, 40...)">
                <Input name="startPage" type="number" min="0" step="20" defaultValue="0" required />
              </Field>
            </ActionForm>
            <p className="text-xs text-ink-400">Cada execução consulta até 20 páginas. A mensagem de resultado informa a próxima página para continuar sem repetir os lotes anteriores.</p>
            <div className="border-t border-ink-700 pt-4">
              <div className="mb-2 text-sm font-semibold text-white">Importar histórico de atendimentos realizados</div>
              <p className="mb-3 text-xs text-ink-400">O AppBarber limita cada consulta a até 31 dias. Informe o período desejado; somente registros realizados e com código de faturamento serão aproveitados. Cada período gera uma requisição cobrada.</p>
              <ActionForm action={syncAppBarberHistoryAction} submitLabel="Importar histórico deste período">
                <input type="hidden" name="unitId" value={shoppingUnit.id} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Data inicial"><Input name="startDate" type="date" defaultValue={historyStart} required /></Field>
                  <Field label="Data final"><Input name="endDate" type="date" defaultValue={historyEnd} required /></Field>
                </div>
              </ActionForm>
            </div>
            <Alert title="Proteção dos dados e campanhas">A sincronização não presume consentimento para WhatsApp, não apaga descadastros e não envia promoções. Clientes já vinculados a outra unidade não serão transferidos.</Alert>
          </div>
        ) : (
          <Alert title="Shopping Eusébio não configurado">Cadastre ou confirme o código AppBarber desta unidade em <a href="/unidades" className="underline">Unidades</a>. A sincronização não ficará disponível para as demais unidades.</Alert>
        )}
      </Card>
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
