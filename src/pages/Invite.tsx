import { useState } from 'react';
import { api, type Team } from '../api';
import { useLoad } from '../hooks';

export function Invite({ token }: { token: string }) {
  const info = useLoad(() => api<{ team: string; role: string }>(`/convites/${token}`), [token]);
  const [error, setError] = useState<string | null>(null);
  const accept = async () => {
    try {
      const t = await api<Team>(`/convites/${token}/aceitar`, { method: 'POST' });
      window.location.hash = `#/equipe/${t.id}`;
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="page narrow">
      <section className="card">
        {info.error ? (
          <p className="error">{info.error}</p>
        ) : info.data ? (
          <>
            <h1>Convite para “{info.data.team}”</h1>
            <p>Você vai entrar como {info.data.role}.</p>
            {error && <p className="error">{error}</p>}
            <button className="btn" onClick={accept}>
              Entrar na equipe
            </button>
          </>
        ) : (
          <p className="muted">Carregando…</p>
        )}
      </section>
    </div>
  );
}
