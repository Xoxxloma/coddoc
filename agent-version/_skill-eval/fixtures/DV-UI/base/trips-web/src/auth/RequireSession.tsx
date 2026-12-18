import type { ReactNode } from 'react';
import { z } from 'zod';
import { request } from '../api/http';
import { useLoad } from '../hooks/useLoad';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';

const Session = z.object({ userId: z.string(), fullName: z.string() });
export type Session = z.infer<typeof Session>;

/** Экраны — только с сессией: без неё http-клиент получает 401 и уводит на вход. */
export function RequireSession({ children }: { children: (s: Session) => ReactNode }) {
  const { value, retry } = useLoad(() => request('/session', Session), []);
  if (value.state === 'loading') return <p className="muted">Загрузка…</p>;
  if (value.state === 'error') {
    return <Banner kind="error" action={<Button onClick={retry}>Повторить</Button>}>{value.message}</Banner>;
  }
  return <>{children(value.data)}</>;
}
