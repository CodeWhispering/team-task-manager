// Servidor para os testes de interface: banco em memória, equipe com Ana (dona), Bruno (membro) e Carla (leitora).
process.emitWarning = () => {};
const { createTeamStore } = await import('../../server/team.js');
const { createTeamServer } = await import('../../server/app.js');

const store = createTeamStore(':memory:');
const pw = 'senha-de-teste-' + 'x'.repeat(8);
const ana = (await store.register({ nome: 'Ana Ribeiro', email: 'ana@exemplo.com', senha: pw })).user;
const bruno = (await store.register({ nome: 'Bruno Lima', email: 'bruno@exemplo.com', senha: pw })).user;
const carla = (await store.register({ nome: 'Carla Souza', email: 'carla@exemplo.com', senha: pw })).user;
const team = store.createTeam(ana, { nome: 'Loja' });
store.acceptInvite(store.createInvite(team.id, ana, { papel: 'membro' }).token, bruno);
store.acceptInvite(store.createInvite(team.id, ana, { papel: 'leitor' }).token, carla);
store.createTask(team.id, ana, { titulo: 'Testar no Android', status: 'a_fazer' });
store.createTask(team.id, ana, { titulo: 'Logo nova', status: 'a_fazer', responsavel: bruno.id });
const server = createTeamServer({ store, demo: { users: [ana, bruno, carla], session: (id) => store.openSession(id) }, heartbeatMs: 60_000 });
server.listen(0, '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => (server.closeAllConnections(), server.close(() => process.exit(0))));
