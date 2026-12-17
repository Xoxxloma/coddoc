import { db, type Tx } from '../db.js';
import type { AssetStatus } from './asset-status.js';
import type { AssetCategory } from './asset-category.js';

export interface AssetRow {
  id: string;
  asset_tag: string;
  category: AssetCategory;
  model: string;
  serial_no: string | null;
  status: AssetStatus;
  warehouse_id: string | null;
  holder_id: string | null;
  purchased_at: Date | null;
  purchase_price: string | null;
  repair_until: Date | null;
  repair_vendor: string | null;
  last_counted_at: Date | null;
  written_off_at: Date | null;
  write_off_cause: string | null;
  ledger_posted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = `id, asset_tag, category, model, serial_no, status, warehouse_id, holder_id, purchased_at, purchase_price,
  repair_until, repair_vendor, last_counted_at, written_off_at, write_off_cause, ledger_posted_at, created_at, updated_at`;

export interface AssetFilter {
  warehouseId?: string;
  status?: AssetStatus;
  category?: AssetCategory;
  holderId?: string;
  q?: string;
}

function where(f: AssetFilter): { sql: string; args: unknown[] } {
  const cond: string[] = [];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    args.push(v);
    cond.push(sql.replace('?', `$${args.length}`));
  };
  if (f.warehouseId) add('warehouse_id = ?', f.warehouseId);
  if (f.status) add('status = ?', f.status);
  if (f.category) add('category = ?', f.category);
  if (f.holderId) add('holder_id = ?', f.holderId);
  if (f.q) {
    args.push(`%${f.q}%`);
    const n = `$${args.length}`;
    cond.push(`(asset_tag ILIKE ${n} OR model ILIKE ${n} OR serial_no ILIKE ${n})`);
  }
  return { sql: cond.length ? `WHERE ${cond.join(' AND ')}` : '', args };
}

export async function findById(id: string, tx: Tx | typeof db = db): Promise<AssetRow | null> {
  const r = await tx.query<AssetRow>(`SELECT ${COLUMNS} FROM assets WHERE id = $1`, [id]);
  return r.rows[0] ?? null;
}

export async function findByTag(tag: string, tx: Tx | typeof db = db): Promise<AssetRow | null> {
  const r = await tx.query<AssetRow>(`SELECT ${COLUMNS} FROM assets WHERE asset_tag = $1`, [tag]);
  return r.rows[0] ?? null;
}

export async function list(f: AssetFilter, limit: number, offset: number): Promise<{ rows: AssetRow[]; total: number }> {
  const w = where(f);
  const rows = await db.query<AssetRow>(
    `SELECT ${COLUMNS} FROM assets ${w.sql} ORDER BY asset_tag LIMIT $${w.args.length + 1} OFFSET $${w.args.length + 2}`,
    [...w.args, limit, offset],
  );
  const total = await db.query<{ n: string }>(`SELECT count(*) AS n FROM assets ${w.sql}`, w.args);
  return { rows: rows.rows, total: Number(total.rows[0]?.n ?? 0) };
}

export interface NewAsset {
  assetTag: string;
  category: AssetCategory;
  model: string;
  serialNo: string | null;
  warehouseId: string;
  purchasedAt: string | null;
  purchasePrice: number | null;
}

export async function insert(a: NewAsset): Promise<AssetRow> {
  const r = await db.query<AssetRow>(
    `INSERT INTO assets (asset_tag, category, model, serial_no, warehouse_id, purchased_at, purchase_price)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNS}`,
    [a.assetTag, a.category, a.model, a.serialNo, a.warehouseId, a.purchasedAt, a.purchasePrice],
  );
  const row = r.rows[0];
  if (!row) throw new Error('INSERT assets не вернул строку');
  return row;
}

/** Колонки, которые меняются вместе со статусом. */
export interface StatusPatch {
  holder_id?: string | null;
  warehouse_id?: string | null;
  repair_until?: Date | null;
  repair_vendor?: string | null;
  written_off_at?: Date | null;
  write_off_cause?: string | null;
}

/**
 * Смена статуса с условием на прежний статус (оптимистично): вернёт null, если статус уже другой.
 * `patch` — остальные колонки: holder_id, warehouse_id, repair_until, repair_vendor, written_off_at, write_off_cause.
 */
export async function updateStatus(
  tx: Tx,
  id: string,
  from: AssetStatus,
  to: AssetStatus,
  patch: StatusPatch = {},
): Promise<AssetRow | null> {
  const sets = ['status = $3', 'updated_at = now()'];
  const args: unknown[] = [id, from, to];
  for (const [col, v] of Object.entries(patch)) {
    args.push(v);
    sets.push(`${col} = $${args.length}`);
  }
  const r = await tx.query<AssetRow>(`UPDATE assets SET ${sets.join(', ')} WHERE id = $1 AND status = $2 RETURNING ${COLUMNS}`, args);
  return r.rows[0] ?? null;
}

/** Дата последней инвентаризации — найденным без расхождения при утверждении. */
export async function setLastCounted(tx: Tx, ids: string[], at: Date): Promise<void> {
  if (!ids.length) return;
  await tx.query('UPDATE assets SET last_counted_at = $2 WHERE id = ANY($1::uuid[])', [ids, at]);
}

/** Бухгалтерия приняла проводку списания. */
export async function setLedgerPosted(id: string): Promise<void> {
  await db.query('UPDATE assets SET ledger_posted_at = now() WHERE id = $1', [id]);
}
