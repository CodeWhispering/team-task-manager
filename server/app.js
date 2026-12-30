/**
 * API da Pauta para equipes. Sessão em cookie HttpOnly + SameSite=Lax; quem muda algo precisa do
 * cabeçalho X-Requested-With e da origem do próprio app. As mudanças chegam aos outros por
 * Server-Sent Events (/api/equipes/:id/eventos), junto com quem está vendo o quadro agora.
 */
import { HttpError, createHttpServer, createRouter, readJson, sendJson } from './http.js';
import { parseCookies } from './security.js';

export const COOKIE = 'pauta_sid';

export function createTeamServer({ store, secureCookie = false, trustProxy = false, staticDir = null, demo = null, allowedOrigins = [], allowLocalOrigins = false, rateLimit = { limit: 600, windowMs: 60_000 }, heartbeatMs = 25_000 }) {
  const origins = new Set(allowedOrigins);
  const cookie = (value, maxAge) => [`${COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`, ...(secureCookie ? ['Secure'] : [])].join('; ');
  const route = (handler, { auth = true } = {}) => async ({ req, res, params, query }) => {
    if (req.method !== 'GET') {
      if (req.headers['x-requested-with'] !== 'fetch') throw new HttpError(403, 'csrf', 'Requisição recusada: falta o cabeçalho X-Requested-With.');
      const origin = req.headers.origin;
      const local = allowLocalOrigins && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin ?? '');
      if (origin && !local && !origins.has(origin) && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) throw new HttpError(403, 'csrf', 'Origem não permitida.');
    }
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const user = store.userForToken(token);
    if (auth && !user) throw new HttpError(401, 'unauthenticated', 'Entre na sua conta para continuar.');
    const hasBody = ['POST', 'PATCH', 'PUT'].includes(req.method) && (req.headers['content-type'] || Number(req.headers['content-length']) > 0);
    const body = hasBody ? await readJson(req) : {};
    const out = await handler({ body, params, query, user, token, req, res });
    if (out === undefined) return undefined; // resposta já enviada (eventos)
    if (out?.cookie !== undefined) {
      res.extraHeaders['Set-Cookie'] = out.cookie;
      delete out.cookie;
    }
    return sendJson(res, out?.status ?? 200, out?.status === 204 ? undefined : (out?.body ?? out));
  };
  const loggedIn = (r, status = 200) => ({ status, body: { user: r.user }, cookie: cookie(r.session.token, r.session.maxAge) });

  // ------------------------------------------------------------------ eventos ao vivo
  const streams = new Map(); // teamId -> Set({ res, user })
  const send = (res, event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
  const presence = (teamId) => {
    const seen = new Map();
    for (const c of streams.get(teamId) ?? []) seen.set(c.user.id, c.user.name);
    return [...seen].map(([id, name]) => ({ id, name }));
  };
  const broadcastPresence = (teamId) => {
    const p = presence(teamId);
    for (const c of streams.get(teamId) ?? []) send(c.res, { tipo: 'presenca', pessoas: p });
  };
  store.on((teamId, event) => {
    if (event.tipo === 'notificacao') {
      for (const set of streams.values()) for (const c of set) if (c.user.id === event.para) send(c.res, { tipo: 'notificacao' });
      return;
    }
    for (const c of streams.get(teamId) ?? []) send(c.res, event);
  });
  function openStream({ params, user, req, res }) {
    const teamId = Number(params.id);
    store.need(teamId, user);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...res.extraHeaders });
    res.write('retry: 3000\n\n');
    const conn = { res, user };
    if (!streams.has(teamId)) streams.set(teamId, new Set());
    streams.get(teamId).add(conn);
    broadcastPresence(teamId);
    const beat = setInterval(() => res.write(': ping\n\n'), heartbeatMs);
    req.on('close', () => {
      clearInterval(beat);
      streams.get(teamId)?.delete(conn);
      broadcastPresence(teamId);
    });
    return undefined;
  }

  const router = createRouter()
    .get('/api/config', route(() => ({ demo: Boolean(demo), demoUsers: demo?.users ?? [] }), { auth: false }))
    .get('/api/eu', route(({ user }) => ({ user })))
    .post('/api/conta', route(async ({ body }) => loggedIn(await store.register(body), 201), { auth: false }))
    .post('/api/sessao', route(async ({ body }) => loggedIn(await store.login(body)), { auth: false }))
    .delete(
      '/api/sessao',
      route(({ token }) => {
        store.logout(token);
        return { status: 204, cookie: cookie('', 0) };
      }, { auth: false }),
    )
    .get('/api/equipes', route(({ user }) => store.listTeams(user)))
    .post('/api/equipes', route(({ user, body }) => ({ status: 201, body: store.createTeam(user, body) })))
    .get('/api/equipes/:id', route(({ user, params }) => store.team(params.id, user)))
    .patch('/api/equipes/:id/membros/:membro', route(({ user, params, body }) => store.setRole(params.id, user, params.membro, body.papel)))
    .delete('/api/equipes/:id/membros/:membro', route(({ user, params }) => store.removeMember(params.id, user, params.membro)))
    .get('/api/equipes/:id/convites', route(({ user, params }) => store.listInvites(params.id, user)))
    .post('/api/equipes/:id/convites', route(({ user, params, body }) => ({ status: 201, body: store.createInvite(params.id, user, body) })))
    .delete('/api/equipes/:id/convites/:convite', route(({ user, params }) => store.revokeInvite(params.id, user, params.convite)))
    .get('/api/convites/:token', route(({ params }) => store.inviteInfo(params.token), { auth: false }))
    .post('/api/convites/:token/aceitar', route(({ user, params }) => store.acceptInvite(params.token, user)))
    .get('/api/equipes/:id/tarefas', route(({ user, params, query }) => store.listTasks(params.id, user, { responsavel: query.get('responsavel') || undefined, atrasadas: query.get('atrasadas') === '1', etiqueta: query.get('etiqueta') || undefined, q: query.get('q') || undefined })))
    .post('/api/equipes/:id/tarefas', route(({ user, params, body }) => ({ status: 201, body: body.texto !== undefined ? store.quickAdd(params.id, user, body) : store.createTask(params.id, user, body) })))
    .get('/api/equipes/:id/tarefas/:tarefa', route(({ user, params }) => store.getTask(params.id, user, params.tarefa)))
    .patch('/api/equipes/:id/tarefas/:tarefa', route(({ user, params, body }) => store.updateTask(params.id, user, params.tarefa, body)))
    .post('/api/equipes/:id/tarefas/:tarefa/mover', route(({ user, params, body }) => store.moveTask(params.id, user, params.tarefa, body)))
    .delete('/api/equipes/:id/tarefas/:tarefa', route(({ user, params }) => store.removeTask(params.id, user, params.tarefa)))
    .get('/api/equipes/:id/tarefas/:tarefa/comentarios', route(({ user, params }) => store.comments(params.id, user, params.tarefa)))
    .post('/api/equipes/:id/tarefas/:tarefa/comentarios', route(({ user, params, body }) => ({ status: 201, body: store.addComment(params.id, user, params.tarefa, body) })))
    .delete('/api/equipes/:id/comentarios/:comentario', route(({ user, params }) => store.removeComment(params.id, user, params.comentario)))
    .get('/api/equipes/:id/atividade', route(({ user, params, query }) => store.activity(params.id, user, { taskId: query.get('tarefa') || undefined })))
    .get('/api/equipes/:id/eventos', route(openStream))
    .get('/api/notificacoes', route(({ user }) => store.notifications(user)))
    .post('/api/notificacoes/lidas', route(({ user, body }) => store.markRead(user, body.ids)));

  // só na demonstração: entrar como uma das pessoas inventadas, sem senha
  if (demo) router.post('/api/demo/entrar', route(({ body }) => loggedIn({ user: demo.users.find((u) => u.id === Number(body.usuario)), session: demo.session(Number(body.usuario)) }), { auth: false }));

  return createHttpServer({ router, staticDir, rateLimit, trustProxy });
}
