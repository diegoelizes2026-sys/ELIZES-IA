import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { visibleUnits, shortUnit } from "@/lib/scope";
import { minToHHMM } from "@/lib/time";
import { Card, PageHeader, Table, Td, Badge, Input, Select, Field } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { createProfessionalAction } from "./actions";

const WD = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export default async function ProfissionaisPage() {
  const user = await requireUser("professionals.view");
  const units = await visibleUnits(user);
  const pros = await prisma.professional.findMany({
    where: { unitId: { in: units.map((u) => u.id) } },
    include: { unit: true, schedules: { orderBy: { weekday: "asc" } }, _count: { select: { services: true } } },
    orderBy: [{ unit: { name: "asc" } }, { name: "asc" }],
  });
  const manage = can(user.role, "professionals.manage");
  return (
    <>
      <PageHeader title="Profissionais" subtitle="Jornada, folgas, intervalos e serviços de cada barbeiro. A IA só oferece horários de quem está realmente disponível." />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card>
          <Table head={["Profissional", "Unidade", "Jornada semanal", "Serviços", "Status"]}>
            {pros.map((p) => (
              <tr key={p.id} className="hover:bg-ink-800/50">
                <Td className="font-medium text-white">{manage ? <Link href={`/profissionais/${p.id}`} className="hover:text-brand-300">{p.name}</Link> : p.name}</Td>
                <Td>{shortUnit(p.unit.name)}</Td>
                <Td>
                  {p.schedules.length ? (
                    <div className="flex flex-wrap gap-1">{p.schedules.map((s) => <span key={s.weekday} className="rounded bg-ink-800 px-1.5 py-0.5 text-[11px]">{WD[s.weekday]} {minToHHMM(s.startMin)}–{minToHHMM(s.endMin)}</span>)}</div>
                  ) : <Badge color="yellow">jornada não definida</Badge>}
                </Td>
                <Td>{p._count.services ? `${p._count.services} vinculados` : <span className="text-ink-400">todos da unidade</span>}</Td>
                <Td>{p.active ? <Badge color="green">ativo</Badge> : <Badge>inativo</Badge>}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        {manage && (
          <Card title="Adicionar profissional">
            <ActionForm action={createProfessionalAction} submitLabel="Cadastrar" resetOnSuccess>
              <Field label="Nome"><Input name="name" required /></Field>
              <Field label="Telefone (opcional)"><Input name="phone" /></Field>
              <Field label="Unidade"><Select name="unitId">{units.map((u) => <option key={u.id} value={u.id}>{shortUnit(u.name)}</option>)}</Select></Field>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
