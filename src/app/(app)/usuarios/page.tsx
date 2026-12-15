import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/permissions";
import { shortUnit } from "@/lib/scope";
import { formatDateTimeBR } from "@/lib/time";
import { PageHeader, Card, Badge, Input, Select, Field, Table, Td } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { createUserAction, updateUserAction, toggleUserAction, resetPasswordAction } from "./actions";
import type { Unit, Professional, User, UserUnit } from "@prisma/client";

function UserFields({ u, units, pros }: { u?: User & { units: UserUnit[] }; units: Unit[]; pros: (Professional & { unit: Unit })[] }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Nome"><Input name="name" defaultValue={u?.name} required /></Field>
        {!u && <Field label="E-mail"><Input name="email" type="email" required /></Field>}
        <Field label="Perfil"><Select name="role" defaultValue={u?.role ?? "RECEPCAO"}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Profissional (só para barbeiro)"><Select name="professionalId" defaultValue={u?.professionalId ?? ""}><option value="">—</option>{pros.map((p) => <option key={p.id} value={p.id}>{p.name} · {shortUnit(p.unit.name)}</option>)}</Select></Field>
      </div>
      <Field label="Unidades com acesso" hint="Administrador acessa todas. Gerente e recepção só veem as unidades marcadas. Barbeiro vê apenas a própria agenda.">
        <div className="flex flex-wrap gap-3">
          {units.map((x) => <label key={x.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="unitIds" value={x.id} defaultChecked={u?.units.some((y) => y.unitId === x.id)} className="accent-orange-500" />{shortUnit(x.name)}</label>)}
        </div>
      </Field>
    </>
  );
}

export default async function UsuariosPage({ searchParams }: { searchParams: Promise<{ editar?: string }> }) {
  const sp = await searchParams;
  const me = await requireUser("users.manage");
  const [users, units, pros] = await Promise.all([
    prisma.user.findMany({ where: { organizationId: me.organizationId }, include: { units: { include: { unit: true } }, professional: true }, orderBy: [{ active: "desc" }, { name: "asc" }] }),
    prisma.unit.findMany({ where: { organizationId: me.organizationId }, orderBy: { name: "asc" } }),
    prisma.professional.findMany({ where: { unit: { organizationId: me.organizationId }, active: true }, include: { unit: true }, orderBy: { name: "asc" } }),
  ]);
  const editing = users.find((u) => u.id === sp.editar);
  return (
    <div className="space-y-6">
      <PageHeader title="Usuários e permissões" subtitle="Cada operação fica registrada na auditoria com o usuário que a executou." />
      <Card>
        <Table head={["Nome", "E-mail", "Perfil", "Unidades", "Último acesso", "Status", ""]}>
          {users.map((u) => (
            <tr key={u.id}>
              <Td className="text-white">{u.name}{u.professional && <div className="text-xs text-ink-400">Agenda: {u.professional.name}</div>}</Td>
              <Td>{u.email}</Td>
              <Td><Badge color={u.role === "ADMIN" ? "orange" : "gray"}>{ROLE_LABEL[u.role]}</Badge></Td>
              <Td className="text-xs">{u.role === "ADMIN" ? "Todas" : u.units.map((x) => shortUnit(x.unit.name)).join(", ") || "—"}</Td>
              <Td>{u.lastLoginAt ? formatDateTimeBR(u.lastLoginAt) : "nunca"}</Td>
              <Td><Badge color={u.active ? "green" : "red"}>{u.active ? "Ativo" : "Inativo"}</Badge></Td>
              <Td>
                <div className="flex flex-wrap gap-1">
                  <Link href={`/usuarios?editar=${u.id}`} className="rounded-xl border border-ink-600 bg-ink-800 px-3 py-2 text-sm text-white">Editar</Link>
                  {u.id !== me.id && <ActionForm action={toggleUserAction} submitLabel={u.active ? "Desativar" : "Ativar"} variant={u.active ? "danger" : "secondary"} inline><input type="hidden" name="id" value={u.id} /></ActionForm>}
                  <ActionForm action={resetPasswordAction} submitLabel="Nova senha" variant="secondary" inline confirm="Gerar nova senha provisória? O usuário será desconectado."><input type="hidden" name="id" value={u.id} /></ActionForm>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      {editing ? (
        <Card title={`Editar ${editing.name}`}>
          <ActionForm action={updateUserAction} submitLabel="Salvar"><input type="hidden" name="id" value={editing.id} /><UserFields u={editing} units={units} pros={pros} /></ActionForm>
        </Card>
      ) : (
        <Card title="Novo usuário">
          <ActionForm action={createUserAction} submitLabel="Criar usuário" resetOnSuccess><UserFields units={units} pros={pros} /></ActionForm>
        </Card>
      )}
    </div>
  );
}
