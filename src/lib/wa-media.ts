// Mídia recebida pelo WhatsApp (Cloud API oficial): baixa pelo ID informado no webhook e transcreve áudio.
// Download oficial: GET /{media-id} devolve uma URL temporária, que só abre com o mesmo token.
import type { WhatsAppNumber } from "@prisma/client";
import { toFile } from "openai";
import { graph, tokenFor } from "./whatsapp";
import { logIntegration } from "./integrations";

const MAX_AUDIO_BYTES = 16 * 1024 * 1024; // limite de áudio do WhatsApp

/** Transcreve o áudio do cliente. Devolve null (sem inventar) se não conseguir; a mensagem segue como "[Áudio]". */
export async function transcribeWhatsAppAudio(number: WhatsAppNumber, mediaId: string, mime?: string): Promise<string | null> {
  try {
    if (!/^\d{5,30}$/.test(mediaId)) return null;
    const { getOpenAI } = await import("./ai/assistant");
    const openai = await getOpenAI(number.organizationId);
    if (!openai) return null;
    const token = await tokenFor(number);
    const meta = await graph(number.organizationId, token, mediaId);
    const url = typeof meta.url === "string" ? meta.url : null;
    if (!url || !/^https:\/\//.test(url)) throw new Error("Meta não devolveu a URL do áudio");
    if (Number(meta.file_size ?? 0) > MAX_AUDIO_BYTES) throw new Error("Áudio maior que 16 MB");
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`Download do áudio: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_AUDIO_BYTES) throw new Error("Áudio vazio ou grande demais");
    const type = (mime || String(meta.mime_type || "audio/ogg")).split(";")[0].trim();
    const ext = type.includes("mpeg") ? "mp3" : type.includes("mp4") || type.includes("aac") ? "m4a" : type.includes("amr") ? "amr" : "ogg";
    const r = await openai.audio.transcriptions.create(
      { file: await toFile(buf, `audio.${ext}`, { type }), model: "gpt-4o-mini-transcribe", language: "pt" },
      { timeout: 30000 },
    );
    const text = r.text?.trim();
    return text ? text.slice(0, 3000) : null;
  } catch (e) {
    await logIntegration(number.organizationId, "OPENAI", "warn", "Não foi possível transcrever o áudio do cliente", { error: (e as Error).message }, number.id).catch(() => {});
    return null;
  }
}
