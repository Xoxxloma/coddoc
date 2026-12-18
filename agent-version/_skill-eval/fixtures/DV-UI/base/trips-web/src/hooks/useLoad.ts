import { useCallback, useEffect, useState } from 'react';

export type Load<T> =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; data: T };

/** Загрузка с перезапуском при смене deps и по retry(); ответ устаревшего запроса отбрасывается. */
export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]): { value: Load<T>; retry: () => void } {
  const [value, setValue] = useState<Load<T>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setValue({ state: 'loading' });
    load().then(
      (data) => { if (alive) setValue({ state: 'ready', data }); },
      (e: unknown) => { if (alive) setValue({ state: 'error', message: e instanceof Error ? e.message : 'Ошибка загрузки' }); },
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  return { value, retry };
}
