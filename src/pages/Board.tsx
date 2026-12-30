import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { api, type Activity, type Status, type Task, type Team } from '../api';
import { Avatar } from '../components/Avatar';
import { TaskDrawer } from '../components/TaskDrawer';
import { useLoad } from '../hooks';
import { ago, dueLabel, memberName, PRIORITY_LABEL, STATUS, STATUS_LABEL } from '../util';

type Filters = { responsavel: string; atrasadas: boolean; q: string };

function TaskCard({ t, team, flash, onOpen, onDragStart }: { t: Task; team: Team; flash?: string; onOpen: () => void; onDragStart: (e: DragEvent) => void }) {
  const due = dueLabel(t.status === 'feito' ? null : t.due);
  const who = memberName(team.members, t.assigneeId);
  return (
    <li className={`task prio-${t.priority}${flash ? ' is-flash' : ''}`} draggable={team.role !== 'leitor'} onDragStart={onDragStart} data-id={t.id}>
      <button className="task__btn" onClick={onOpen} aria-label={`${t.title}${who ? `, com ${who}` : ''}${due ? `, prazo ${due.text}` : ''}, prioridade ${PRIORITY_LABEL[t.priority]}`}>
        <span className="task__title">{t.title}</span>
        <span className="task__meta">
          {t.priority === 'high' && <span className="pill pill--high">alta</span>}
          {due && <span className={`pill pill--${due.tone || 'plain'}`}>{due.text}</span>}
          {t.tags.map((g) => (
            <span key={g} className="tag">
              #{g}
            </span>
          ))}
          {t.comments > 0 && <span className="muted small">💬 {t.comments}</span>}
          <span className="grow" />
          {who && t.assigneeId && <Avatar id={t.assigneeId} name={who} size={22} title={`Responsável: ${who}`} />}
        </span>
        {flash && <span className="task__flash">{flash}</span>}
      </button>
    </li>
  );
}

/** Quadro da equipe, ao vivo: as mudanças dos outros chegam por Server-Sent Events. */
export function Board({ teamId, me, onToast }: { teamId: number; me: number; onToast: (m: string) => void }) {
  const teamQ = useLoad(() => api<Team>(`/equipes/${teamId}`), [teamId]);
  const [filters, setFilters] = useState<Filters>({ responsavel: '', atrasadas: false, q: '' });
  const qs = `responsavel=${filters.responsavel}&atrasadas=${filters.atrasadas ? 1 : ''}&q=${encodeURIComponent(filters.q)}`;
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [view, setView] = useState<'quadro' | 'lista'>('quadro');
  const [open, setOpen] = useState<number | null>(null);
  const [people, setPeople] = useState<{ id: number; name: string }[]>([]);
  const [flash, setFlash] = useState<Record<number, string>>({});
  const [liveComment, setLiveComment] = useState(0);
  const [quick, setQuick] = useState('');
  const [quickErr, setQuickErr] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const activity = useLoad(() => api<Activity[]>(`/equipes/${teamId}/atividade`), [teamId]);
  const dragId = useRef<number | null>(null);
  const [over, setOver] = useState<Status | null>(null);
  const filtered = filters.responsavel || filters.atrasadas || filters.q;
  const load = () => api<Task[]>(`/equipes/${teamId}/tarefas?${qs}`).then(setTasks);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, qs]);

  const team = teamQ.data;
  const name = (id: number) => team?.members.find((m) => m.id === id)?.name.split(' ')[0] ?? 'Alguém';
  // eventos ao vivo da equipe
  useEffect(() => {
    const es = new EventSource(`/api/equipes/${teamId}/eventos`);
    es.onopen = () => setOnline(true);
    es.onerror = () => setOnline(false);
    es.onmessage = (ev) => {
      const e = JSON.parse(ev.data);
      if (e.tipo === 'presenca') setPeople(e.pessoas);
      else if (e.tipo === 'equipe') teamQ.reload();
      else if (e.tipo === 'tarefa') {
        if (filtered) load();
        else setTasks((cur) => (cur ? [...cur.filter((t) => t.id !== e.tarefa.id), e.tarefa] : cur));
        if (e.por !== me) {
          setFlash((f) => ({ ...f, [e.tarefa.id]: `${name(e.por)} mudou agora` }));
          setTimeout(() => setFlash((f) => Object.fromEntries(Object.entries(f).filter(([k]) => Number(k) !== e.tarefa.id))), 4000);
        }
        activity.reload();
      } else if (e.tipo === 'tarefa_excluida') {
        setTasks((cur) => cur?.filter((t) => t.id !== e.id) ?? cur);
        if (open === e.id && e.por !== me) onToast(`${name(e.por)} excluiu a tarefa que você estava vendo.`);
        activity.reload();
      } else if (e.tipo === 'comentario' || e.tipo === 'comentario_excluido') {
        setTasks((cur) => cur?.map((t) => (t.id === e.tarefaId ? { ...t, comments: t.comments + (e.tipo === 'comentario' ? 1 : -1) } : t)) ?? cur);
        setLiveComment((n) => n + 1);
        activity.reload();
      } else if (e.tipo === 'notificacao') window.dispatchEvent(new Event('pauta:notificacao'));
    };
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, filtered, team?.members.length, open]);

  const byStatus = useMemo(() => {
    const m: Record<Status, Task[]> = { a_fazer: [], fazendo: [], feito: [] };
    for (const t of tasks ?? []) m[t.status].push(t);
    for (const k of Object.keys(m) as Status[]) m[k].sort((a, b) => a.position - b.position);
    return m;
  }, [tasks]);

  if (teamQ.error) return <p className="error pad">{teamQ.error}</p>;
  if (!team || !tasks) return <p className="muted pad">Carregando…</p>;
  const canEdit = team.role !== 'leitor';
  const current = open ? tasks.find((t) => t.id === open) : null;

  const addQuick = async (e: FormEvent) => {
    e.preventDefault();
    setQuickErr(null);
    try {
      const t = await api<Task>(`/equipes/${teamId}/tarefas`, { method: 'POST', body: { texto: quick } });
      setTasks((cur) => [...(cur ?? []).filter((x) => x.id !== t.id), t]);
      setQuick('');
    } catch (err) {
      setQuickErr((err as Error).message === 'Confira os campos destacados.' ? Object.values((err as { details: Record<string, string> }).details ?? {})[0] : (err as Error).message);
    }
  };
  /** Solta na coluna: a posição sai das vizinhas onde o cartão caiu. */
  const drop = async (e: DragEvent, status: Status) => {
    e.preventDefault();
    setOver(null);
    const id = dragId.current;
    if (!id) return;
    const list = byStatus[status].filter((t) => t.id !== id);
    const cards = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.task')].filter((el) => Number(el.dataset.id) !== id);
    let index = cards.findIndex((el) => e.clientY < el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2);
    if (index < 0) index = list.length;
    const task = tasks.find((t) => t.id === id)!;
    await move(task, status, list[index - 1]?.id, list[index]?.id);
  };
  const move = async (task: Task, status: Status, before?: number, after?: number) => {
    try {
      const r = await api<{ task: Task }>(`/equipes/${teamId}/tarefas/${task.id}/mover`, { method: 'POST', body: { status, antes: before, depois: after, base: task.version } });
      setTasks((cur) => [...(cur ?? []).filter((t) => t.id !== r.task.id), r.task]);
    } catch (err) {
      onToast((err as Error).message);
      load();
    }
  };

  return (
    <div className={`board-page${current ? ' has-drawer' : ''}`}>
      <div className="board-main">
        <div className="board-head">
          <div>
            <h1>{team.name}</h1>
            <p className="muted small">
              você é {team.role} · <a href={`#/equipe/${teamId}/pessoas`}>pessoas e convites</a>
            </p>
          </div>
          <div className="presence" aria-label="Vendo agora">
            <span className={`dot${online ? ' is-on' : ''}`} aria-hidden="true" />
            <span className="small muted">{online ? 'ao vivo' : 'reconectando…'}</span>
            <span className="presence__list">
              {people.map((p) => (
                <Avatar key={p.id} id={p.id} name={p.name} size={28} title={`${p.name} está vendo agora`} />
              ))}
            </span>
          </div>
        </div>
        {canEdit && (
          <form className="quick" onSubmit={addQuick}>
            <label className="sr" htmlFor="quick">
              Nova tarefa
            </label>
            <input id="quick" value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="Nova tarefa: Revisar contrato sexta !alta #juridico @bruno" aria-describedby="quick-hint" aria-invalid={quickErr ? true : undefined} />
            <button className="btn" disabled={!quick.trim()}>
              Adicionar
            </button>
            <p id="quick-hint" className={quickErr ? 'error' : 'muted small'}>
              {quickErr ?? 'Prazo (amanhã, sexta, 20/12), !alta, #etiqueta e @pessoa são entendidos no texto.'}
            </p>
          </form>
        )}
        <div className="toolbar">
          <div className="seg" role="group" aria-label="Visão">
            <button aria-pressed={view === 'quadro'} onClick={() => setView('quadro')}>
              Quadro
            </button>
            <button aria-pressed={view === 'lista'} onClick={() => setView('lista')}>
              Lista
            </button>
          </div>
          <select aria-label="Responsável" value={filters.responsavel} onChange={(e) => setFilters({ ...filters, responsavel: e.target.value })}>
            <option value="">Todos</option>
            <option value="eu">Minhas</option>
            <option value="ninguem">Sem responsável</option>
            {team.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={filters.atrasadas} onChange={(e) => setFilters({ ...filters, atrasadas: e.target.checked })} /> atrasadas
          </label>
          <input type="search" aria-label="Buscar" placeholder="Buscar" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
        </div>
        {view === 'quadro' ? (
          <div className="columns">
            {STATUS.map(([status, label]) => (
              <section
                key={status}
                className={`column${over === status ? ' is-over' : ''}`}
                aria-label={label}
                onDragOver={(e) => {
                  if (!canEdit) return;
                  e.preventDefault();
                  setOver(status);
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => drop(e, status)}
              >
                <h2>
                  {label} <span className="muted">{byStatus[status].length}</span>
                </h2>
                <ul>
                  {byStatus[status].map((t) => (
                    <TaskCard key={t.id} t={t} team={team} flash={flash[t.id]} onOpen={() => setOpen(t.id)} onDragStart={(e) => ((dragId.current = t.id), e.dataTransfer.setData('text/plain', String(t.id)))} />
                  ))}
                  {!byStatus[status].length && <li className="empty">{status === 'feito' ? 'Nada concluído ainda.' : 'Arraste tarefas para cá.'}</li>}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Tarefa</th>
                <th scope="col">Situação</th>
                <th scope="col">Responsável</th>
                <th scope="col">Prazo</th>
              </tr>
            </thead>
            <tbody>
              {[...tasks]
                .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
                .map((t) => {
                  const due = dueLabel(t.status === 'feito' ? null : t.due);
                  return (
                    <tr key={t.id}>
                      <td>
                        <button className="link-btn strong" onClick={() => setOpen(t.id)}>
                          {t.title}
                        </button>
                      </td>
                      <td>{STATUS_LABEL[t.status]}</td>
                      <td>{memberName(team.members, t.assigneeId) ?? <span className="muted">ninguém</span>}</td>
                      <td>{due ? <span className={`pill pill--${due.tone || 'plain'}`}>{due.text}</span> : <span className="muted">—</span>}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        )}
        <section className="activity" aria-label="Atividade recente">
          <h2>Atividade</h2>
          <ol>
            {activity.data?.slice(0, 12).map((a) => (
              <li key={a.id} className="small">
                <strong>{a.userName.split(' ')[0]}</strong> {a.kind === 'editou' ? `mudou ${a.fields.join(', ')} de` : a.kind} {a.data.title && <em>“{a.data.title}”</em>} {a.data.member && <em>{a.data.member}</em>} <span className="muted">{ago(a.t)}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
      {current && <TaskDrawer key={current.id} team={team} task={current} onClose={() => setOpen(null)} onToast={onToast} liveComment={liveComment} />}
    </div>
  );
}
