/**
 * Pauta para equipes: contas, equipes com papéis, convites, tarefas com versão por campo,
 * comentários com @menção, histórico de atividade e notificações.
 */
import { openDatabase, transaction } from './db.js';
import { HttpError } from './http.js';
import { checkPassword, normalizeEmail, validEmail } from './rules.js';
import { hashPassword, hashToken, newToken, verifyPassword } from './security.js';
import { isValidISODate } from './shared/dates.js';
import { parseQuickAdd } from './shared/parse.js';

const MIGRATIONS = [
  `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
   CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE members (team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('dono','membro','leitor')), joined_at INTEGER NOT NULL, PRIMARY KEY (team_id, user_id));
   CREATE TABLE invites (id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL, created_by INTEGER NOT NULL, expires_at INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0, max_uses INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE tasks (
     id INTEGER PRIMARY KEY,
     team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL CHECK (status IN ('a_fazer','fazendo','feito')),
     assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     due TEXT,
     priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high','medium','low')),
     tags TEXT NOT NULL DEFAULT '[]',
     position REAL NOT NULL,
     version INTEGER NOT NULL DEFAULT 1,
     created_by INTEGER NOT NULL REFERENCES users(id),
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     done_at INTEGER
   );
   CREATE INDEX tasks_team ON tasks (team_id, status, position);
   CREATE TABLE task_versions (task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, version INTEGER NOT NULL, fields TEXT NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (task_id, version));
   CREATE TABLE comments (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at INTEGER NOT NULL, edited_at INTEGER);
   CREATE TABLE activity (id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, task_id INTEGER, user_id INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', t INTEGER NOT NULL);
   CREATE INDEX activity_team ON activity (team_id, t);
   CREATE TABLE notifications (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, team_id INTEGER NOT NULL, task_id INTEGER, actor_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, t INTEGER NOT NULL);
   CREATE INDEX notifications_user ON notifications (user_id, read, t);`,
];

export const ROLES = ['dono', 'membro', 'leitor'];
export const STATUSES = ['a_fazer', 'fazendo', 'feito'];
export const STATUS_LABEL = { a_fazer: 'A fazer', fazendo: 'Fazendo', feito: 'Feito' };
const EDITABLE = ['title', 'notes', 'status', 'assignee_id', 'due', 'priority', 'tags'];
const FIELD_INPUT = { titulo: 'title', notas: 'notes', status: 'status', responsavel: 'assignee_id', prazo: 'due', prioridade: 'priority', etiquetas: 'tags' };
const FIELD_LABEL = { title: 'título', notes: 'notas', status: 'situação', assignee_id: 'responsável', due: 'prazo', priority: 'prioridade', tags: 'etiquetas' };
const SESSION_MS = 30 * 86_400_000;
const INVITE_MS = 7 * 86_400_000;

const invalid = (details, message = 'Confira os campos destacados.') => new HttpError(422, 'validation_failed', message, details);
const forbidden = (m) => new HttpError(403, 'forbidden', m);
const notFound = (w) => new HttpError(404, 'not_found', `${w} não encontrada.`);
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** "Ana Souza" → "ana"; usado nas @menções. */
export const handleOf = (name) => String(name).normalize('NFD').replace(/\p{M}/gu, '').split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');

export function createTeamStore(file, { now = () => Date.now(), timeZone = 'America/Sao_Paulo' } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const q = (sql) => db.prepare(sql);
  const listeners = new Set();
  const emit = (teamId, event) => {
    for (const fn of listeners) fn(teamId, event);
  };
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone }).format(now());

  // ------------------------------------------------------------------ contas e sessões
  const publicUser = (u) => (u ? { id: u.id, name: u.name, email: u.email, handle: handleOf(u.name) } : null);
  async function register(input) {
    const d = {};
    const name = text(input.nome, 60);
    const email = normalizeEmail(input.email);
    if (name.length < 2) d.nome = 'Como você quer ser chamado?';
    if (!validEmail(email)) d.email = 'E-mail inválido.';
    else if (q('SELECT 1 FROM users WHERE email = ?').get(email)) d.email = 'Já existe uma conta com esse e-mail. Entre com a sua senha.';
    const pw = checkPassword(input.senha, { email, name });
    if (pw) d.senha = pw;
    if (Object.keys(d).length) throw invalid(d);
    const id = q('INSERT INTO users (name, email, password, created_at) VALUES (?, ?, ?, ?)').run(name, email, await hashPassword(input.senha), now()).lastInsertRowid;
    return { user: publicUser(getUser(id)), session: openSession(id) };
  }
  // hash fixo para gastar o mesmo tempo quando o e-mail não existe
  let dummy;
  async function login(input) {
    const u = q('SELECT * FROM users WHERE email = ?').get(normalizeEmail(input.email));
    dummy ??= await hashPassword('senha-que-ninguem-usa-123');
    const ok = await verifyPassword(String(input.senha ?? ''), u?.password ?? dummy);
    if (!u || !ok) throw new HttpError(401, 'invalid_credentials', 'E-mail ou senha incorretos.');
    return { user: publicUser(u), session: openSession(u.id) };
  }
  function openSession(userId) {
    const { token } = newToken();
    q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(token), userId, now() + SESSION_MS);
    return { token, maxAge: SESSION_MS / 1000 };
  }
  const getUser = (id) => q('SELECT * FROM users WHERE id = ?').get(Number(id));
  function userForToken(token) {
    if (!token) return null;
    const s = q('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?').get(hashToken(token), now());
    return s ? publicUser(getUser(s.user_id)) : null;
  }
  const logout = (token) => token && q('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));

  // ------------------------------------------------------------------ equipes e papéis
  const roleOf = (teamId, userId) => q('SELECT role FROM members WHERE team_id = ? AND user_id = ?').get(Number(teamId), userId)?.role ?? null;
  /** Confere o papel mínimo: leitor < membro < dono. Quem não é da equipe recebe 404 (não revela que ela existe). */
  function need(teamId, user, min = 'leitor') {
    const role = roleOf(teamId, user.id);
    if (!role) throw notFound('Equipe');
    if (ROLES.indexOf(role) > ROLES.indexOf(min)) throw forbidden(min === 'dono' ? 'Só o dono da equipe pode fazer isso.' : 'Leitores só podem ver; peça a um dono para virar membro.');
    return role;
  }
  const listTeams = (user) => q('SELECT t.id, t.name, m.role, (SELECT COUNT(*) FROM members x WHERE x.team_id = t.id) AS members, (SELECT COUNT(*) FROM tasks k WHERE k.team_id = t.id AND k.status <> ?) AS open FROM teams t JOIN members m ON m.team_id = t.id AND m.user_id = ? ORDER BY t.name').all('feito', user.id);
  function createTeam(user, input) {
    const name = text(input.nome, 60);
    if (name.length < 2) throw invalid({ nome: 'Dê um nome à equipe.' });
    return transaction(db, () => {
      const id = Number(q('INSERT INTO teams (name, created_at) VALUES (?, ?)').run(name, now()).lastInsertRowid);
      q('INSERT INTO members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, user.id, 'dono', now());
      log(id, null, user.id, 'equipe_criada', { name });
      return team(id, user);
    });
  }
  function team(teamId, user) {
    const role = need(teamId, user);
    const t = q('SELECT * FROM teams WHERE id = ?').get(Number(teamId));
    const members = q('SELECT u.id, u.name, u.email, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.team_id = ? ORDER BY u.name').all(t.id).map((m) => ({ ...m, handle: handleOf(m.name) }));
    return { id: t.id, name: t.name, role, members };
  }
  function setRole(teamId, user, memberId, role) {
    need(teamId, user, 'dono');
    if (!ROLES.includes(role)) throw invalid({ papel: 'Papel inválido.' });
    const cur = roleOf(teamId, Number(memberId));
    if (!cur) throw notFound('Pessoa');
    if (cur === 'dono' && role !== 'dono' && q("SELECT COUNT(*) AS n FROM members WHERE team_id = ? AND role = 'dono'").get(Number(teamId)).n === 1) throw new HttpError(409, 'last_owner', 'A equipe precisa de pelo menos um dono.');
    q('UPDATE members SET role = ? WHERE team_id = ? AND user_id = ?').run(role, Number(teamId), Number(memberId));
    log(teamId, null, user.id, 'papel', { member: getUser(memberId).name, role });
    emit(Number(teamId), { tipo: 'equipe' });
    return team(teamId, user);
  }
  /** Remove alguém (dono) ou sair da equipe (a própria pessoa). As tarefas dela ficam sem responsável. */
  function removeMember(teamId, user, memberId) {
    const self = Number(memberId) === user.id;
    if (!self) need(teamId, user, 'dono');
    const cur = roleOf(teamId, Number(memberId));
    if (!cur) throw notFound('Pessoa');
    if (cur === 'dono' && q("SELECT COUNT(*) AS n FROM members WHERE team_id = ? AND role = 'dono'").get(Number(teamId)).n === 1) throw new HttpError(409, 'last_owner', 'A equipe precisa de pelo menos um dono. Passe o papel para outra pessoa antes.');
    transaction(db, () => {
      q('DELETE FROM members WHERE team_id = ? AND user_id = ?').run(Number(teamId), Number(memberId));
      q('UPDATE tasks SET assignee_id = NULL WHERE team_id = ? AND assignee_id = ?').run(Number(teamId), Number(memberId));
      log(teamId, null, user.id, self ? 'saiu' : 'removido', { member: getUser(memberId).name });
    });
    emit(Number(teamId), { tipo: 'equipe' });
    return { ok: true };
  }

  // ------------------------------------------------------------------ convites
  /** Link de convite: o token vai no link e só o hash fica no banco. Vale 7 dias e N usos. */
  function createInvite(teamId, user, input) {
    need(teamId, user, 'dono');
    const role = input.papel ?? 'membro';
    if (!ROLES.includes(role)) throw invalid({ papel: 'Papel inválido.' });
    const max = Number(input.usos ?? 1);
    if (!Number.isInteger(max) || max < 1 || max > 50) throw invalid({ usos: 'De 1 a 50 usos.' });
    const { token } = newToken();
    const id = q('INSERT INTO invites (team_id, token_hash, role, created_by, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?)').run(Number(teamId), hashToken(token), role, user.id, now() + INVITE_MS, max).lastInsertRowid;
    return { id: Number(id), token, role, expiresAt: now() + INVITE_MS, maxUses: max };
  }
  const listInvites = (teamId, user) => (need(teamId, user, 'dono'), q('SELECT id, role, expires_at AS expiresAt, uses, max_uses AS maxUses FROM invites WHERE team_id = ? AND revoked = 0 AND expires_at > ? AND uses < max_uses ORDER BY id DESC').all(Number(teamId), now()));
  const revokeInvite = (teamId, user, id) => (need(teamId, user, 'dono'), q('UPDATE invites SET revoked = 1 WHERE id = ? AND team_id = ?').run(Number(id), Number(teamId)), { ok: true });
  function inviteInfo(token) {
    const i = q('SELECT i.*, t.name FROM invites i JOIN teams t ON t.id = i.team_id WHERE token_hash = ?').get(hashToken(String(token ?? '')));
    if (!i || i.revoked || i.expires_at <= now() || i.uses >= i.max_uses) throw new HttpError(410, 'invite_invalid', 'Este convite expirou, já foi usado ou foi cancelado. Peça um novo.');
    return i;
  }
  function acceptInvite(token, user) {
    const i = inviteInfo(token);
    return transaction(db, () => {
      if (!roleOf(i.team_id, user.id)) {
        q('INSERT INTO members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(i.team_id, user.id, i.role, now());
        q('UPDATE invites SET uses = uses + 1 WHERE id = ?').run(i.id);
        log(i.team_id, null, user.id, 'entrou', { role: i.role });
        emit(i.team_id, { tipo: 'equipe' });
      }
      return team(i.team_id, user);
    });
  }

  // ------------------------------------------------------------------ tarefas
  function shapeTask(t) {
    return { id: t.id, teamId: t.team_id, title: t.title, notes: t.notes, status: t.status, assigneeId: t.assignee_id, due: t.due, priority: t.priority, tags: JSON.parse(t.tags), position: t.position, version: t.version, createdBy: t.created_by, createdAt: t.created_at, updatedAt: t.updated_at, doneAt: t.done_at, comments: q('SELECT COUNT(*) AS n FROM comments WHERE task_id = ?').get(t.id).n };
  }
  const rawTask = (teamId, id) => {
    const t = q('SELECT * FROM tasks WHERE id = ? AND team_id = ?').get(Number(id), Number(teamId));
    if (!t) throw notFound('Tarefa');
    return t;
  };
  function parseFields(teamId, input, { partial }) {
    const d = {};
    const out = {};
    if (!partial || input.titulo !== undefined) {
      out.title = text(input.titulo, 140);
      if (!out.title) d.titulo = 'Escreva o que precisa ser feito.';
    }
    if (input.notas !== undefined) out.notes = String(input.notas ?? '').slice(0, 4000);
    if (input.status !== undefined) {
      if (!STATUSES.includes(input.status)) d.status = 'Situação inválida.';
      else out.status = input.status;
    }
    if (input.responsavel !== undefined) {
      if (input.responsavel === null || input.responsavel === '') out.assignee_id = null;
      else if (!roleOf(teamId, Number(input.responsavel))) d.responsavel = 'Essa pessoa não está na equipe.';
      else out.assignee_id = Number(input.responsavel);
    }
    if (input.prazo !== undefined) {
      if (input.prazo === null || input.prazo === '') out.due = null;
      else if (!isValidISODate(input.prazo)) d.prazo = 'Data inválida.';
      else out.due = input.prazo;
    }
    if (input.prioridade !== undefined) {
      if (!['high', 'medium', 'low'].includes(input.prioridade)) d.prioridade = 'Prioridade inválida.';
      else out.priority = input.prioridade;
    }
    if (input.etiquetas !== undefined) {
      const tags = (Array.isArray(input.etiquetas) ? input.etiquetas : String(input.etiquetas).split(',')).map((x) => text(x, 30).toLowerCase().replace(/^#/, '')).filter(Boolean);
      out.tags = JSON.stringify([...new Set(tags)].slice(0, 8));
    }
    if (Object.keys(d).length) throw invalid(d);
    return out;
  }

  /** Cadastro rápido: "Revisar contrato sexta !alta #juridico @bruno". */
  function quickAdd(teamId, user, input) {
    need(teamId, user, 'membro');
    let raw = String(input.texto ?? '');
    let assignee;
    raw = raw.replace(/(^|\s)@([\p{L}\d]+)/u, (m, lead, h) => {
      const handle = handleOf(h);
      const found = team(teamId, user).members.find((x) => x.handle === handle);
      if (!found) throw invalid({ texto: `Ninguém na equipe com @${h}.` });
      assignee = found.id;
      return lead;
    });
    const p = parseQuickAdd(raw, today());
    if (!p.title) throw invalid({ texto: 'Faltou o que fazer: o texto só tinha data, prioridade, etiquetas ou @pessoa.' });
    return createTask(teamId, user, { titulo: p.title, prazo: p.due, prioridade: p.priority ?? 'medium', etiquetas: p.tags, responsavel: assignee ?? null, status: input.status ?? 'a_fazer' });
  }
  function createTask(teamId, user, input) {
    need(teamId, user, 'membro');
    const f = parseFields(teamId, input, { partial: false });
    const status = f.status ?? 'a_fazer';
    const pos = (q('SELECT MAX(position) AS p FROM tasks WHERE team_id = ? AND status = ?').get(Number(teamId), status).p ?? 0) + 1024;
    const task = transaction(db, () => {
      const id = q('INSERT INTO tasks (team_id, title, notes, status, assignee_id, due, priority, tags, position, created_by, created_at, updated_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(Number(teamId), f.title, f.notes ?? '', status, f.assignee_id ?? null, f.due ?? null, f.priority ?? 'medium', f.tags ?? '[]', pos, user.id, now(), now(), status === 'feito' ? now() : null).lastInsertRowid;
      q('INSERT INTO task_versions (task_id, version, fields, user_id) VALUES (?, 1, ?, ?)').run(id, JSON.stringify(EDITABLE), user.id);
      log(teamId, id, user.id, 'criou', { title: f.title });
      if (f.assignee_id && f.assignee_id !== user.id) notify(f.assignee_id, teamId, id, user, 'atribuida', `${user.name} atribuiu a você: “${f.title}”`);
      return shapeTask(rawTask(teamId, id));
    });
    emit(Number(teamId), { tipo: 'tarefa', tarefa: task, por: user.id });
    return task;
  }

  /**
   * Edição com mesclagem por campo. O cliente manda a versão em que se baseou (`base`). Se outra pessoa
   * mudou a tarefa depois, mas em campos diferentes, as duas edições valem. Se mexeu no mesmo campo,
   * responde 409 com os valores atuais e quem mudou, sem sobrescrever o trabalho de ninguém.
   */
  function updateTask(teamId, user, id, input) {
    need(teamId, user, 'membro');
    const cur = rawTask(teamId, id);
    const changes = parseFields(teamId, input, { partial: true });
    const base = Number(input.base);
    if (!Number.isInteger(base) || base < 1) throw invalid({ base: 'Informe a versão em que a edição se baseou.' });
    const mine = Object.keys(changes).filter((k) => String(changes[k]) !== String(cur[k] ?? (k === 'assignee_id' || k === 'due' ? null : '')));
    if (base < cur.version) {
      const theirs = q('SELECT fields, user_id FROM task_versions WHERE task_id = ? AND version > ?').all(cur.id, base);
      const touched = new Set(theirs.flatMap((v) => JSON.parse(v.fields)));
      const clash = mine.filter((k) => touched.has(k));
      if (clash.length) {
        const who = [...new Set(theirs.filter((v) => JSON.parse(v.fields).some((f) => clash.includes(f))).map((v) => getUser(v.user_id)?.name))].join(', ');
        throw new HttpError(409, 'edit_conflict', `${who} mudou ${clash.map((k) => FIELD_LABEL[k]).join(', ')} enquanto você editava.`, { campos: clash.map((k) => Object.keys(FIELD_INPUT).find((x) => FIELD_INPUT[x] === k)), atual: shapeTask(cur), por: who });
      }
    }
    if (!mine.length) return { task: shapeTask(cur), merged: base < cur.version };
    const task = transaction(db, () => {
      const sets = mine.map((k) => `${k} = ?`);
      const vals = mine.map((k) => changes[k]);
      if (mine.includes('status')) {
        sets.push('done_at = ?', 'position = ?');
        vals.push(changes.status === 'feito' ? now() : null, input.posicao ?? (q('SELECT MAX(position) AS p FROM tasks WHERE team_id = ? AND status = ?').get(Number(teamId), changes.status).p ?? 0) + 1024);
      }
      q(`UPDATE tasks SET ${sets.join(', ')}, version = version + 1, updated_at = ? WHERE id = ?`).run(...vals, now(), cur.id);
      q('INSERT INTO task_versions (task_id, version, fields, user_id) VALUES (?, ?, ?, ?)').run(cur.id, cur.version + 1, JSON.stringify(mine), user.id);
      const from = Object.fromEntries(mine.map((k) => [k, cur[k]]));
      const to = Object.fromEntries(mine.map((k) => [k, changes[k]]));
      log(teamId, cur.id, user.id, 'editou', { title: cur.title, from, to });
      if (mine.includes('assignee_id') && changes.assignee_id && changes.assignee_id !== user.id) notify(changes.assignee_id, teamId, cur.id, user, 'atribuida', `${user.name} atribuiu a você: “${changes.title ?? cur.title}”`);
      if (mine.includes('status') && changes.status === 'feito' && cur.created_by !== user.id) notify(cur.created_by, teamId, cur.id, user, 'concluida', `${user.name} concluiu “${cur.title}”`);
      return shapeTask(rawTask(teamId, cur.id));
    });
    emit(Number(teamId), { tipo: 'tarefa', tarefa: task, por: user.id });
    return { task, merged: base < cur.version };
  }

  /** Arrastar no quadro: muda a coluna e a posição entre duas vizinhas (sem reescrever a coluna toda). */
  function moveTask(teamId, user, id, input) {
    const cur = rawTask(teamId, id);
    const before = input.antes ? rawTask(teamId, input.antes).position : null;
    const after = input.depois ? rawTask(teamId, input.depois).position : null;
    let position;
    if (before !== null && after !== null) position = (before + after) / 2;
    else if (before !== null) position = before + 1024;
    else if (after !== null) position = after - 1024;
    else position = 1024;
    if (input.status && input.status !== cur.status) return updateTask(teamId, user, id, { status: input.status, base: input.base ?? cur.version, posicao: position });
    need(teamId, user, 'membro');
    q('UPDATE tasks SET position = ? WHERE id = ?').run(position, cur.id);
    const task = shapeTask(rawTask(teamId, cur.id));
    emit(Number(teamId), { tipo: 'tarefa', tarefa: task, por: user.id });
    return { task, merged: false };
  }

  function removeTask(teamId, user, id) {
    const role = need(teamId, user, 'membro');
    const t = rawTask(teamId, id);
    if (role !== 'dono' && t.created_by !== user.id) throw forbidden('Só quem criou a tarefa ou um dono pode excluí-la.');
    transaction(db, () => {
      q('DELETE FROM tasks WHERE id = ?').run(t.id);
      log(teamId, null, user.id, 'excluiu', { title: t.title });
    });
    emit(Number(teamId), { tipo: 'tarefa_excluida', id: t.id, por: user.id });
    return { ok: true };
  }

  /** Lista com filtros: minhas, de alguém, atrasadas, por etiqueta e busca. */
  function listTasks(teamId, user, f = {}) {
    need(teamId, user);
    const where = ['team_id = ?'];
    const args = [Number(teamId)];
    if (f.responsavel === 'eu') {
      where.push('assignee_id = ?');
      args.push(user.id);
    } else if (f.responsavel === 'ninguem') where.push('assignee_id IS NULL');
    else if (f.responsavel) {
      where.push('assignee_id = ?');
      args.push(Number(f.responsavel));
    }
    if (f.atrasadas) {
      where.push("due < ? AND status <> 'feito'");
      args.push(today());
    }
    if (f.etiqueta) {
      where.push('EXISTS (SELECT 1 FROM json_each(tasks.tags) WHERE value = ?)');
      args.push(String(f.etiqueta));
    }
    if (f.q) {
      where.push("(title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\')");
      const like = `%${String(f.q).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      args.push(like, like);
    }
    return q(`SELECT * FROM tasks WHERE ${where.join(' AND ')} ORDER BY status, position`).all(...args).map(shapeTask);
  }
  const getTask = (teamId, user, id) => (need(teamId, user), shapeTask(rawTask(teamId, id)));

  // ------------------------------------------------------------------ comentários e menções
  function comments(teamId, user, taskId) {
    need(teamId, user);
    rawTask(teamId, taskId);
    return q('SELECT c.*, u.name FROM comments c JOIN users u ON u.id = c.user_id WHERE task_id = ? ORDER BY c.id').all(Number(taskId)).map((c) => ({ id: c.id, userId: c.user_id, userName: c.name, body: c.body, createdAt: c.created_at, editedAt: c.edited_at }));
  }
  /** @menção de alguém da equipe vira notificação; menção a quem não é da equipe fica como texto. */
  function addComment(teamId, user, taskId, input) {
    need(teamId, user, 'membro');
    const t = rawTask(teamId, taskId);
    const body = String(input.texto ?? '').trim().slice(0, 4000);
    if (!body) throw invalid({ texto: 'Escreva o comentário.' });
    const members = team(teamId, user).members;
    const mentioned = [...new Set([...body.matchAll(/(?:^|\s)@([\p{L}\d]+)/gu)].map((m) => handleOf(m[1])))].map((h) => members.find((x) => x.handle === h)).filter(Boolean);
    const c = transaction(db, () => {
      const id = q('INSERT INTO comments (task_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(t.id, user.id, body, now()).lastInsertRowid;
      log(teamId, t.id, user.id, 'comentou', { title: t.title });
      const told = new Set([user.id]);
      for (const m of mentioned) {
        if (told.has(m.id)) continue;
        told.add(m.id);
        notify(m.id, teamId, t.id, user, 'mencao', `${user.name} mencionou você em “${t.title}”`);
      }
      // quem é responsável (ou criou) fica sabendo de comentário novo, sem notificação dupla
      for (const uid of [t.assignee_id, t.created_by]) if (uid && !told.has(uid)) (told.add(uid), notify(uid, teamId, t.id, user, 'comentario', `${user.name} comentou em “${t.title}”`));
      return { id: Number(id), userId: user.id, userName: user.name, body, createdAt: now(), editedAt: null, mentioned: mentioned.map((m) => m.id) };
    });
    emit(Number(teamId), { tipo: 'comentario', tarefaId: t.id, comentario: c, por: user.id });
    return c;
  }
  function removeComment(teamId, user, id) {
    const role = need(teamId, user, 'membro');
    const c = q('SELECT c.* FROM comments c JOIN tasks t ON t.id = c.task_id WHERE c.id = ? AND t.team_id = ?').get(Number(id), Number(teamId));
    if (!c) throw notFound('Comentário');
    if (c.user_id !== user.id && role !== 'dono') throw forbidden('Só quem escreveu ou um dono pode apagar o comentário.');
    q('DELETE FROM comments WHERE id = ?').run(c.id);
    emit(Number(teamId), { tipo: 'comentario_excluido', tarefaId: c.task_id, id: c.id, por: user.id });
    return { ok: true };
  }

  // ------------------------------------------------------------------ atividade e notificações
  function log(teamId, taskId, userId, kind, data) {
    q('INSERT INTO activity (team_id, task_id, user_id, kind, data, t) VALUES (?, ?, ?, ?, ?, ?)').run(Number(teamId), taskId ? Number(taskId) : null, userId, kind, JSON.stringify(data), now());
  }
  function activity(teamId, user, { taskId, limit = 50 } = {}) {
    need(teamId, user);
    const names = new Map(q('SELECT id, name FROM users').all().map((u) => [u.id, u.name]));
    return q(`SELECT * FROM activity WHERE team_id = ? ${taskId ? 'AND task_id = ?' : ''} ORDER BY id DESC LIMIT ?`).all(...[Number(teamId), ...(taskId ? [Number(taskId)] : []), Math.min(200, Number(limit) || 50)]).map((a) => {
      const d = JSON.parse(a.data);
      if (d.from) for (const k of ['assignee_id']) if (k in d.from) [d.from[k], d.to[k]] = [names.get(d.from[k]) ?? null, names.get(d.to[k]) ?? null];
      return { id: a.id, taskId: a.task_id, userName: names.get(a.user_id), kind: a.kind, data: d, t: a.t, fields: d.from ? Object.keys(d.from).map((k) => FIELD_LABEL[k]) : [] };
    });
  }
  function notify(userId, teamId, taskId, actor, kind, textMsg) {
    q('INSERT INTO notifications (user_id, team_id, task_id, actor_id, kind, text, t) VALUES (?, ?, ?, ?, ?, ?, ?)').run(userId, Number(teamId), taskId, actor.id, kind, textMsg, now());
    for (const fn of listeners) fn(null, { tipo: 'notificacao', para: userId });
  }
  const notifications = (user) => ({
    unread: q('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0').get(user.id).n,
    items: q('SELECT n.*, t.name AS team FROM notifications n JOIN teams t ON t.id = n.team_id WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 30').all(user.id).map((n) => ({ id: n.id, teamId: n.team_id, team: n.team, taskId: n.task_id, kind: n.kind, text: n.text, read: Boolean(n.read), t: n.t })),
  });
  const markRead = (user, ids) => {
    if (ids === 'todas') q('UPDATE notifications SET read = 1 WHERE user_id = ?').run(user.id);
    else for (const id of [].concat(ids ?? [])) q('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?').run(Number(id), user.id);
    return notifications(user);
  };

  return {
    db,
    today,
    register,
    login,
    logout,
    userForToken,
    openSession,
    listTeams,
    createTeam,
    team,
    need,
    setRole,
    removeMember,
    createInvite,
    listInvites,
    revokeInvite,
    inviteInfo: (token) => {
      const i = inviteInfo(token);
      return { team: i.name, role: i.role };
    },
    acceptInvite,
    quickAdd,
    createTask,
    updateTask,
    moveTask,
    removeTask,
    listTasks,
    getTask,
    comments,
    addComment,
    removeComment,
    activity,
    notifications,
    markRead,
    on: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  };
}
