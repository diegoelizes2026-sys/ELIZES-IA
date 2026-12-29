import { cookies } from "next/headers";
import type { Metadata, Viewport } from "next";
import { TOTEM_COOKIE, deviceFromToken } from "@/lib/totem";
import { Kiosk } from "./kiosk";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Autoatendimento · Seu Elizes", robots: { index: false, follow: false },
  manifest: "/totem.webmanifest",
  icons: { icon: "/totem/icon-192.png", apple: "/totem/icon-192.png" },
  appleWebApp: { capable: true, title: "Seu Elizes", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, userScalable: false, themeColor: "#0b0b0d", viewportFit: "cover" };

/** Tablet de autoatendimento. Sem login de usuário: o aparelho é ativado por código gerado no painel. */
export default async function TotemPage() {
  const device = await deviceFromToken((await cookies()).get(TOTEM_COOKIE)?.value);
  return <Kiosk paired={Boolean(device)} unitName={device?.unit.name ?? null} hours={device ? todayHours(device.unit.openingHours, device.unit.timezone) : null} />;
}

/** Horário de hoje a partir do cadastro da unidade ({ "1": ["09:00","19:00"], ... }). Sem cadastro, não mostra. */
function todayHours(opening: unknown, tz: string) {
  const dow = new Date(new Date().toLocaleString("en-US", { timeZone: tz })).getDay();
  const map = (opening ?? {}) as Record<string, unknown>;
  const h = map[String(dow)] ?? (dow === 0 ? map["7"] : undefined);
  return Array.isArray(h) && h.length === 2 && h.every((x) => typeof x === "string" && /^\d{2}:\d{2}$/.test(x)) ? `${h[0]} às ${h[1]}` : null;
}
