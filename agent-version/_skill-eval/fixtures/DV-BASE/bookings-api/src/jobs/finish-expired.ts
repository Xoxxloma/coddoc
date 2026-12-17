import * as repo from '../bookings/bookings.repo.js';
import { publishStatusChanged } from '../bookings/booking-events.js';

/** Раз в минуту: занятые брони с кончившимся слотом → FINISHED. */
export async function finishExpired(now = new Date()): Promise<void> {
  for (const b of await repo.findExpiredInUse(now)) {
    const after = await repo.updateStatus(b.id, 'IN_USE', 'FINISHED');
    if (!after) continue;
    await publishStatusChanged({ bookingId: after.id, from: 'IN_USE', to: 'FINISHED', changedAt: now.toISOString() });
  }
}

export function startFinishExpired(): void {
  setInterval(() => void finishExpired().catch((e) => console.error('finish-expired:', e)), 60_000);
}
