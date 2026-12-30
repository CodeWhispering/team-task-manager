import { useState, type FormEvent } from 'react';
import { api, type TeamSummary } from '../api';
import { Field } from '../components/Field';
import { useLoad, useSubmit } from '../hooks';
import { ROLE_LABEL } from '../util';

export function Teams() {
  const { data } = useLoad(() => api<TeamSummary[]>('/equipes'), []);
  const [name, setName] = useState('');
  const { errors, busy, run } = useSubmit();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = await run(() => api<{ id: number }>('/equipes', { method: 'POST', body: { nome: name } }));
    if (t) window.location.hash = `#/equipe/${t.id}`;
  };
  return (
    <div className="page narrow">
      <h1>Suas equipes</h1>
      <ul className="teams">
        {data?.map((t) => (
          <li key={t.id}>
            <a href={`#/equipe/${t.id}`} className="team-card">
              <strong>{t.name}</strong>
              <span className="muted small">
                {t.members} pessoa(s) · {t.open} tarefa(s) abertas · você é {ROLE_LABEL[t.role]}
              </span>
            </a>
          </li>
        ))}
        {data && !data.length && <li className="muted">Você ainda não está em nenhuma equipe. Crie uma ou abra o link de convite que recebeu.</li>}
      </ul>
      <form className="card form inline" onSubmit={submit} noValidate>
        <Field label="Nova equipe" error={errors.nome}>
          {(p) => <input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="ex.: Reforma da loja" />}
        </Field>
        <button className="btn" disabled={busy}>
          Criar
        </button>
      </form>
    </div>
  );
}
