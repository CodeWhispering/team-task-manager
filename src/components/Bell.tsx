import { useEffect, useState } from 'react';
import { api, type Notice } from '../api';
import { ago } from '../util';

/** Sino de notificações: atribuições, menções, comentários e tarefas concluídas. */
export function Bell() {
  const [data, setData] = useState<{ unread: number; items: Notice[] } | null>(null);
  const [open, setOpen] = useState(false);
  const load = () => api<{ unread: number; items: Notice[] }>('/notificacoes').then(setData, () => {});
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    const on = () => load();
    window.addEventListener('pauta:notificacao', on);
    return () => (clearInterval(t), window.removeEventListener('pauta:notificacao', on));
  }, []);
  const readAll = async () => setData(await api('/notificacoes/lidas', { method: 'POST', body: { ids: 'todas' } }));
  const go = async (n: Notice) => {
    if (!n.read) setData(await api('/notificacoes/lidas', { method: 'POST', body: { ids: [n.id] } }));
    setOpen(false);
    window.location.hash = `#/equipe/${n.teamId}`;
  };
  return (
    <div className="bell">
      <button className="bell__btn" aria-expanded={open} aria-label={`Notificações${data?.unread ? `, ${data.unread} não lidas` : ''}`} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
        {data?.unread ? <span className="bell__count">{data.unread}</span> : null}
      </button>
      {open && (
        <div className="bell__panel" role="dialog" aria-label="Notificações">
          <div className="bell__head">
            <strong>Notificações</strong>
            {data?.unread ? (
              <button className="link-btn" onClick={readAll}>
                Marcar todas como lidas
              </button>
            ) : null}
          </div>
          <ul>
            {data?.items.map((n) => (
              <li key={n.id} className={n.read ? '' : 'is-unread'}>
                <button onClick={() => go(n)}>
                  <span>{n.text}</span>
                  <span className="muted small">
                    {n.team} · {ago(n.t)}
                  </span>
                </button>
              </li>
            ))}
            {data && !data.items.length && <li className="muted small pad-s">Nada por aqui.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
