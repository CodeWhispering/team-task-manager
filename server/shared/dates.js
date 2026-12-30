// Copiado do projeto task-manager, sem alterações.
// Datas como texto 'AAAA-MM-DD' no fuso do usuário. Prazo de tarefa é um dia,
// não um instante: guardar só a data evita o clássico "venceu ontem" por causa do fuso.

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function pad(n) {
  return String(n).padStart(2, '0');
}

/** Date local → 'AAAA-MM-DD' */
export function toISODate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 'AAAA-MM-DD' → Date local ao meio-dia (seguro contra horário de verão), ou null. */
export function fromISODate(text) {
  const m = ISO_RE.exec(String(text ?? ''));
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return toISODate(date) === text ? date : null;
}

export function isValidISODate(text) {
  return fromISODate(text) !== null;
}

export function addDays(iso, days) {
  const date = fromISODate(iso);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

/** Diferença em dias (b - a). */
export function diffDays(a, b) {
  return Math.round((fromISODate(b) - fromISODate(a)) / 86400000);
}

/** 0 = domingo … 6 = sábado */
export function weekday(iso) {
  return fromISODate(iso).getDay();
}

const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/**
 * Prazo em linguagem de gente: "hoje", "amanhã", "ontem", "sexta-feira", "12 de mar".
 * @returns {{ text: string, tone: 'overdue' | 'today' | 'soon' | 'later' }}
 */
export function describeDue(due, today) {
  const d = diffDays(today, due);
  if (d < 0) return { text: d === -1 ? 'ontem' : `há ${-d} dias`, tone: 'overdue' };
  if (d === 0) return { text: 'hoje', tone: 'today' };
  if (d === 1) return { text: 'amanhã', tone: 'soon' };
  if (d < 7) return { text: WEEKDAYS[weekday(due)], tone: 'soon' };
  const date = fromISODate(due);
  const sameYear = date.getFullYear() === fromISODate(today).getFullYear();
  return { text: `${date.getDate()} de ${MONTHS[date.getMonth()]}${sameYear ? '' : ` de ${date.getFullYear()}`}`, tone: 'later' };
}
