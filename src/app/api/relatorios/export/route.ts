import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { periodFromParams } from "@/lib/metrics";
import { REPORTS, buildReport, type ReportKind } from "@/lib/reports";
import { toPdf, toXlsx } from "@/lib/export";
import { audit } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role, "reports.view")) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const sp = Object.fromEntries(req.nextUrl.searchParams) as Record<string, string | undefined>;
  const kind = (sp.tipo && sp.tipo in REPORTS ? sp.tipo : "geral") as ReportKind;
  const format = sp.formato === "xlsx" ? "xlsx" : "pdf";
  if (sp.unidade && !user.unitIds.includes(sp.unidade)) return NextResponse.json({ error: "Sem acesso à unidade" }, { status: 403 });
  const unitIds = sp.unidade ? [sp.unidade] : user.unitIds;
  const period = periodFromParams(sp);
  const tables = await buildReport(kind, user.organizationId, { unitIds, from: period.from, to: period.to, professionalId: sp.profissional || null, organizationId: user.organizationId });
  const unitName = sp.unidade ? (await prisma.unit.findUnique({ where: { id: sp.unidade } }))?.name : "Todas as unidades";
  const subtitle = `${unitName} · ${period.fromStr.split("-").reverse().join("/")} a ${period.toStr.split("-").reverse().join("/")}`;
  const title = REPORTS[kind];
  const file = `relatorio-${kind}-${period.fromStr}-a-${period.toStr}.${format}`;
  await prisma.reportExport.create({ data: { userId: user.id, type: kind, format, params: sp as Record<string, string> } });
  await audit({ type: "USUARIO", userId: user.id }, "relatorio.exportar", "Report", kind, { formato: format, ...sp } as Record<string, string>);
  const body = format === "pdf" ? toPdf(title, subtitle, tables) : await toXlsx(title, tables);
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${file}"`,
      "Cache-Control": "no-store",
    },
  });
}
