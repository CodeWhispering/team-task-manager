import { useCallback, useEffect, useState } from 'react';
import { ApiError } from './api';

/** Carrega dados e recarrega quando as dependências mudam (ou com reload()). */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    fn().then(
      (d) => alive && (setData(d), setError(null)),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, error, reload };
}

/** Envio de formulário com erros por campo vindos da API. */
export function useSubmit() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setErrors({});
    try {
      return await fn();
    } catch (e) {
      const err = e as ApiError;
      setErrors(err.details ?? { geral: err.message });
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { errors, busy, run, setErrors };
}
