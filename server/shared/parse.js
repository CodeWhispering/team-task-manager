// Copiado do projeto task-manager, sem alterações: o mesmo cadastro rápido agora roda no servidor.
// Cadastro rápido em linguagem natural:
//   "Pagar internet amanhã !alta #casa #contas"
//   → { title: 'Pagar internet', due: <amanhã>, priority: 'high', tags: ['casa', 'contas'] }
//
// Reconhece prazo (hoje, amanhã, depois de amanhã, dia da semana, "em 3 dias",
// "dia 15", 15/03, 15/03/2027), prioridade (!alta, !media, !baixa, !1, !2, !3) e #etiquetas.
// O que não for reconhecido continua no título, intacto.

import { addDays, diffDays, fromISODate, isValidISODate, pad, toISODate, weekday } from './dates.js';

export const PRIORITIES = ['high', 'medium', 'low'];
const PRIORITY_WORDS = { alta: 'high', '1': 'high', media: 'medium', média: 'medium', '2': 'medium', baixa: 'low', '3': 'low' };

// Sem abreviações ("ter", "sex", "qua"): elas aparecem demais em títulos comuns.
const WEEKDAY_WORDS = [
  ['domingo'],
  ['segunda', 'segunda-feira'],
  ['terça', 'terca', 'terça-feira', 'terca-feira'],
  ['quarta', 'quarta-feira'],
  ['quinta', 'quinta-feira'],
  ['sexta', 'sexta-feira'],
  ['sábado', 'sabado'],
];

function weekdayIndex(word) {
  return WEEKDAY_WORDS.findIndex((alts) => alts.includes(word.toLowerCase()));
}

const TAG_RE = /(^|\s)#([\p{L}\p{N}_-]{1,30})(?=\s|$)/gu;
const PRIORITY_RE = /(^|\s)!(alta|m[eé]dia|baixa|[123])(?=\s|$)/iu;

/** Remove um trecho do texto e junta os espaços. */
function cut(text, start, end) {
  return (text.slice(0, start) + ' ' + text.slice(end)).replace(/\s+/g, ' ').trim();
}

/** Próxima ocorrência do dia da semana (hoje não conta: "sexta" numa sexta = próxima). */
function nextWeekday(today, target) {
  const delta = (target - weekday(today) + 7) % 7 || 7;
  return addDays(today, delta);
}

/**
 * Data dia/mês sem ano: escolhe a ocorrência mais próxima de hoje.
 * Em dezembro, "10/01" é janeiro do ano que vem; "30/11" é o dia que acabou de passar (tarefa atrasada).
 */
function dayMonth(today, day, month, year) {
  const t = fromISODate(today);
  if (year !== undefined) {
    const iso = `${year < 100 ? 2000 + year : year}-${pad(month)}-${pad(day)}`;
    return isValidISODate(iso) ? iso : null;
  }
  // até 4 anos à frente para o 29/02 achar o próximo ano bissexto
  const candidates = [-1, 0, 1, 2, 3, 4]
    .map((offset) => t.getFullYear() + offset)
    .map((y) => `${y}-${pad(month)}-${pad(day)}`)
    .filter(isValidISODate);
  if (!candidates.length) return null;
  return candidates.reduce((best, iso) => (Math.abs(diffDays(today, iso)) < Math.abs(diffDays(today, best)) ? iso : best));
}

/** "dia 15": próximo dia 15 (este mês ou o seguinte). */
function nextDayOfMonth(today, day) {
  const t = fromISODate(today);
  for (let i = 0; i < 13; i++) {
    const date = new Date(t.getFullYear(), t.getMonth() + i, day, 12);
    if (date.getDate() !== day) continue; // ex.: dia 31 em mês curto
    const iso = toISODate(date);
    if (iso >= today) return iso;
  }
  return null;
}

/**
 * Regras de prazo, da mais específica para a mais genérica.
 * Cada uma devolve a data ISO ou null.
 */
function dateRules(today) {
  const weekdayAlternatives = WEEKDAY_WORDS.flat().sort((a, b) => b.length - a.length).join('|');
  return [
    { re: /(?:^|\s)(depois de amanh[ãa])(?=\s|$)/iu, date: () => addDays(today, 2) },
    { re: /(?:^|\s)(amanh[ãa])(?=\s|$)/iu, date: () => addDays(today, 1) },
    { re: /(?:^|\s)(hoje)(?=\s|$)/iu, date: () => today },
    { re: /(?:^|\s)(em (\d{1,3}) dias?)(?=\s|$)/iu, date: (m) => addDays(today, Number(m[2])) },
    { re: /(?:^|\s)((?:na |no |próxima |proxima |próximo |proximo )?(?:semana que vem))(?=\s|$)/iu, date: () => addDays(today, 7) },
    {
      re: /(?:^|\s)((\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?)(?=\s|$)/u,
      date: (m) => dayMonth(today, Number(m[2]), Number(m[3]), m[4] === undefined ? undefined : Number(m[4])),
    },
    { re: /(?:^|\s)(dia (\d{1,2}))(?=\s|$)/iu, date: (m) => (Number(m[2]) >= 1 && Number(m[2]) <= 31 ? nextDayOfMonth(today, Number(m[2])) : null) },
    // "na sexta", "próxima segunda", "quarta-feira": em qualquer posição
    {
      re: new RegExp(`(?:^|\\s)((?:na|no|nesta|neste|próxima|proxima|próximo|proximo) (${weekdayAlternatives})|(${WEEKDAY_WORDS.flat().filter((w) => w.endsWith('-feira')).join('|')}))(?=\\s|$)`, 'iu'),
      date: (m) => nextWeekday(today, weekdayIndex(m[2] ?? m[3])),
    },
    // dia da semana sozinho só no fim ("Entregar relatório sexta"); evita "segunda via do boleto"
    {
      re: new RegExp(`(?:^|\\s)((${weekdayAlternatives}))$`, 'iu'),
      date: (m) => nextWeekday(today, weekdayIndex(m[2])),
    },
  ];
}

/**
 * @param {string} input
 * @param {string} today 'AAAA-MM-DD'
 * @returns {{ title: string, due: string|null, priority: 'high'|'medium'|'low'|null, tags: string[] }}
 */
export function parseQuickAdd(input, today) {
  let text = String(input ?? '').replace(/\s+/g, ' ').trim();

  const tags = [];
  text = text.replace(TAG_RE, (_m, lead, tag) => {
    const t = tag.toLowerCase();
    if (!tags.includes(t)) tags.push(t);
    return lead;
  });
  text = text.replace(/\s+/g, ' ').trim();

  let priority = null;
  const p = PRIORITY_RE.exec(text);
  if (p) {
    priority = PRIORITY_WORDS[p[2].toLowerCase()];
    text = cut(text, p.index, p.index + p[0].length);
  }

  let due = null;
  for (const rule of dateRules(today)) {
    const m = rule.re.exec(text);
    if (!m) continue;
    const date = rule.date(m);
    if (!date) continue;
    due = date;
    const start = m.index + m[0].indexOf(m[1]);
    text = cut(text, start, start + m[1].length);
    // conectores que sobram no fim: "Ligar para o banco até" → "Ligar para o banco"
    text = text.replace(/\s+(até|ate|para|pra|em|no|na|de)$/iu, '').trim();
    break;
  }

  return { title: text, due, priority, tags };
}
