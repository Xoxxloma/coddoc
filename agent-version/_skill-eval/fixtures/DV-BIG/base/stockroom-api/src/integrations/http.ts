import { log } from '../common/logger.js';

export class UpstreamError extends Error {
  constructor(readonly service: string, readonly status: number | null, message: string) {
    super(message);
  }
}

export interface CallOptions {
  /** Таймаут одной попытки, мс. */
  timeoutMs: number;
  /** Повторов после первой попытки; повторяются сеть, таймаут и 5xx, но не 4xx. */
  retries?: number;
  /** Пауза перед повтором N (с нуля), мс; по умолчанию 300 · 2^N. */
  backoffMs?: (attempt: number) => number;
  headers?: Record<string, string>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const defaultBackoff = (n: number) => 300 * 2 ** n;

async function call(service: string, method: 'GET' | 'POST', url: string, body: unknown, o: CallOptions): Promise<unknown> {
  const retries = o.retries ?? 0;
  let last: UpstreamError | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep((o.backoffMs ?? defaultBackoff)(attempt - 1));
    try {
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json', ...o.headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(o.timeoutMs),
      });
      if (res.status >= 500) {
        last = new UpstreamError(service, res.status, `${service}: ${res.status}`);
        continue;
      }
      if (!res.ok) throw new UpstreamError(service, res.status, `${service}: ${res.status}`);
      return res.status === 204 ? null : await res.json();
    } catch (e) {
      if (e instanceof UpstreamError && e.status !== null && e.status < 500) throw e;
      last = e instanceof UpstreamError ? e : new UpstreamError(service, null, `${service}: ${String(e)}`);
      log('warn', 'upstream attempt failed', { service, attempt, error: last.message });
    }
  }
  throw last ?? new UpstreamError(service, null, `${service}: нет ответа`);
}

export const getJson = (service: string, url: string, o: CallOptions) => call(service, 'GET', url, undefined, o);
export const postJson = (service: string, url: string, body: unknown, o: CallOptions) => call(service, 'POST', url, body, o);
