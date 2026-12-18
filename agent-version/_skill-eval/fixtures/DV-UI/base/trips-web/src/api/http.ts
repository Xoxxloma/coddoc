import { z } from 'zod';

const TIMEOUT_MS = 15_000;

const ErrorBody = z.object({
  code: z.string(),
  message: z.string(),
  fields: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
});

export type FieldError = { field: string; message: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: readonly FieldError[] = [],
  ) {
    super(message);
  }
}

/** Запрос к trips-api: таймаут 15 с, ответ — по схеме, ошибка — ApiError. 401 уводит на вход портала. */
export async function request<T>(path: string, schema: z.ZodType<T>, init: { method?: string; body?: string } = {}): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? 'GET',
      body: init.body,
      credentials: 'include',
      headers: init.body ? { Accept: 'application/json', 'Content-Type': 'application/json' } : { Accept: 'application/json' },
      signal: ctrl.signal,
    });
  } catch {
    throw new ApiError(0, ctrl.signal.aborted ? 'TIMEOUT' : 'NETWORK', 'Сервер не ответил');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) {
    window.location.assign(`/login?back=${encodeURIComponent(window.location.pathname)}`);
    throw new ApiError(401, 'UNAUTHORIZED', 'Нужен вход');
  }
  const body: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const e = ErrorBody.safeParse(body);
    if (e.success) throw new ApiError(res.status, e.data.code, e.data.message, e.data.fields);
    throw new ApiError(res.status, 'UNKNOWN', `Ошибка ${res.status}`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(res.status, 'BAD_RESPONSE', 'Ответ сервера не по схеме');
  return parsed.data;
}
