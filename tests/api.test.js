import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTeamServer } from '../server/app.js';
import { createTeamStore } from '../server/team.js';

process.emitWarning = () => {};
let server, base;
const pw = 'uma frase longa de senha';
/** Cliente com cookie próprio (cada pessoa é um navegador). */
function client() {
  let cookie = '';
  const call = async (path, { method = 'GET', body, csrf = true, origin } = {}) => {
    const r = await fetch(base + '/api' + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(csrf ? { 'X-Requested-With': 'fetch' } : {}), ...(origin ? { Origin: origin } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: r.status, headers: r.headers, data: r.status === 204 ? null : await r.json().catch(() => null) };
  };
  /** Abre o fluxo de eventos e junta as mensagens. */
  const events = async (path) => {
    const ctrl = new AbortController();
    const r = await fetch(base + '/api' + path, { headers: { Cookie: cookie }, signal: ctrl.signal });
    const got = [];
    const reader = r.body.getReader();
    (async () => {
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += new TextDecoder().decode(value);
          const parts = buf.split('\n\n');
          buf = parts.pop();
          for (const p of parts) if (p.startsWith('data: ')) got.push(JSON.parse(p.slice(6)));
        }
      } catch {
        /* fechado */
      }
    })();
    return { got, close: () => ctrl.abort(), status: r.status };
  };
  return { call, events };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  server = createTeamServer({ store: createTeamStore(':memory:'), heartbeatMs: 60_000 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => {
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

describe('API', () => {
  const ana = client();
  const bruno = client();
  let teamId;
  it('cookie HttpOnly; sem X-Requested-With ou com origem de fora é recusado', async () => {
    expect((await ana.call('/conta', { method: 'POST', body: { nome: 'Ana', email: 'ana@exemplo.com', senha: pw }, csrf: false })).status).toBe(403);
    const r = await ana.call('/conta', { method: 'POST', body: { nome: 'Ana', email: 'ana@exemplo.com', senha: pw } });
    expect(r.status).toBe(201);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/);
    expect((await ana.call('/equipes', { method: 'POST', body: { nome: 'X' }, origin: 'https://site-estranho.example' })).status).toBe(403);
    expect((await bruno.call('/eu')).status).toBe(401);
    teamId = (await ana.call('/equipes', { method: 'POST', body: { nome: 'Loja' } })).data.id;
  });

  it('convite pelo link e eventos ao vivo com presença', async () => {
    await bruno.call('/conta', { method: 'POST', body: { nome: 'Bruno', email: 'bruno@exemplo.com', senha: pw } });
    const inv = (await ana.call(`/equipes/${teamId}/convites`, { method: 'POST', body: { papel: 'membro' } })).data;
    expect((await bruno.call(`/convites/${inv.token}`)).data).toEqual({ team: 'Loja', role: 'membro' });
    expect((await bruno.call(`/convites/${inv.token}/aceitar`, { method: 'POST' })).data.members).toHaveLength(2);
    const sa = await ana.events(`/equipes/${teamId}/eventos`);
    const sb = await bruno.events(`/equipes/${teamId}/eventos`);
    await wait(150);
    const t = (await bruno.call(`/equipes/${teamId}/tarefas`, { method: 'POST', body: { texto: 'Logo nova amanhã @ana' } })).data;
    await wait(150);
    expect(sa.got.find((e) => e.tipo === 'presenca' && e.pessoas.length === 2)).toBeTruthy();
    expect(sa.got.find((e) => e.tipo === 'tarefa')).toMatchObject({ tarefa: { id: t.id, assigneeId: 1 }, por: 2 });
    expect(sa.got.find((e) => e.tipo === 'notificacao')).toBeTruthy(); // atribuída à Ana
    sb.close();
    await wait(150);
    expect(sa.got.filter((e) => e.tipo === 'presenca').at(-1).pessoas.map((p) => p.name)).toEqual(['Ana']);
    sa.close();
    const n = (await ana.call('/notificacoes')).data;
    expect(n.unread).toBe(1);
  });

  it('409 de edição traz os campos e o estado atual', async () => {
    const t = (await ana.call(`/equipes/${teamId}/tarefas`)).data[0];
    await bruno.call(`/equipes/${teamId}/tarefas/${t.id}`, { method: 'PATCH', body: { titulo: 'Logo nova (v2)', base: t.version } });
    const r = await ana.call(`/equipes/${teamId}/tarefas/${t.id}`, { method: 'PATCH', body: { titulo: 'Logo', base: t.version } });
    expect(r.status).toBe(409);
    expect(r.data.error.details).toMatchObject({ campos: ['titulo'], atual: { title: 'Logo nova (v2)' }, por: 'Bruno' });
  });

  it('sair encerra a sessão', async () => {
    expect((await ana.call('/sessao', { method: 'DELETE' })).status).toBe(204);
    expect((await ana.call('/eu')).status).toBe(401);
  });
});
