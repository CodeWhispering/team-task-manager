import { useId, type ReactNode } from 'react';

/** Rótulo, campo e erro; o erro fica ligado ao campo por aria-describedby. */
export function Field({ label, error, hint, children, className }: { label: ReactNode; error?: string; hint?: ReactNode; className?: string; children: (props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  const msg = `${id}-msg`;
  return (
    <div className={`field ${className ?? ''}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, ...(error ? { 'aria-invalid': true as const } : {}), ...(error || hint ? { 'aria-describedby': msg } : {}) })}
      {error ? (
        <span id={msg} className="error">
          {error}
        </span>
      ) : hint ? (
        <span id={msg} className="hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
