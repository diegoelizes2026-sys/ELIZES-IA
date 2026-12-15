// Motor de disponibilidade — funções puras (testáveis sem banco).
// Regras: jornada do dia, intervalo/almoço, folgas/bloqueios, agendamentos existentes,
// duração do serviço e horário mínimo (não oferece horários passados).

export type DaySchedule = {
  startMin: number;
  endMin: number;
  breakStartMin?: number | null;
  breakEndMin?: number | null;
};

export type Interval = { start: Date; end: Date };

export type SlotQuery = {
  dateStr: string; // YYYY-MM-DD no fuso da unidade
  schedule: DaySchedule | null; // null = não trabalha neste dia da semana
  durationMin: number;
  stepMin: number;
  busy: Interval[]; // agendamentos ativos + folgas/bloqueios
  toUtc: (dateStr: string, minutes: number) => Date;
  notBefore?: Date; // ex.: agora + antecedência mínima
};

export function overlaps(a: Interval, b: Interval) {
  return a.start < b.end && b.start < a.end;
}

/** Retorna os horários de início (UTC) em que o serviço cabe inteiro. */
export function computeSlots(q: SlotQuery): Date[] {
  const { schedule } = q;
  if (!schedule || q.durationMin <= 0 || q.stepMin <= 0) return [];
  const blocks: Interval[] = [...q.busy];
  if (schedule.breakStartMin != null && schedule.breakEndMin != null) {
    blocks.push({
      start: q.toUtc(q.dateStr, schedule.breakStartMin),
      end: q.toUtc(q.dateStr, schedule.breakEndMin),
    });
  }
  const out: Date[] = [];
  for (let m = schedule.startMin; m + q.durationMin <= schedule.endMin; m += q.stepMin) {
    const start = q.toUtc(q.dateStr, m);
    const end = new Date(start.getTime() + q.durationMin * 60000);
    if (q.notBefore && start < q.notBefore) continue;
    if (blocks.some((b) => overlaps({ start, end }, b))) continue;
    out.push(start);
  }
  return out;
}

export type ValidationResult = { ok: true } | { ok: false; reason: string };

/** Valida um horário específico (usado ao gravar, além da restrição do banco). */
export function validateSlot(params: {
  dateStr: string;
  startMin: number;
  durationMin: number;
  schedule: DaySchedule | null;
  busy: Interval[];
  toUtc: (dateStr: string, minutes: number) => Date;
  now: Date;
}): ValidationResult {
  const { schedule } = params;
  if (!schedule) return { ok: false, reason: "O profissional não trabalha neste dia (folga semanal)." };
  const endMin = params.startMin + params.durationMin;
  if (params.startMin < schedule.startMin || endMin > schedule.endMin) {
    return { ok: false, reason: "Fora do horário de trabalho do profissional." };
  }
  if (
    schedule.breakStartMin != null && schedule.breakEndMin != null &&
    params.startMin < schedule.breakEndMin && schedule.breakStartMin < endMin
  ) {
    return { ok: false, reason: "Conflita com o horário de almoço/intervalo do profissional." };
  }
  const start = params.toUtc(params.dateStr, params.startMin);
  const end = new Date(start.getTime() + params.durationMin * 60000);
  if (start < params.now) return { ok: false, reason: "Horário já passou." };
  if (params.busy.some((b) => overlaps({ start, end }, b))) {
    return { ok: false, reason: "Horário ocupado (agendamento existente, folga ou bloqueio)." };
  }
  return { ok: true };
}
