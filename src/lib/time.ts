// Utilidades de fuso horário sem dependências externas (Intl).
// Datas no banco: UTC. Agenda: minutos desde 00:00 no fuso da unidade.

export const DEFAULT_TZ = "America/Fortaleza";

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zonedParts(date: Date, tz: string = DEFAULT_TZ) {
  const p = Object.fromEntries(fmt(tz).formatToParts(date).map((x) => [x.type, x.value]));
  const year = Number(p.year), month = Number(p.month), day = Number(p.day);
  const hour = Number(p.hour), minute = Number(p.minute), second = Number(p.second);
  return {
    year, month, day, hour, minute, second,
    weekday: WEEKDAYS[p.weekday as string],
    dateStr: `${p.year}-${p.month}-${p.day}`,
    minutes: hour * 60 + minute,
  };
}

export function tzOffsetMinutes(date: Date, tz: string = DEFAULT_TZ) {
  const z = zonedParts(date, tz);
  const asUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** "2026-12-15" + 540 min (09:00) no fuso => instante UTC */
export function zonedToUtc(dateStr: string, minutes: number, tz: string = DEFAULT_TZ): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  let off = tzOffsetMinutes(new Date(guess), tz);
  let result = guess - off * 60000;
  const off2 = tzOffsetMinutes(new Date(result), tz);
  if (off2 !== off) { off = off2; result = guess - off * 60000; }
  return new Date(result);
}

export function weekdayOf(dateStr: string) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDaysStr(dateStr: string, days: number) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function todayStr(tz: string = DEFAULT_TZ, now = new Date()) {
  return zonedParts(now, tz).dateStr;
}

export function minToHHMM(min: number) {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

export function hhmmToMin(s: string) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) throw new Error(`Horário inválido: ${s}`);
  const v = Number(m[1]) * 60 + Number(m[2]);
  if (v < 0 || v > 1440) throw new Error(`Horário inválido: ${s}`);
  return v;
}

export function isValidDateStr(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const WEEKDAY_PT = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
export function weekdayNamePt(dateStr: string) { return WEEKDAY_PT[weekdayOf(dateStr)]; }

export function formatDateBR(date: Date, tz: string = DEFAULT_TZ) {
  const z = zonedParts(date, tz);
  return `${String(z.day).padStart(2, "0")}/${String(z.month).padStart(2, "0")}/${z.year}`;
}
export function formatTimeBR(date: Date, tz: string = DEFAULT_TZ) {
  return minToHHMM(zonedParts(date, tz).minutes);
}
export function formatDateTimeBR(date: Date, tz: string = DEFAULT_TZ) {
  return `${formatDateBR(date, tz)} ${formatTimeBR(date, tz)}`;
}

export function daysBetween(a: Date, b: Date) {
  return Math.floor((b.getTime() - a.getTime()) / 86400000);
}
