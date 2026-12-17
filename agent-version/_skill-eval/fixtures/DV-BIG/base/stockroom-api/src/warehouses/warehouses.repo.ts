import { db } from '../db.js';

export interface WarehouseRow {
  id: string;
  code: string;
  title: string;
  address: string;
  is_active: boolean;
  created_at: Date;
}

const COLUMNS = 'id, code, title, address, is_active, created_at';

export async function findById(id: string): Promise<WarehouseRow | null> {
  const r = await db.query<WarehouseRow>(`SELECT ${COLUMNS} FROM warehouses WHERE id = $1`, [id]);
  return r.rows[0] ?? null;
}

export async function list(activeOnly: boolean): Promise<WarehouseRow[]> {
  const r = await db.query<WarehouseRow>(`SELECT ${COLUMNS} FROM warehouses ${activeOnly ? 'WHERE is_active' : ''} ORDER BY code`);
  return r.rows;
}

export async function insert(code: string, title: string, address: string): Promise<WarehouseRow> {
  const r = await db.query<WarehouseRow>(
    `INSERT INTO warehouses (code, title, address) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
    [code, title, address],
  );
  const row = r.rows[0];
  if (!row) throw new Error('INSERT warehouses не вернул строку');
  return row;
}

export async function update(id: string, patch: { title?: string; address?: string; is_active?: boolean }): Promise<WarehouseRow | null> {
  const sets: string[] = [];
  const args: unknown[] = [id];
  for (const [col, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    args.push(v);
    sets.push(`${col} = $${args.length}`);
  }
  const r = await db.query<WarehouseRow>(`UPDATE warehouses SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`, args);
  return r.rows[0] ?? null;
}

export async function keepers(warehouseId: string): Promise<string[]> {
  const r = await db.query<{ user_id: string }>('SELECT user_id FROM warehouse_keepers WHERE warehouse_id = $1 ORDER BY user_id', [warehouseId]);
  return r.rows.map((x) => x.user_id);
}

export async function addKeeper(warehouseId: string, userId: string): Promise<void> {
  await db.query('INSERT INTO warehouse_keepers (warehouse_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [warehouseId, userId]);
}

export async function removeKeeper(warehouseId: string, userId: string): Promise<void> {
  await db.query('DELETE FROM warehouse_keepers WHERE warehouse_id = $1 AND user_id = $2', [warehouseId, userId]);
}

/** Число единиц на складе по статусам. */
export async function stockByStatus(warehouseId: string): Promise<Record<string, number>> {
  const r = await db.query<{ status: string; n: string }>(
    'SELECT status, count(*) AS n FROM assets WHERE warehouse_id = $1 GROUP BY status',
    [warehouseId],
  );
  return Object.fromEntries(r.rows.map((x) => [x.status, Number(x.n)]));
}
