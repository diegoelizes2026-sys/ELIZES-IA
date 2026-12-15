"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Atualiza a página periodicamente (conversas em tempo quase real), pausando quando a aba está oculta. */
export function AutoRefresh({ ms = 5000 }: { ms?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, ms);
    return () => clearInterval(t);
  }, [router, ms]);
  return null;
}
