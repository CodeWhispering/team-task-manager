import { useState } from 'react';
import { api, type Invite, type Role, type Team } from '../api';
import { Avatar } from '../components/Avatar';
import { useLoad } from '../hooks';
import { ROLE_LABEL } from '../util';

export function People({ teamId, me, onToast }: { teamId: number; me: number; onToast: (m: string) => void }) {
  const teamQ = useLoad(() => api<Team>(`/equipes/${teamId}`), [teamId]);
  const team = teamQ.data;
  const owner = team?.role === 'dono';
  const invitesQ = useLoad(() => (owner ? api<Invite[]>(`/equipes/${teamId}/convites`) : Promise.resolve([])), [teamId, owner]);
  const [role, setRole] = useState<Role>('membro');
  const [uses, setUses] = useState('1');
  const [link, setLink] = useState<string | null>(null);
  if (!team) return <p className="muted pad">Carregando…</p>;
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      onToast(msg);
      teamQ.reload();
      invitesQ.reload();
    } catch (e) {
      onToast((e as Error).message);
    }
  };
  const invite = async () => {
    try {
      const r = await api<Invite>(`/equipes/${teamId}/convites`, { method: 'POST', body: { papel: role, usos: Number(uses) } });
      setLink(`${window.location.origin}${window.location.pathname}#/convite/${r.token}`);
      invitesQ.reload();
    } catch (e) {
      onToast((e as Error).message);
    }
  };
  return (
    <div className="page narrow">
      <a className="back" href={`#/equipe/${teamId}`}>
        ← {team.name}
      </a>
      <h1>Pessoas</h1>
      <ul className="people">
        {team.members.map((m) => (
          <li key={m.id}>
            <Avatar id={m.id} name={m.name} size={34} />
            <span className="people__name">
              <strong>{m.name}</strong>
              <span className="muted small">
                {m.email} · @{m.handle}
              </span>
            </span>
            {owner ? (
              <select aria-label={`Papel de ${m.name}`} value={m.role} onChange={(e) => act(() => api(`/equipes/${teamId}/membros/${m.id}`, { method: 'PATCH', body: { papel: e.target.value } }), 'Papel alterado.')}>
                <option value="dono">dono</option>
                <option value="membro">membro</option>
                <option value="leitor">leitor</option>
              </select>
            ) : (
              <span className="role">{ROLE_LABEL[m.role]}</span>
            )}
            {(owner || m.id === me) && (
              <button className="link-btn danger" onClick={() => window.confirm(m.id === me ? 'Sair desta equipe?' : `Tirar ${m.name} da equipe? As tarefas dela ficam sem responsável.`) && act(() => api(`/equipes/${teamId}/membros/${m.id}`, { method: 'DELETE' }).then(() => m.id === me && (window.location.hash = '#/')), m.id === me ? 'Você saiu da equipe.' : 'Pessoa removida.')}>
                {m.id === me ? 'Sair' : 'Remover'}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="muted small">Dono: gerencia pessoas e convites. Membro: cria, edita e comenta. Leitor: só vê.</p>
      {owner && (
        <section className="card">
          <h2>Convidar</h2>
          <div className="row">
            <label>
              Entra como{' '}
              <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                <option value="membro">membro</option>
                <option value="leitor">leitor</option>
                <option value="dono">dono</option>
              </select>
            </label>
            <label>
              Pode ser usado{' '}
              <select value={uses} onChange={(e) => setUses(e.target.value)}>
                <option value="1">1 vez</option>
                <option value="5">5 vezes</option>
                <option value="20">20 vezes</option>
              </select>
            </label>
            <button className="btn" onClick={invite}>
              Gerar link
            </button>
          </div>
          {link && (
            <div className="invite-link" role="status">
              <code>{link}</code>
              <button className="btn btn--ghost btn--sm" onClick={() => navigator.clipboard?.writeText(link).then(() => onToast('Link copiado.'))}>
                Copiar
              </button>
              <p className="muted small">Vale 7 dias. O link só aparece agora; no banco fica só o hash.</p>
            </div>
          )}
          {invitesQ.data && invitesQ.data.length > 0 && (
            <ul className="plain small">
              {invitesQ.data.map((i) => (
                <li key={i.id}>
                  Convite como {i.role}, usado {i.uses}/{i.maxUses}, vale até {new Date(i.expiresAt).toLocaleDateString('pt-BR')}{' '}
                  <button className="link-btn danger" onClick={() => act(() => api(`/equipes/${teamId}/convites/${i.id}`, { method: 'DELETE' }), 'Convite cancelado.')}>
                    Cancelar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
