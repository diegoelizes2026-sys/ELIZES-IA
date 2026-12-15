import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/permissions";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Input, Field, Table, Td } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { changePasswordAction } from "./actions";

export default async function ContaPage() {
  const me = await requireUser("account");
  const sessions = await prisma.session.findMany({ where: { userId: me.id, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
  return (
    <div className="space-y-6">
      <PageHeader title="Minha conta" subtitle={`${me.name} · ${me.email} · ${ROLE_LABEL[me.role]}`} />
      <Card title="Trocar senha" className="max-w-lg">
        <ActionForm action={changePasswordAction} submitLabel="Trocar senha" resetOnSuccess>
          <Field label="Senha atual"><Input name="current" type="password" autoComplete="current-password" required /></Field>
          <Field label="Nova senha" hint="Mínimo de 10 caracteres."><Input name="next" type="password" autoComplete="new-password" required /></Field>
          <Field label="Confirmar nova senha"><Input name="confirm" type="password" autoComplete="new-password" required /></Field>
        </ActionForm>
      </Card>
      <Card title="Sessões ativas">
        <Table head={["Início", "Expira", "IP", "Navegador"]}>
          {sessions.map((s) => <tr key={s.id}><Td>{formatDateTimeBR(s.createdAt)}</Td><Td>{formatDateTimeBR(s.expiresAt)}</Td><Td>{s.ip ?? "—"}</Td><Td className="max-w-sm truncate text-xs">{s.userAgent ?? "—"}</Td></tr>)}
        </Table>
      </Card>
    </div>
  );
}
