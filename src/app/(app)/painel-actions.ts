"use server";
import { revalidatePath } from "next/cache";
import { assertUser } from "@/lib/auth";
import { run, type ActionState } from "@/lib/action";
import { effectiveUnitIds } from "@/lib/scope";
import { refreshDaySummaries } from "@/lib/day-summary";

export async function refreshDaySummaryAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("dashboard.view");
    const unit = String(fd.get("unidade") ?? "") || undefined;
    const ids = effectiveUnitIds(user, unit);
    const r = await refreshDaySummaries(user.organizationId, ids);
    if (/com erro/.test(r)) { revalidatePath("/", "layout"); throw new Error(`Consulta ao AppBarber feita, mas com erros. ${r}`); }
    return `Números do AppBarber atualizados. ${r}`;
  }, "/");
}
