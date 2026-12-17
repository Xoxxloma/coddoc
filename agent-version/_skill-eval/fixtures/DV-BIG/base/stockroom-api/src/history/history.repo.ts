import { db, type Tx } from '../db.js';
import type { AssetStatus } from '../assets/asset-status.js';

export interface HistoryRow {
  id: string;
  asset_id: string;
  from_status: AssetStatus;
  to_status: AssetStatus;
  warehouse_id: string | null;
  actor_id: string | null;
  note: string | null;
  at: Date;
}

export interface HistoryEntry {
  assetId: string;
  from: AssetStatus;
  to: AssetStatus;
  warehouseId: string | null;
  actorId: string | null;
  note?: string | null;
}

/** Запись истории — в той же транзакции, что и смена статуса. */
export async function append(tx: Tx, e: HistoryEntry): Promise<void> {
  await tx.query(
    `INSERT INTO asset_history (asset_id, from_status, to_status, warehouse_id, actor_id, note) VALUES ($1, $2, $3, $4, $5, $6)`,
    [e.assetId, e.from, e.to, e.warehouseId, e.actorId, e.note ?? null],
  );
}

export async function byAsset(assetId: string, limit: number, offset: number): Promise<HistoryRow[]> {
  const r = await db.query<HistoryRow>(
    `SELECT id, asset_id, from_status, to_status, warehouse_id, actor_id, note, at
       FROM asset_history WHERE asset_id = $1 ORDER BY at DESC, id DESC LIMIT $2 OFFSET $3`,
    [assetId, limit, offset],
  );
  return r.rows;
}
