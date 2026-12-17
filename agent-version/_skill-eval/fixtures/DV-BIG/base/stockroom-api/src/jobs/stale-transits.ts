import { config } from '../config.js';
import { inTx } from '../db.js';
import { log } from '../common/logger.js';
import * as transfers from '../transfers/transfers.repo.js';
import * as assets from '../assets/assets.repo.js';
import * as history from '../history/history.repo.js';
import { publishStatusChanged, statusChangedMessage, type StatusChangedMessage } from '../assets/asset-events.js';

/**
 * Перемещения в пути дольше STALE_TRANSIT_DAYS: перемещение — CANCELLED, единица IN_TRANSIT → LOST.
 * Каждое — своей транзакцией; сообщение — после фиксации.
 */
export async function markStaleTransits(): Promise<number> {
  const stale = await transfers.staleSince(config.staleTransitDays);
  let done = 0;
  for (const t of stale) {
    const m = await inTx(async (tx): Promise<StatusChangedMessage | null> => {
      const closed = await transfers.close(tx, t.id, 'CANCELLED');
      if (!closed) return null;
      const after = await assets.updateStatus(tx, t.asset_id, 'IN_TRANSIT', 'LOST', { warehouse_id: null });
      if (!after) return null;
      await history.append(tx, {
        assetId: t.asset_id,
        from: 'IN_TRANSIT',
        to: 'LOST',
        warehouseId: t.from_warehouse_id,
        actorId: null,
        note: `в пути дольше ${config.staleTransitDays} дней`,
      });
      return statusChangedMessage(after, 'IN_TRANSIT', 'LOST');
    });
    if (!m) continue;
    await publishStatusChanged(m);
    done++;
  }
  if (done) log('info', 'stale transits marked lost', { count: done });
  return done;
}
