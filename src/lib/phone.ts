/** Normaliza telefone brasileiro para formato E.164 sem "+" (ex.: 5585999998888). */
export function normalizePhone(raw: string): string | null {
  let d = (raw || "").replace(/\D/g, "");
  if (!d) return null;
  d = d.replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = "55" + d; // DDD + número
  if (!d.startsWith("55") && d.length >= 12) return d; // internacional
  if (d.length < 12 || d.length > 13) return null;
  return d;
}

export function formatPhone(e164: string) {
  const d = e164.replace(/\D/g, "");
  if (d.startsWith("55") && (d.length === 13 || d.length === 12)) {
    const ddd = d.slice(2, 4);
    const rest = d.slice(4);
    return rest.length === 9
      ? `(${ddd}) ${rest.slice(0, 5)}-${rest.slice(5)}`
      : `(${ddd}) ${rest.slice(0, 4)}-${rest.slice(4)}`;
  }
  return "+" + d;
}

/** Variações do mesmo número (com/sem 9º dígito), usadas para identificar o cliente. */
export function phoneVariants(e164: string): string[] {
  const d = e164.replace(/\D/g, "");
  const out = new Set([d]);
  if (d.startsWith("55") && d.length === 13 && d[4] === "9") out.add(d.slice(0, 4) + d.slice(5));
  if (d.startsWith("55") && d.length === 12) out.add(d.slice(0, 4) + "9" + d.slice(4));
  return [...out];
}
