/**
 * Inicia a Pauta para equipes. Variáveis em .env (veja .env.example e o README).
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const emitWarning = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...a));
const { loadEnvFile } = await import('./http.js');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await loadEnvFile(resolve(root, '.env'));
const { createTeamStore } = await import('./team.js');
const { createTeamServer } = await import('./app.js');

const env = process.env;
const port = Number(env.PORT || 3066);
const host = env.HOST || '127.0.0.1';
const store = createTeamStore(resolve(root, env.DATABASE_FILE || 'data/pauta.db'), { timeZone: env.FUSO || 'America/Sao_Paulo' });
const dist = resolve(root, 'dist');
const server = createTeamServer({
  store,
  secureCookie: env.COOKIE_SECURE === 'true',
  trustProxy: env.TRUST_PROXY === 'true',
  allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  staticDir: env.SERVE_STATIC === 'false' ? null : existsSync(dist) ? dist : null,
});
server.listen(port, host, () => {
  console.log(`Pauta para equipes em http://${host}:${port}`);
  process.send?.({ ready: true, port });
});
const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// conexões de eventos ficam abertas: fecha à força ao desligar
process.on('SIGTERM', () => setTimeout(() => process.exit(0), 1500).unref());
