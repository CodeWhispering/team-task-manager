/* eslint-disable @typescript-eslint/no-explicit-any */
export class ApiError extends Error {
  status: number;
  details: any;
  constructor(status: number, message: string, details: any) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** Sessão no cookie HttpOnly; X-Requested-With protege contra requisições de outros sites (CSRF). */
export async function api<T>(path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor.', null);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? `Erro ${res.status}`, data?.error?.details ?? null);
  return data as T;
}

export type User = { id: number; name: string; email: string; handle: string };
export type Role = 'dono' | 'membro' | 'leitor';
export type Member = { id: number; name: string; email: string; role: Role; handle: string };
export type Team = { id: number; name: string; role: Role; members: Member[] };
export type TeamSummary = { id: number; name: string; role: Role; members: number; open: number };
export type Status = 'a_fazer' | 'fazendo' | 'feito';
export type Priority = 'high' | 'medium' | 'low';
export type Task = { id: number; teamId: number; title: string; notes: string; status: Status; assigneeId: number | null; due: string | null; priority: Priority; tags: string[]; position: number; version: number; createdBy: number; createdAt: number; updatedAt: number; doneAt: number | null; comments: number };
export type Comment = { id: number; userId: number; userName: string; body: string; createdAt: number; editedAt: number | null };
export type Activity = { id: number; taskId: number | null; userName: string; kind: string; data: Record<string, any>; t: number; fields: string[] };
export type Notice = { id: number; teamId: number; team: string; taskId: number | null; kind: string; text: string; read: boolean; t: number };
export type Config = { demo: boolean; demoUsers: User[] };
export type Invite = { id: number; token?: string; role: Role; expiresAt: number; uses?: number; maxUses: number };
