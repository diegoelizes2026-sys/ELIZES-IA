import { prisma } from "@/lib/db";

/** Imagem de uma promoção do totem. Só entrega promoções ativas (material de divulgação, sem dado de cliente). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Não encontrada", { status: 404 });
  const s = await prisma.totemSlide.findFirst({ where: { id, active: true }, select: { image: true, mime: true } });
  if (!s) return new Response("Não encontrada", { status: 404 });
  return new Response(new Uint8Array(s.image), {
    headers: { "Content-Type": s.mime, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
}
