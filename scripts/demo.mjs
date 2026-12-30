/**
 * Demonstração: banco em memória com uma equipe, três pessoas e tarefas INVENTADAS, criadas pelas
 * mesmas funções da API. Na tela de entrada dá para escolher a pessoa (só na demonstração); abra duas
 * janelas com pessoas diferentes para ver as mudanças chegarem ao vivo.
 *
 *   npm run build && npm run demo            # http://127.0.0.1:3066
 *   node scripts/demo.mjs --porta 4000 --vazio
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.emitWarning = () => {};
const { createTeamStore } = await import('../server/team.js');
const { createTeamServer } = await import('../server/app.js');
const { addDays } = await import('../server/shared/dates.js');

const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--porta') + 1]) || 3066;
const empty = args.includes('--vazio');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const store = createTeamStore(':memory:');
const users = [];

if (!empty) {
  // senhas aleatórias: na demonstração se entra pelo botão de cada pessoa
  const pw = () => `demo-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const ana = (await store.register({ nome: 'Ana Ribeiro', email: 'ana@exemplo.com.br', senha: pw() })).user;
  const bruno = (await store.register({ nome: 'Bruno Lima', email: 'bruno@exemplo.com.br', senha: pw() })).user;
  const carla = (await store.register({ nome: 'Carla Souza', email: 'carla@exemplo.com.br', senha: pw() })).user;
  users.push(ana, bruno, carla);
  const t = store.createTeam(ana, { nome: 'Lançamento do app' });
  for (const [u, role] of [
    [bruno, 'membro'],
    [carla, 'leitor'],
  ]) store.acceptInvite(store.createInvite(t.id, ana, { papel: role }).token, u);
  const today = store.today();
  const add = (u, texto, status = 'a_fazer') => store.quickAdd(t.id, u, { texto, status });
  add(ana, 'Definir o preço do plano anual amanhã !alta #negocio @ana');
  add(ana, `Revisar textos da loja de aplicativos ${addDays(today, 4).split('-').reverse().slice(0, 2).join('/')} #marketing @bruno`);
  add(bruno, 'Corrigir login com e-mail maiúsculo !alta #bug @bruno', 'fazendo');
  add(bruno, 'Tela de recuperar senha #app @bruno', 'fazendo');
  add(ana, 'Política de privacidade #juridico @ana', 'fazendo');
  add(ana, 'Ícone e capturas para a loja #design', 'a_fazer');
  add(bruno, 'Testar no Android 10 !baixa #qa', 'a_fazer');
  const late = add(ana, 'Contratar domínio do site #infra @ana');
  store.updateTask(t.id, ana, late.id, { prazo: addDays(today, -2), base: late.version });
  for (const s of ['Configurar e-mail de suporte #infra', 'Logo nova #design', 'Plano de lançamento #marketing']) store.updateTask(t.id, ana, add(ana, s).id, { status: 'feito', base: 1 });
  const bug = store.listTasks(t.id, ana).find((x) => x.title.startsWith('Corrigir login'));
  store.addComment(t.id, ana, bug.id, { texto: '@bruno acontece também no cadastro? Vi um relato de cliente ontem.' });
  store.addComment(t.id, bruno, bug.id, { texto: 'Sim, mesmo problema. Vou normalizar o e-mail nos dois lugares e adicionar teste.' });
}

const dist = resolve(root, 'dist');
// a demonstração roda só no 127.0.0.1: aceita a origem do Vite (dev/preview) em outra porta
const server = createTeamServer({ store, allowLocalOrigins: true, demo: empty ? null : { users, session: (id) => store.openSession(id) }, staticDir: existsSync(dist) ? dist : null });
server.listen(port, '127.0.0.1', () => {
  console.log(`Demonstração em http://127.0.0.1:${port}${empty ? ' (vazia)' : ' (pessoas e tarefas inventadas)'}`);
  process.send?.({ ready: true, port });
});
const stop = () => {
  server.closeAllConnections?.();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
