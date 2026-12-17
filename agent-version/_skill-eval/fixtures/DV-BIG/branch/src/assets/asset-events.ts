import { publish } from '../events/publisher.js';
import type { AssetStatus } from './asset-status.js';
import type { AssetRow } from './assets.repo.js';

export const STATUS_CHANGED_TOPIC = 'assets.status-changed';

/** Сообщение о смене статуса единицы; читают helpdesk-sync и notify-gw. */
export interface StatusChangedMessage {
  assetId: string;
  inventoryNumber: string;
  from: AssetStatus;
  to: AssetStatus;
  warehouseId: string | null;
  changedAt: string;
  /** Инвентаризация, по которой сменился статус; вне инвентаризации поля нет. */
  countId?: string;
}

/** Сборка сообщения по строке единицы после перехода — одна на все места публикации. */
export function statusChangedMessage(after: AssetRow, from: AssetStatus, to: AssetStatus, countId?: string): StatusChangedMessage {
  const m: StatusChangedMessage = {
    assetId: after.id,
    inventoryNumber: after.asset_tag,
    from,
    to,
    warehouseId: after.warehouse_id,
    changedAt: after.updated_at.toISOString(),
  };
  if (countId) m.countId = countId;
  return m;
}

export async function publishStatusChanged(m: StatusChangedMessage): Promise<void> {
  await publish(STATUS_CHANGED_TOPIC, m);
}
