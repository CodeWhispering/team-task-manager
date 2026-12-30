import { beforeEach, describe, expect, it } from 'vitest';
import { createTeamStore, handleOf } from '../server/team.js';

process.emitWarning = () => {};
let clock;
let s;
let ana, bruno, carla, team;
const fail = async (fn) => {
  try {
    await fn();
  } catch (e) {
    return { status: e.status, details: e.details ?? {}, message: e.message };
  }
  throw new Error('deveria ter falhado');
};
const pw = 'uma frase longa de senha';

beforeEach(async () => {
  clock = Date.parse('2026-12-17T15:00:00Z'); // quinta-feira, meio-dia em São Paulo
  s = createTeamStore(':memory:', { now: () => clock });
  ana = (await s.register({ nome: 'Ana Ribeiro', email: 'ana@exemplo.com', senha: pw })).user;
  bruno = (await s.register({ nome: 'Bruno Lima', email: 'bruno@exemplo.com', senha: pw })).user;
  carla = (await s.register({ nome: 'Carla Souza', email: 'carla@exemplo.com', senha: pw })).user;
  team = s.createTeam(ana, { nome: 'Loja' });
  s.acceptInvite(s.createInvite(team.id, ana, { papel: 'membro' }).token, bruno);
  s.acceptInvite(s.createInvite(team.id, ana, { papel: 'leitor' }).token, carla);
});

describe('contas', () => {
  it('cadastro valida, e-mail único sem diferença de maiúsculas; login com mensagem única', async () => {
    expect((await fail(() => s.register({ nome: 'A', email: 'x', senha: '123' }))).details).toMatchObject({ nome: expect.any(String), email: expect.any(String), senha: expect.any(String) });
    expect((await fail(() => s.register({ nome: 'Outra Ana', email: 'ANA@exemplo.com', senha: pw }))).details.email).toMatch(/Já existe/);
    expect((await s.login({ email: 'Ana@Exemplo.com', senha: pw })).user.id).toBe(ana.id);
    const a = await fail(() => s.login({ email: 'ana@exemplo.com', senha: 'errada demais' }));
    const b = await fail(() => s.login({ email: 'ninguem@exemplo.com', senha: 'errada demais' }));
    expect([a.status, a.message]).toEqual([b.status, b.message]);
    expect(handleOf('Ágatha Christie')).toBe('agatha');
  });
});

describe('equipes, papéis e convites', () => {
  it('papéis: leitor só vê, membro edita, dono gerencia; quem não é da equipe recebe 404', async () => {
    const outsider = (await s.register({ nome: 'Davi', email: 'davi@exemplo.com', senha: pw })).user;
    expect((await fail(() => s.listTasks(team.id, outsider))).status).toBe(404);
    expect((await fail(() => s.createTask(team.id, carla, { titulo: 'x' }))).message).toMatch(/Leitores só podem ver/);
    expect(s.createTask(team.id, bruno, { titulo: 'ok' }).title).toBe('ok');
    expect((await fail(() => s.createInvite(team.id, bruno, {}))).message).toMatch(/Só o dono/);
    expect(s.team(team.id, carla).members.map((m) => `${m.name}:${m.role}`)).toEqual(['Ana Ribeiro:dono', 'Bruno Lima:membro', 'Carla Souza:leitor']);
  });

  it('não fica sem dono; remover pessoa tira dela as tarefas', async () => {
    expect((await fail(() => s.setRole(team.id, ana, ana.id, 'membro'))).status).toBe(409);
    expect((await fail(() => s.removeMember(team.id, ana, ana.id))).status).toBe(409);
    const t = s.createTask(team.id, ana, { titulo: 'x', responsavel: bruno.id });
    s.removeMember(team.id, ana, bruno.id);
    expect(s.getTask(team.id, ana, t.id).assigneeId).toBeNull();
    s.setRole(team.id, ana, carla.id, 'dono');
    s.removeMember(team.id, ana, ana.id); // agora pode sair
    expect(s.listTeams(ana)).toEqual([]);
  });

  it('convite: só o hash no banco, expira, tem limite de usos e pode ser cancelado', async () => {
    const davi = (await s.register({ nome: 'Davi', email: 'davi@exemplo.com', senha: pw })).user;
    const inv = s.createInvite(team.id, ana, { papel: 'membro', usos: 1 });
    expect(s.db.prepare('SELECT token_hash FROM invites WHERE id = ?').get(inv.id).token_hash).not.toBe(inv.token);
    expect(s.inviteInfo(inv.token)).toEqual({ team: 'Loja', role: 'membro' });
    s.acceptInvite(inv.token, davi);
    expect((await fail(() => s.inviteInfo(inv.token))).status).toBe(410);
    const old = s.createInvite(team.id, ana, {});
    clock += 8 * 86_400_000;
    expect((await fail(() => s.inviteInfo(old.token))).status).toBe(410);
    const c = s.createInvite(team.id, ana, {});
    s.revokeInvite(team.id, ana, c.id);
    expect((await fail(() => s.inviteInfo(c.token))).status).toBe(410);
  });
});

describe('tarefas', () => {
  it('cadastro rápido entende prazo, prioridade, etiqueta e @pessoa', async () => {
    const t = s.quickAdd(team.id, ana, { texto: 'Revisar contrato sexta !alta #juridico @bruno' });
    expect(t).toMatchObject({ title: 'Revisar contrato', due: '2026-12-18', priority: 'high', tags: ['juridico'], assigneeId: bruno.id });
    expect((await fail(() => s.quickAdd(team.id, ana, { texto: 'x @ninguem' }))).details.texto).toMatch(/Ninguém/);
    expect((await fail(() => s.quickAdd(team.id, ana, { texto: 'amanhã !alta' }))).details.texto).toMatch(/Faltou/);
  });

  it('edição simultânea: campos diferentes se juntam; o mesmo campo dá 409 sem perder nada', async () => {
    const t = s.createTask(team.id, ana, { titulo: 'Logo' });
    // os dois abriram a versão 1
    s.updateTask(team.id, bruno, t.id, { prazo: '2026-12-20', base: 1 });
    const merged = s.updateTask(team.id, ana, t.id, { prioridade: 'high', base: 1 });
    expect(merged.merged).toBe(true);
    expect(merged.task).toMatchObject({ due: '2026-12-20', priority: 'high', version: 3 });
    const e = await fail(() => s.updateTask(team.id, ana, t.id, { prazo: '2026-12-31', base: 1 }));
    expect(e).toMatchObject({ status: 409, details: { campos: ['prazo'], por: 'Bruno Lima' } });
    expect(e.message).toBe('Bruno Lima mudou prazo enquanto você editava.');
    expect(s.getTask(team.id, ana, t.id).due).toBe('2026-12-20');
    // com a versão atual, a pessoa decide sobrescrever
    expect(s.updateTask(team.id, ana, t.id, { prazo: '2026-12-31', base: 3 }).task.due).toBe('2026-12-31');
    expect((await fail(() => s.updateTask(team.id, ana, t.id, { titulo: 'y' }))).details).toHaveProperty('base');
  });

  it('mover no quadro posiciona entre as vizinhas e marca a conclusão', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((x) => s.createTask(team.id, ana, { titulo: x }));
    s.moveTask(team.id, ana, c.id, { antes: a.id, depois: b.id });
    expect(s.listTasks(team.id, ana).map((t) => t.title)).toEqual(['A', 'C', 'B']);
    const r = s.moveTask(team.id, ana, b.id, { status: 'feito', base: b.version });
    expect(r.task.status).toBe('feito');
    expect(r.task.doneAt).toBe(clock);
  });

  it('filtros: minhas, sem responsável, atrasadas, etiqueta e busca', () => {
    const pay = s.quickAdd(team.id, ana, { texto: 'Pagar fornecedor #financeiro @ana' });
    s.updateTask(team.id, ana, pay.id, { prazo: '2026-12-16', base: pay.version });
    s.quickAdd(team.id, ana, { texto: 'Logo nova #design @bruno' });
    s.quickAdd(team.id, ana, { texto: 'Arrumar vitrine' });
    expect(s.listTasks(team.id, ana, { responsavel: 'eu' }).map((t) => t.title)).toEqual(['Pagar fornecedor']);
    expect(s.listTasks(team.id, ana, { responsavel: 'ninguem' }).map((t) => t.title)).toEqual(['Arrumar vitrine']);
    expect(s.listTasks(team.id, ana, { atrasadas: true }).map((t) => t.title)).toEqual(['Pagar fornecedor']);
    expect(s.listTasks(team.id, ana, { etiqueta: 'design' }).map((t) => t.title)).toEqual(['Logo nova']);
    expect(s.listTasks(team.id, ana, { q: 'vitr' })).toHaveLength(1);
  });

  it('só quem criou ou o dono exclui', async () => {
    const t = s.createTask(team.id, ana, { titulo: 'da Ana' });
    expect((await fail(() => s.removeTask(team.id, bruno, t.id))).status).toBe(403);
    const b = s.createTask(team.id, bruno, { titulo: 'do Bruno' });
    expect(s.removeTask(team.id, ana, b.id)).toEqual({ ok: true });
  });
});

describe('comentários, notificações e eventos', () => {
  it('@menção e atribuição notificam sem duplicar; quem age não é notificado', () => {
    const events = [];
    s.on((teamId, e) => events.push(e.tipo));
    const t = s.createTask(team.id, ana, { titulo: 'Logo', responsavel: bruno.id });
    s.addComment(team.id, ana, t.id, { texto: '@bruno e @carla, conseguem ver hoje? @bruno' });
    s.addComment(team.id, bruno, t.id, { texto: 'Vejo sim.' });
    const nb = s.notifications(bruno);
    expect(nb.items.map((n) => n.kind)).toEqual(['mencao', 'atribuida']);
    expect(s.notifications(carla).items.map((n) => n.kind)).toEqual(['mencao']);
    expect(s.notifications(ana).items.map((n) => n.text)).toEqual(['Bruno Lima comentou em “Logo”']);
    expect(s.markRead(bruno, 'todas').unread).toBe(0);
    expect(events).toEqual(expect.arrayContaining(['tarefa', 'comentario', 'notificacao']));
  });

  it('histórico registra quem mudou quais campos', () => {
    const t = s.createTask(team.id, ana, { titulo: 'Logo' });
    s.updateTask(team.id, bruno, t.id, { status: 'fazendo', responsavel: bruno.id, base: 1 });
    const [last] = s.activity(team.id, ana, { taskId: t.id });
    expect(last).toMatchObject({ kind: 'editou', userName: 'Bruno Lima', fields: ['situação', 'responsável'] });
    expect(last.data.to.assignee_id).toBe('Bruno Lima');
  });
});
