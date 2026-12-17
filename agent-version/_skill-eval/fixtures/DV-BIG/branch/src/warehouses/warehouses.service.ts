import { HttpError } from '../common/errors.js';
import { isUniqueViolation } from '../db.js';
import * as repo from './warehouses.repo.js';
import type { CreateWarehouseBody, UpdateWarehouseBody, WarehouseDto } from './warehouses.schema.js';

async function fetchWarehouseOrFail(id: string): Promise<repo.WarehouseRow> {
  const w = await repo.findById(id);
  if (!w) throw new HttpError(404, 'WAREHOUSE_NOT_FOUND', 'Склад не найден');
  return w;
}

async function toDto(w: repo.WarehouseRow): Promise<WarehouseDto> {
  const [keepers, stock] = await Promise.all([repo.keepers(w.id), repo.stockByStatus(w.id)]);
  return { id: w.id, code: w.code, title: w.title, address: w.address, isActive: w.is_active, keepers, stock };
}

/** Склад есть и не закрыт; иначе 404 или 409 WAREHOUSE_INACTIVE. */
export async function requireActiveWarehouse(id: string): Promise<repo.WarehouseRow> {
  const w = await fetchWarehouseOrFail(id);
  if (!w.is_active) throw new HttpError(409, 'WAREHOUSE_INACTIVE', `Склад ${w.code} закрыт`);
  return w;
}

/** Кладовщик закреплён за складом. */
export async function isKeeper(warehouseId: string, userId: string): Promise<boolean> {
  return (await repo.keepers(warehouseId)).includes(userId);
}

export async function list(activeOnly: boolean): Promise<WarehouseDto[]> {
  return Promise.all((await repo.list(activeOnly)).map(toDto));
}

export async function get(id: string): Promise<WarehouseDto> {
  return toDto(await fetchWarehouseOrFail(id));
}

export async function create(body: CreateWarehouseBody): Promise<WarehouseDto> {
  try {
    return toDto(await repo.insert(body.code, body.title, body.address));
  } catch (e) {
    if (isUniqueViolation(e, 'warehouses_code_key')) throw new HttpError(409, 'WAREHOUSE_CODE_TAKEN', `Код ${body.code} уже занят`);
    throw e;
  }
}

export async function update(id: string, body: UpdateWarehouseBody): Promise<WarehouseDto> {
  await fetchWarehouseOrFail(id);
  if (body.isActive === false) {
    const stock = await repo.stockByStatus(id);
    const onShelf = Object.values(stock).reduce((a, b) => a + b, 0);
    if (onShelf > 0) throw new HttpError(409, 'WAREHOUSE_NOT_EMPTY', `На складе ${onShelf} единиц — закрыть нельзя`);
  }
  const row = await repo.update(id, { title: body.title, address: body.address, is_active: body.isActive });
  if (!row) throw new HttpError(404, 'WAREHOUSE_NOT_FOUND', 'Склад не найден');
  return toDto(row);
}

export async function addKeeper(id: string, userId: string): Promise<WarehouseDto> {
  await requireActiveWarehouse(id);
  await repo.addKeeper(id, userId);
  return get(id);
}

export async function removeKeeper(id: string, userId: string): Promise<WarehouseDto> {
  await fetchWarehouseOrFail(id);
  await repo.removeKeeper(id, userId);
  return get(id);
}
