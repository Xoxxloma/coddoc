const BUS_URL = process.env.BUS_URL ?? 'http://bus:8080';

/** Публикация в шину: тема и JSON-сообщение. Сбой шины не роняет запрос — пишем в лог. */
export async function publish(topic: string, payload: unknown): Promise<void> {
  try {
    const res = await fetch(`${BUS_URL}/topics/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) console.error(`bus ${topic}: ${res.status}`);
  } catch (e) {
    console.error(`bus ${topic}:`, e);
  }
}
