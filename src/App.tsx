import { useEffect, useState } from 'react';
import { api, ApiError, type Config, type User } from './api';
import { Avatar } from './components/Avatar';
import { Bell } from './components/Bell';
import { Auth } from './pages/Auth';
import { Board } from './pages/Board';
import { Invite } from './pages/Invite';
import { People } from './pages/People';
import { Teams } from './pages/Teams';

function useHash() {
  const read = () => window.location.hash.replace(/^#\/?/, '');
  const [h, setH] = useState(read);
  useEffect(() => {
    const on = () => setH(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return h;
}

export function App() {
  const route = useHash();
  const [config, setConfig] = useState<Config | null>(null);
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    api<Config>('/config').then(setConfig);
    api<{ user: User }>('/eu').then(
      (r) => setUser(r.user),
      (e: ApiError) => setUser(e.status === 401 ? null : null),
    );
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);
  if (!config || user === undefined) return <p className="muted pad">Carregando…</p>;
  const [section, id, sub] = route.split('/');
  if (!user) return <Auth config={config} onIn={setUser} note={section === 'convite' ? 'Entre ou crie uma conta para aceitar o convite.' : undefined} />;
  const logout = async () => {
    await api('/sessao', { method: 'DELETE' });
    setUser(null);
    window.location.hash = '#/';
  };
  let page;
  if (section === 'convite' && id) page = <Invite token={id} />;
  else if (section === 'equipe' && id && sub === 'pessoas') page = <People teamId={Number(id)} me={user.id} onToast={setToast} />;
  else if (section === 'equipe' && id) page = <Board key={id} teamId={Number(id)} me={user.id} onToast={setToast} />;
  else page = <Teams />;
  return (
    <div className="layout">
      <header className="top">
        <a href="#/" className="logo">
          pauta
        </a>
        <span className="muted small">equipes</span>
        <span className="grow" />
        <Bell />
        <span className="me">
          <Avatar id={user.id} name={user.name} size={28} />
          <span className="small">{user.name}</span>
        </span>
        <button className="btn btn--ghost btn--sm" onClick={logout}>
          Sair
        </button>
      </header>
      {config.demo && <p className="demo">Demonstração: pessoas e tarefas inventadas. Abra outra janela e entre como outra pessoa para ver as mudanças chegarem ao vivo.</p>}
      <main>{page}</main>
      {toast && (
        <p className="toast" role="status">
          {toast}
        </p>
      )}
    </div>
  );
}
