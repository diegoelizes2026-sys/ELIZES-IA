import { cookies } from "next/headers";
import type { Metadata, Viewport } from "next";
import { TOTEM_COOKIE, deviceFromToken } from "@/lib/totem";
import { Kiosk } from "./kiosk";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Autoatendimento · Seu Elizes", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, themeColor: "#0d0d10" };

/** Tablet de autoatendimento. Sem login de usuário: o aparelho é ativado por código gerado no painel. */
export default async function TotemPage() {
  const device = await deviceFromToken((await cookies()).get(TOTEM_COOKIE)?.value);
  return <Kiosk paired={Boolean(device)} unitName={device?.unit.name ?? null} />;
}
