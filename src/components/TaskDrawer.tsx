import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type Activity, type Comment, type Member, type Task, type Team } from '../api';
import { useLoad } from '../hooks';
import { ago, PRIORITY_LABEL, STATUS } from '../util';
import { Avatar } from './Avatar';

type Draft = { titulo: string; notas: string; status: string; responsavel: string; prazo: string; prioridade: string; etiquetas: string };
const toDraft = (t: Task): Draft => ({ titulo: t.title, notas: t.notes, status: t.status, responsavel: t.assigneeId ? String(t.assigneeId) : '', prazo: t.due ?? '', prioridade: t.priority, etiquetas: t.tags.join(', ') });
const FIELDS: (keyof Draft)[] = ['titulo', 'notas', 'status', 'responsavel', 'prazo', 'prioridade', 'etiquetas'];

/** Caixa de comentário com sugestão de @menção das pessoas da equipe. */
function CommentBox({ members, onSend, disabled }: { members: Member[]; onSend: (t: string) => Promise<boolean>; disabled: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const m = /(?:^|\s)@([\p{L}\d]*)$/u.exec(text);
  const options = m ? members.filter((x) => x.handle.startsWith(m[1].toLowerCase()) || x.name.toLowerCase().startsWith(m[1].toLowerCase())).slice(0, 5) : [];
  const pick = (h: string) => {
    setText(text.replace(/@([\p{L}\d]*)$/u, `@${h} `));
    ref.current?.focus();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    if (await onSend(text)) setText('');
    setBusy(false);
  };
  if (disabled) return <p className="muted small">Leitores podem ver os comentários, mas não comentar.</p>;
  return (
    <form className="comment-box" onSubmit={submit}>
      <label className="sr" htmlFor="novo-comentario">
        Comentário
      </label>
      <textarea id="novo-comentario" ref={ref} rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Comente; use @nome para avisar alguém" onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && submit(e)} />
      {options.length > 0 && (
        <ul className="mentions" role="listbox" aria-label="Mencionar">
          {options.map((o) => (
            <li key={o.id}>
              <button type="button" role="option" aria-selected="false" onClick={() => pick(o.handle)}>
                <Avatar id={o.id} name={o.name} size={20} /> {o.name} <span className="muted">@{o.handle}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button className="btn btn--sm" disabled={busy || !text.trim()}>
        Comentar
      </button>
    </form>
  );
}

/**
 * Detalhe da tarefa. Salvar manda só os campos que você mudou e a versão em que se baseou: se outra
 * pessoa mexeu em outros campos, as duas edições valem; se mexeu no mesmo campo, aparece o aviso.
 */
export function TaskDrawer({ team, task, onClose, onToast, liveComment }: { team: Team; task: Task; onClose: () => void; onToast: (m: string) => void; liveComment: number }) {
  const canEdit = team.role !== 'leitor';
  const [base, setBase] = useState(task);
  const [d, setD] = useState<Draft>(toDraft(task));
  const [conflict, setConflict] = useState<{ message: string; fields: string[]; current: Task } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const comments = useLoad(() => api<Comment[]>(`/equipes/${team.id}/tarefas/${task.id}/comentarios`), [task.id, liveComment]);
  const history = useLoad(() => api<Activity[]>(`/equipes/${team.id}/atividade?tarefa=${task.id}`), [task.id, task.version, liveComment]);
  const original = toDraft(base);
  const dirty = FIELDS.filter((k) => d[k] !== original[k]);
  // mudança de outra pessoa nos campos que você não está editando aparece na hora
  useEffect(() => {
    if (task.version === base.version) return;
    const fresh = toDraft(task);
    setD((cur) => Object.fromEntries(FIELDS.map((k) => [k, cur[k] !== original[k] ? cur[k] : fresh[k]])) as Draft);
    if (!dirty.length) setBase(task);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.version]);
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!dirty.length) return;
    setErrors({});
    try {
      const body: Record<string, unknown> = { base: base.version };
      for (const k of dirty) body[k] = k === 'responsavel' || k === 'prazo' ? d[k] || null : d[k];
      const r = await api<{ task: Task; merged: boolean }>(`/equipes/${team.id}/tarefas/${task.id}`, { method: 'PATCH', body });
      setBase(r.task);
      setD(toDraft(r.task));
      setConflict(null);
      onToast(r.merged ? 'Salvo junto com as mudanças que outra pessoa fez em outros campos.' : 'Tarefa salva.');
    } catch (err) {
      const x = err as ApiError;
      if (x.status === 409) setConflict({ message: x.message, fields: x.details.campos, current: x.details.atual });
      else setErrors(x.details ?? { geral: x.message });
    }
  };
  /** Ficar com o que a outra pessoa salvou nos campos em conflito (e manter o resto do que você mudou). */
  const takeTheirs = () => {
    if (!conflict) return;
    const theirs = toDraft(conflict.current);
    setD(Object.fromEntries(FIELDS.map((k) => [k, conflict.fields.includes(k) ? theirs[k] : d[k]])) as Draft);
    setBase(conflict.current);
    setConflict(null);
  };
  const keepMine = () => {
    if (!conflict) return;
    setBase(conflict.current);
    setConflict(null);
  };
  const remove = async () => {
    if (!window.confirm(`Excluir “${task.title}”?`)) return;
    try {
      await api(`/equipes/${team.id}/tarefas/${task.id}`, { method: 'DELETE' });
      onToast('Tarefa excluída.');
      onClose();
    } catch (err) {
      onToast((err as Error).message);
    }
  };
  const send = async (texto: string) => {
    try {
      await api(`/equipes/${team.id}/tarefas/${task.id}/comentarios`, { method: 'POST', body: { texto } });
      comments.reload();
      return true;
    } catch (err) {
      onToast((err as Error).message);
      return false;
    }
  };
  return (
    <aside className="drawer" aria-label={`Tarefa ${task.title}`}>
      <div className="drawer__head">
        <span className="muted small">#{task.id} · versão {base.version}</span>
        <button className="btn btn--ghost btn--sm" onClick={onClose}>
          Fechar
        </button>
      </div>
      {conflict && (
        <div className="conflict" role="alert">
          <p>
            <strong>{conflict.message}</strong>
          </p>
          <p className="small">
            Agora está: {conflict.fields.map((k) => `${k} = “${toDraft(conflict.current)[k as keyof Draft] || 'vazio'}”`).join('; ')}
          </p>
          <div className="row">
            <button className="btn btn--sm" onClick={takeTheirs}>
              Usar o que já está salvo
            </button>
            <button className="btn btn--ghost btn--sm" onClick={keepMine}>
              Manter o meu e salvar por cima
            </button>
          </div>
        </div>
      )}
      <form className="form" onSubmit={save} noValidate aria-label="Editar tarefa">
        {errors.geral && <p className="error">{errors.geral}</p>}
        <label className="sr" htmlFor="t-titulo">
          Título
        </label>
        <input id="t-titulo" className="title-input" value={d.titulo} onChange={set('titulo')} disabled={!canEdit} aria-invalid={errors.titulo ? true : undefined} />
        {errors.titulo && <span className="error">{errors.titulo}</span>}
        <div className="props">
          <label>
            Situação
            <select value={d.status} onChange={set('status')} disabled={!canEdit}>
              {STATUS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Responsável
            <select value={d.responsavel} onChange={set('responsavel')} disabled={!canEdit}>
              <option value="">ninguém</option>
              {team.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Prazo
            <input type="date" value={d.prazo} onChange={set('prazo')} disabled={!canEdit} />
          </label>
          <label>
            Prioridade
            <select value={d.prioridade} onChange={set('prioridade')} disabled={!canEdit}>
              {(['high', 'medium', 'low'] as const).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            Etiquetas
            <input value={d.etiquetas} onChange={set('etiquetas')} disabled={!canEdit} placeholder="separadas por vírgula" />
          </label>
        </div>
        <label className="stack">
          Notas
          <textarea rows={4} value={d.notas} onChange={set('notas')} disabled={!canEdit} />
        </label>
        {canEdit && (
          <div className="row">
            <button className="btn" disabled={!dirty.length}>
              Salvar{dirty.length ? ` (${dirty.length})` : ''}
            </button>
            {dirty.length > 0 && (
              <button type="button" className="btn btn--ghost" onClick={() => setD(original)}>
                Descartar
              </button>
            )}
            <span className="grow" />
            <button type="button" className="link-btn danger" onClick={remove}>
              Excluir
            </button>
          </div>
        )}
      </form>
      <section className="comments" aria-label="Comentários">
        <h3>Comentários</h3>
        <ul>
          {comments.data?.map((c) => (
            <li key={c.id}>
              <Avatar id={c.userId} name={c.userName} size={24} />
              <div>
                <p className="small">
                  <strong>{c.userName}</strong> <span className="muted">{ago(c.createdAt)}</span>
                </p>
                <p className="body">
                  {c.body.split(/((?:^|\s)@[\p{L}\d]+)/u).map((part, i) => (/^\s?@/.test(part) ? <mark key={i}>{part}</mark> : part))}
                </p>
              </div>
            </li>
          ))}
          {comments.data && !comments.data.length && <li className="muted small">Nenhum comentário.</li>}
        </ul>
        <CommentBox members={team.members} onSend={send} disabled={!canEdit} />
      </section>
      <section className="history" aria-label="Histórico da tarefa">
        <h3>Histórico</h3>
        <ol>
          {history.data?.map((a) => (
            <li key={a.id} className="small">
              <strong>{a.userName}</strong> {a.kind === 'editou' ? `mudou ${a.fields.join(', ')}` : a.kind} <span className="muted">{ago(a.t)}</span>
            </li>
          ))}
        </ol>
      </section>
    </aside>
  );
}
