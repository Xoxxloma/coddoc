import { db, type Tx } from '../db.js';
import type { CountStatus } from './count-status.js';
import type { DiscrepancyKind } from './discrepancy-kind.js';

export interface CountRow {
  id: string;
  warehouse_id: string;
  status: CountStatus;
  note: string | null;
  started_by: string;
  started_at: Date;
  submitted_at: Date | null;
  decided_by: string | null;
  decided_at: Date | null;
  expected_total: number | null;
}

export interface MarkRow {
  id: string;
  count_id: string;
  asset_tag: string;
  asset_id: string | null;
  discrepancy_kind: DiscrepancyKind | null;
  note: string | null;
  marked_by: string;
  marked_at: Date;
}

const COUNT_COLUMNS = 'id, warehouse_id, status, note, started_by, started_at, submitted_at, decided_by, decided_at, expected_total';
const MARK_COLUMNS = 'id, count_id, asset_tag, asset_id, discrepancy_kind, note, marked_by, marked_at';

export async function insert(warehouseId: string, note: string | null, by: string): Promise<CountRow> {
  const r = await db.query<CountRow>(
    `INSERT INTO inventory_counts (warehouse_id, note, started_by) VALUES ($1, $2, $3) RETURNING ${COUNT_COLUMNS}`,
    [warehouseId, note, by],
  );
  const row = r.rows[0];
  if (!row) throw new Error('INSERT inventory_counts не вернул строку');
  return row;
}

export async function findById(id: string, tx: Tx | typeof db = db): Promise<CountRow | null> {
  const r = await tx.query<CountRow>(`SELECT ${COUNT_COLUMNS} FROM inventory_counts WHERE id = $1`, [id]);
  return r.rows[0] ?? null;
}

export async function list(warehouseId: string | undefined, status: CountStatus | undefined, limit: number, offset: number) {
  const cond: string[] = [];
  const args: unknown[] = [];
  if (warehouseId) {
    args.push(warehouseId);
    cond.push(`warehouse_id = $${args.length}`);
  }
  if (status) {
    args.push(status);
    cond.push(`status = $${args.length}`);
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  const rows = await db.query<CountRow>(
    `SELECT ${COUNT_COLUMNS} FROM inventory_counts ${where} ORDER BY started_at DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
    [...args, limit, offset],
  );
  const total = await db.query<{ n: string }>(`SELECT count(*) AS n FROM inventory_counts ${where}`, args);
  return { rows: rows.rows, total: Number(total.rows[0]?.n ?? 0) };
}

export interface CountPatch {
  submitted_at?: Date;
  decided_by?: string;
  decided_at?: Date;
  expected_total?: number;
}

/** Смена статуса с условием на прежний; null — статус уже другой. */
export async function updateStatus(tx: Tx, id: string, from: CountStatus, to: CountStatus, patch: CountPatch = {}): Promise<CountRow | null> {
  const sets = ['status = $3'];
  const args: unknown[] = [id, from, to];
  for (const [col, v] of Object.entries(patch)) {
    args.push(v);
    sets.push(`${col} = $${args.length}`);
  }
  const r = await tx.query<CountRow>(
    `UPDATE inventory_counts SET ${sets.join(', ')} WHERE id = $1 AND status = $2 RETURNING ${COUNT_COLUMNS}`,
    args,
  );
  return r.rows[0] ?? null;
}

export async function findMark(countId: string, assetTag: string): Promise<MarkRow | null> {
  const r = await db.query<MarkRow>(`SELECT ${MARK_COLUMNS} FROM inventory_count_marks WHERE count_id = $1 AND asset_tag = $2`, [countId, assetTag]);
  return r.rows[0] ?? null;
}

export interface NewMark {
  countId: string;
  assetTag: string;
  assetId: string | null;
  kind: DiscrepancyKind | null;
  note: string | null;
  by: string;
}

export async function insertMark(tx: Tx, m: NewMark): Promise<MarkRow> {
  const r = await tx.query<MarkRow>(
    `INSERT INTO inventory_count_marks (count_id, asset_tag, asset_id, discrepancy_kind, note, marked_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${MARK_COLUMNS}`,
    [m.countId, m.assetTag, m.assetId, m.kind, m.note, m.by],
  );
  const row = r.rows[0];
  if (!row) throw new Error('INSERT inventory_count_marks не вернул строку');
  return row;
}

/** Отметки MISSING для единиц склада в IN_STOCK без отметки. */
export async function insertMissing(tx: Tx, countId: string, warehouseId: string, by: string): Promise<number> {
  const r = await tx.query(
    `INSERT INTO inventory_count_marks (count_id, asset_tag, asset_id, discrepancy_kind, marked_by)
     SELECT $1, a.asset_tag, a.id, 'MISSING', $3
       FROM assets a
      WHERE a.warehouse_id = $2 AND a.status = 'IN_STOCK'
        AND NOT EXISTS (SELECT 1 FROM inventory_count_marks m WHERE m.count_id = $1 AND m.asset_tag = a.asset_tag)`,
    [countId, warehouseId, by],
  );
  return r.rowCount ?? 0;
}

export async function deleteMissing(tx: Tx, countId: string): Promise<number> {
  const r = await tx.query(`DELETE FROM inventory_count_marks WHERE count_id = $1 AND discrepancy_kind = 'MISSING'`, [countId]);
  return r.rowCount ?? 0;
}

/** Счётчики отметок (count_mark_totals) — в той же транзакции, что и отметки. */
export async function bumpTotals(tx: Tx, countId: string, found: number, discrepancies: number): Promise<void> {
  await tx.query(
    `INSERT INTO count_mark_totals (count_id, found, discrepancies) VALUES ($1, $2, $3)
     ON CONFLICT (count_id) DO UPDATE SET found = count_mark_totals.found + $2, discrepancies = count_mark_totals.discrepancies + $3`,
    [countId, found, discrepancies],
  );
}

/** asset_id отметок по виду: null — найденные без расхождения. */
export async function assetIdsByKind(tx: Tx, countId: string, kind: DiscrepancyKind | null): Promise<string[]> {
  const r = await tx.query<{ asset_id: string }>(
    `SELECT asset_id FROM inventory_count_marks
      WHERE count_id = $1 AND asset_id IS NOT NULL AND discrepancy_kind IS NOT DISTINCT FROM $2`,
    [countId, kind],
  );
  return r.rows.map((x) => x.asset_id);
}

/** Найдено (без расхождения) и расхождений — из count_mark_totals. */
export async function markStats(countId: string): Promise<{ found: number; discrepancies: number }> {
  const r = await db.query<{ found: number; discrepancies: number }>('SELECT found, discrepancies FROM count_mark_totals WHERE count_id = $1', [countId]);
  return { found: r.rows[0]?.found ?? 0, discrepancies: r.rows[0]?.discrepancies ?? 0 };
}

/** Единиц склада в IN_STOCK сейчас. */
export async function inStockNow(warehouseId: string, tx: Tx | typeof db = db): Promise<number> {
  const r = await tx.query<{ n: string }>(`SELECT count(*) AS n FROM assets WHERE warehouse_id = $1 AND status = 'IN_STOCK'`, [warehouseId]);
  return Number(r.rows[0]?.n ?? 0);
}

/** Открытая инвентаризация склада, если есть. */
export async function openForWarehouse(warehouseId: string): Promise<CountRow | null> {
  const r = await db.query<CountRow>(`SELECT ${COUNT_COLUMNS} FROM inventory_counts WHERE warehouse_id = $1 AND status = 'OPEN'`, [warehouseId]);
  return r.rows[0] ?? null;
}
