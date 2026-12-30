import type { Member, Priority, Status } from './api';

export const STATUS: [Status, string][] = [
  ['a_fazer', 'A fazer'],
  ['fazendo', 'Fazendo'],
  ['feito', 'Feito'],
];
export const STATUS_LABEL = Object.fromEntries(STATUS) as Record<Status, string>;
export const PRIORITY_LABEL: Record<Priority, string> = { high: 'alta', medium: 'média', low: 'baixa' };
export const ROLE_LABEL = { dono: 'dono', membro: 'membro', leitor: 'leitor' } as const;

export function todayISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}
export function dueLabel(due: string | null, today = todayISO()) {
  if (!due) return null;
  const days = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  if (days === 0) return { text: 'hoje', tone: 'soon' };
  if (days === 1) return { text: 'amanhã', tone: 'soon' };
  if (days === -1) return { text: 'ontem', tone: 'late' };
  if (days < 0) return { text: `há ${-days} dias`, tone: 'late' };
  if (days < 7) return { text: `em ${days} dias`, tone: '' };
  return { text: `${due.slice(8)}/${due.slice(5, 7)}`, tone: '' };
}
export function ago(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
/** Cor fixa por pessoa (pelo id), para o avatar ser o mesmo em todas as telas. */
const AVATAR = ['#2f6fe4', '#d9622b', '#0f9b7a', '#b8860b', '#c2417e', '#2e8b3e', '#7a5bd6', '#c8463e'];
export const colorOf = (id: number) => AVATAR[(id - 1) % AVATAR.length];
export const memberName = (members: Member[], id: number | null) => members.find((m) => m.id === id)?.name ?? null;
