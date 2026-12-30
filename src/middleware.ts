import { NextResponse, type NextRequest } from "next/server";

// Barreira inicial: sem cookie de sessão → login. A validação real da sessão é feita no servidor (lib/auth).
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const publicPages = ["/login", "/privacidade", "/termos", "/exclusao-de-dados"];
  const normalizedPath = pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next") || ["/favicon.ico", "/logo.png", "/icon.png"].includes(pathname) || /^\/totem\/[a-z0-9-]+\.(webp|png|mp4)$/.test(pathname) || ["/totem.webmanifest", "/totem-sw.js"].includes(pathname) || publicPages.includes(normalizedPath)) {
    return NextResponse.next();
  }
  // Totem de autoatendimento: sem login; o próprio tablet se autentica pelo cookie do aparelho.
  if (normalizedPath === "/totem") {
    const r = NextResponse.next();
    r.headers.set("X-Frame-Options", "DENY");
    r.headers.set("X-Content-Type-Options", "nosniff");
    r.headers.set("Referrer-Policy", "no-referrer");
    return r;
  }
  if (!req.cookies.get("se_session")) return NextResponse.redirect(new URL("/login", req.url));
  const res = NextResponse.next();
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "same-origin");
  return res;
}
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
