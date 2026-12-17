import { config } from '../config.js';
import { log } from '../common/logger.js';

/**
 * Публикация в шину: тема и JSON-сообщение. Сбой шины не роняет запрос — пишем в лог.
 * Публикуется после фиксации транзакции: откат не порождает сообщений.
 */
export async function publish(topic: string, payload: unknown): Promise<void> {
  try {
    const res = await fetch(`${config.busUrl}/topics/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) log('error', 'bus publish failed', { topic, status: res.status });
  } catch (e) {
    log('error', 'bus publish failed', { topic, error: String(e) });
  }
}
