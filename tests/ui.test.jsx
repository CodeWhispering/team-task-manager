// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { spawnTestServer } from './helpers/spawn-server.js';

const nodeFetch = globalThis.fetch;
let server;
let jar = new Map();
const cookieOf = (j) => [...j].map(([k, v]) => `${k}=${v}`).join('; ');
/** Outra pessoa, em outro "navegador" (cookie próprio). */
async function person(id) {
  const own = new Map();
  const call = async (p, { method = 'GET', body } = {}) => {
    const res = await nodeFetch(server.base + '/api' + p, { method, headers: { 'X-Requested-With': 'fetch', Cookie: cookieOf(own), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) own.set(...c.split(';')[0].split('='));
    return res.status === 204 ? null : res.json();
  };
  await call('/demo/entrar', { method: 'POST', body: { usuario: id } });
  return call;
}

beforeAll(async () => {
  server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'));
  // fetch do navegador simulado: mesma origem, com cookies
  globalThis.fetch = async (url, opts = {}) => {
    const res = await nodeFetch(server.base + url, { ...opts, headers: { ...(opts.headers ?? {}), ...(jar.size ? { Cookie: cookieOf(jar) } : {}) } });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0].split('=');
      if (v) jar.set(k, v);
      else jar.delete(k);
    }
    return res;
  };
  // EventSource sobre o fetch (o jsdom não tem)
  globalThis.EventSource = window.EventSource = class {
    constructor(url) {
      this.ctrl = new AbortController();
      nodeFetch(server.base + url, { headers: { Cookie: cookieOf(jar) }, signal: this.ctrl.signal })
        .then(async (res) => {
          this.onopen?.();
          const reader = res.body.getReader();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += new TextDecoder().decode(value);
            const parts = buf.split('\n\n');
            buf = parts.pop();
            for (const p of parts) if (p.startsWith('data: ')) act(() => this.onmessage?.({ data: p.slice(6) }));
          }
        })
        .catch(() => {});
    }
    close() {
      this.ctrl.abort();
    }
  };
  window.confirm = () => true;
});
afterEach(cleanup);
afterAll(async () => {
  globalThis.fetch = nodeFetch;
  await server?.stop();
});
const goTo = (hash) =>
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
const column = (name) => screen.getByRole('region', { name });

describe('interface (React)', () => {
  it('entra como Ana (demonstração) e abre o quadro da equipe', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /Entrar como Ana/ }));
    await user.click(await screen.findByRole('link', { name: /Loja/ }));
    expect(await screen.findByRole('heading', { name: 'Loja' })).toBeTruthy();
    expect(within(column('A fazer')).getByRole('button', { name: /Logo nova, com Bruno Lima/ })).toBeTruthy();
  });

  it('cadastro rápido com @pessoa, e a mudança do Bruno chega ao vivo', async () => {
    const user = userEvent.setup();
    await goTo('#/equipe/1');
    render(<App />);
    await user.type(await screen.findByLabelText('Nova tarefa'), 'Revisar contrato amanhã !alta #juridico @bruno');
    await user.click(screen.getByRole('button', { name: 'Adicionar' }));
    expect(await within(column('A fazer')).findByRole('button', { name: /^Revisar contrato, com Bruno Lima, prazo amanhã, prioridade alta/ })).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText('Vendo agora').textContent).toMatch(/ao vivo/));
    const bruno = await person(2);
    const tasks = await bruno('/equipes/1/tarefas');
    const t = tasks.find((x) => x.title === 'Testar no Android');
    await bruno(`/equipes/1/tarefas/${t.id}/mover`, { method: 'POST', body: { status: 'fazendo', base: t.version } });
    expect(await within(column('Fazendo')).findByText('Bruno mudou agora', {}, { timeout: 3000 })).toBeTruthy();
  });

  it('edição simultânea no mesmo campo mostra o aviso e deixa escolher', async () => {
    const user = userEvent.setup();
    await goTo('#/equipe/1');
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^Logo nova/ }));
    const drawer = await screen.findByRole('complementary', { name: 'Tarefa Logo nova' });
    await user.clear(within(drawer).getByLabelText('Título'));
    await user.type(within(drawer).getByLabelText('Título'), 'Logo nova (Ana)');
    const bruno = await person(2);
    const t = (await bruno('/equipes/1/tarefas')).find((x) => x.title === 'Logo nova');
    await bruno(`/equipes/1/tarefas/${t.id}`, { method: 'PATCH', body: { titulo: 'Logo nova (Bruno)', base: t.version } });
    await user.click(within(drawer).getByRole('button', { name: /^Salvar/ }));
    const alert = await within(drawer).findByRole('alert');
    expect(alert.textContent).toMatch(/Bruno Lima mudou título enquanto você editava/);
    await user.click(within(alert).getByRole('button', { name: 'Usar o que já está salvo' }));
    expect(within(drawer).getByLabelText('Título').value).toBe('Logo nova (Bruno)');
  });

  it('comentário com @menção notifica a pessoa', async () => {
    const user = userEvent.setup();
    await goTo('#/equipe/1');
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /^Testar no Android/ }));
    const box = await screen.findByLabelText('Comentário');
    await user.type(box, 'Pode ver hoje @br');
    await user.click(within(await screen.findByRole('listbox', { name: 'Mencionar' })).getByRole('option', { name: /Bruno Lima/ }));
    expect(box.value).toBe('Pode ver hoje @bruno ');
    await user.click(screen.getByRole('button', { name: 'Comentar' }));
    expect(await screen.findByText('@bruno', { selector: 'mark' })).toBeTruthy();
    const bruno = await person(2);
    expect((await bruno('/notificacoes')).items[0]).toMatchObject({ kind: 'mencao', text: 'Ana Ribeiro mencionou você em “Testar no Android”' });
  });

  it('leitora vê o quadro mas não edita', async () => {
    const user = userEvent.setup();
    await act(async () => {
      await fetch('/api/sessao', { method: 'DELETE', headers: { 'X-Requested-With': 'fetch' } });
    });
    jar = new Map();
    await goTo('#/');
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /Entrar como Carla/ }));
    await goTo('#/equipe/1');
    expect(await screen.findByRole('heading', { name: 'Loja' })).toBeTruthy();
    expect(screen.queryByLabelText('Nova tarefa')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Logo nova/ }));
    expect((await screen.findByLabelText('Título')).disabled).toBe(true);
    expect(screen.getByText(/Leitores podem ver os comentários/)).toBeTruthy();
  });
});
