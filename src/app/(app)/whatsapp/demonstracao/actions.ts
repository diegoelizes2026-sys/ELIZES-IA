"use server";
import { assertUser } from "@/lib/auth";
import { run, str, optStr, type ActionState } from "@/lib/action";
import { audit } from "@/lib/audit";
import { verifyDemoConnection, sendDemoMessage } from "@/lib/wa-demo";

export async function verifyDemoAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("numbers.manage");
    const info = await verifyDemoConnection(user.organizationId, str(fd, "numberId"));
    const parts = [
      info.verified_name && `nome verificado: ${info.verified_name}`,
      info.display_phone_number && `número: ${info.display_phone_number}`,
      info.platform_type && `plataforma: ${info.platform_type}`,
      info.status && `status: ${info.status}`,
      info.quality_rating && `qualidade: ${info.quality_rating}`,
    ].filter(Boolean);
    return `Conexão confirmada pela Meta — ${parts.join(" · ")}`;
  }, "/whatsapp/demonstracao");
}

export async function sendDemoAction(_: ActionState, fd: FormData) {
  return run(async () => {
    const user = await assertUser("numbers.manage");
    const mode = str(fd, "mode") === "text" ? "text" : "template";
    const r = await sendDemoMessage({
      organizationId: user.organizationId, userId: user.id, numberId: str(fd, "numberId"), to: str(fd, "to"), mode,
      text: optStr(fd, "text") ?? undefined, templateName: optStr(fd, "templateName") ?? undefined, templateLang: optStr(fd, "templateLang") ?? undefined,
    });
    await audit({ type: "USUARIO", userId: user.id }, "whatsapp.demonstracao.enviar", "Message", r.messageId, { modo: mode, wamid: r.waMessageId });
    return `Aceita pela Meta (wamid ${r.waMessageId.slice(0, 24)}…). Aguardando o webhook confirmar a entrega.`;
  }, "/whatsapp/demonstracao");
}
