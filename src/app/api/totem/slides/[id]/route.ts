import { prisma } from "@/lib/db";

/**
 * Imagem ou vídeo de uma promoção do totem. Só entrega promoções ativas (material de divulgação, sem dado de cliente).
 * Atende pedidos por pedaço (Range): o Safari do iPad só toca vídeo assim.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Não encontrada", { status: 404 });
  const s = await prisma.totemSlide.findFirst({ where: { id, active: true }, select: { image: true, mime: true } });
  if (!s) return new Response("Não encontrada", { status: 404 });
  const body = new Uint8Array(s.image);
  const size = body.byteLength;
  const base = { "Content-Type": s.mime, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes" };

  const range = req.headers.get("range");
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start: number, end: number;
    if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
    else { start = Math.max(0, size - Number(m[2])); end = size - 1; }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });
    }
    return new Response(body.subarray(start, end + 1), {
      status: 206,
      headers: { ...base, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(body, { headers: { ...base, "Content-Length": String(size) } });
}
