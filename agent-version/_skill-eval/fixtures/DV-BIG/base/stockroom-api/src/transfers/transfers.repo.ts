import { db, type Tx } from '../db.js';
import type { TransferStatus } from './transfers.schema.js';

export interface TransferRow {
  id: string;
  asset_id: string;
  from_warehouse_id: string;
  to_warehouse_id: string;
  status: TransferStatus;
  created_by: string;
  created_at: Date;
  completed_at: Date | null;
}

const COLUMNS = 'id, asset_id, from_warehouse_id, to_warehouse_id, status, created_by, created_at, completed_at';

export async function insert(tx: Tx, assetId: string, from: string, to: string, by: string): Promise<TransferRow> {
  const r = await tx.query<TransferRow>(
    `INSERT INTO transfers (asset_id, from_warehouse_id, to_warehouse_id, created_by) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [assetId, from, to, by],
  );
  const row = r.rows[0];
  if (!row) throw new Error('INSERT transfers не вернул строку');
  return row;
}

export async function findById(id: string, tx: Tx | typeof db = db): Promise<TransferRow | null> {
  const r = await tx.query<TransferRow>(`SELECT ${COLUMNS} FROM transfers WHERE id = $1`, [id]);
  return r.rows[0] ?? null;
}

/** Закрытие перемещения с условием на IN_TRANSIT; null — уже закрыто. */
export async function close(tx: Tx, id: string, status: Exclude<TransferStatus, 'IN_TRANSIT'>): Promise<TransferRow | null> {
  const r = await tx.query<TransferRow>(
    `UPDATE transfers SET status = $2, completed_at = now() WHERE id = $1 AND status = 'IN_TRANSIT' RETURNING ${COLUMNS}`,
    [id, status],
  );
  return r.rows[0] ?? null;
}

export async function list(status: TransferStatus | undefined, warehouseId: string | undefined, limit: number, offset: number): Promise<TransferRow[]> {
  const cond: string[] = [];
  const args: unknown[] = [];
  if (status) {
    args.push(status);
    cond.push(`status = $${args.length}`);
  }
  if (warehouseId) {
    args.push(warehouseId);
    cond.push(`(from_warehouse_id = $${args.length} OR to_warehouse_id = $${args.length})`);
  }
  args.push(limit, offset);
  const r = await db.query<TransferRow>(
    `SELECT ${COLUMNS} FROM transfers ${cond.length ? `WHERE ${cond.join(' AND ')}` : ''}
      ORDER BY created_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return r.rows;
}

/** Перемещения в пути дольше `days` дней — для задачи stale-transits. */
export async function staleSince(days: number): Promise<TransferRow[]> {
  const r = await db.query<TransferRow>(
    `SELECT ${COLUMNS} FROM transfers WHERE status = 'IN_TRANSIT' AND created_at < now() - make_interval(days => $1) ORDER BY created_at`,
    [days],
  );
  return r.rows;
}
