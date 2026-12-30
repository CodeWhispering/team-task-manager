import { useState, type FormEvent } from 'react';
import { api, type Config, type User } from '../api';
import { Avatar } from '../components/Avatar';
import { Field } from '../components/Field';
import { useSubmit } from '../hooks';

export function Auth({ config, onIn, note }: { config: Config; onIn: (u: User) => void; note?: string }) {
  const [mode, setMode] = useState<'entrar' | 'criar'>('entrar');
  const [v, setV] = useState({ nome: '', email: '', senha: '' });
  const { errors, busy, run } = useSubmit();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run(() => api<{ user: User }>(mode === 'entrar' ? '/sessao' : '/conta', { method: 'POST', body: v }));
    if (r) onIn(r.user);
  };
  const demoIn = async (id: number) => {
    const r = await api<{ user: User }>('/demo/entrar', { method: 'POST', body: { usuario: id } });
    onIn(r.user);
  };
  return (
    <div className="auth">
      <div className="auth__brand">
        <p className="logo">pauta</p>
        <p>Tarefas da equipe num lugar só: quem faz o quê, até quando, e o que mudou enquanto você estava fora.</p>
      </div>
      <div className="auth__card">
        {note && <p className="notice">{note}</p>}
        {config.demo && (
          <section className="demo-in" aria-label="Entrar na demonstração">
            <h2>Demonstração</h2>
            <p className="muted small">Pessoas inventadas. Abra duas janelas com pessoas diferentes para ver as mudanças chegarem ao vivo.</p>
            <div className="demo-in__list">
              {config.demoUsers.map((u, i) => (
                <button key={u.id} className="person" onClick={() => demoIn(u.id)}>
                  <Avatar id={u.id} name={u.name} size={32} />
                  <span>
                    Entrar como <strong>{u.name.split(' ')[0]}</strong>
                    <small className="muted">{['dona da equipe', 'membro', 'leitora (só vê)'][i]}</small>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
        <form className="form" onSubmit={submit} noValidate aria-label={mode === 'entrar' ? 'Entrar' : 'Criar conta'}>
          <div className="seg" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'entrar'} onClick={() => setMode('entrar')}>
              Entrar
            </button>
            <button type="button" role="tab" aria-selected={mode === 'criar'} onClick={() => setMode('criar')}>
              Criar conta
            </button>
          </div>
          {errors.geral && <p className="error">{errors.geral}</p>}
          {mode === 'criar' && (
            <Field label="Nome" error={errors.nome}>
              {(p) => <input {...p} value={v.nome} onChange={(e) => setV({ ...v, nome: e.target.value })} autoComplete="name" />}
            </Field>
          )}
          <Field label="E-mail" error={errors.email}>
            {(p) => <input {...p} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} autoComplete="email" />}
          </Field>
          <Field label="Senha" error={errors.senha} hint={mode === 'criar' ? 'pelo menos 10 caracteres' : undefined}>
            {(p) => <input {...p} type="password" value={v.senha} onChange={(e) => setV({ ...v, senha: e.target.value })} autoComplete={mode === 'criar' ? 'new-password' : 'current-password'} />}
          </Field>
          <button className="btn" disabled={busy}>
            {mode === 'entrar' ? 'Entrar' : 'Criar conta'}
          </button>
        </form>
      </div>
    </div>
  );
}
