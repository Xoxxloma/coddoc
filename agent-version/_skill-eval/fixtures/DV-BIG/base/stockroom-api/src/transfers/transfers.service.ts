import { HttpError } from '../common/errors.js';
import type { Caller } from '../common/auth.js';
import { inTx, isUniqueViolation } from '../db.js';
import * as repo from './transfers.repo.js';
import * as assets from '../assets/assets.repo.js';
import * as history from '../history/history.repo.js';
import { canMove } from '../assets/asset-status.js';
import { publishStatusChanged, statusChangedMessage, type StatusChangedMessage } from '../assets/asset-events.js';
import { requireActiveWarehouse } from '../warehouses/warehouses.service.js';
import type { StartBatchBody, StartTransferBody, TransferDto, TransferListQuery } from './transfers.schema.js';

const notFound = () => new HttpError(404, 'TRANSFER_NOT_FOUND', 'Перемещение не найдено');

export function toDto(t: repo.TransferRow): TransferDto {
  return {
    id: t.id,
    assetId: t.asset_id,
    fromWarehouseId: t.from_warehouse_id,
    toWarehouseId: t.to_warehouse_id,
    status: t.status,
    createdBy: t.created_by,
    createdAt: t.created_at.toISOString(),
    completedAt: t.completed_at?.toISOString() ?? null,
  };
}

/** Отправка одной единицы: IN_STOCK → IN_TRANSIT, перемещение в статусе IN_TRANSIT. Сообщение — вызывающему. */
async function startOne(assetId: string, toWarehouseId: string, caller: Caller): Promise<{ t: repo.TransferRow; m: StatusChangedMessage }> {
  return inTx(async (tx) => {
    const before = await assets.findById(assetId, tx);
    if (!before) throw new HttpError(404, 'ASSET_NOT_FOUND', 'Единица не найдена');
    if (!canMove(before.status, 'IN_TRANSIT') || !before.warehouse_id) throw new HttpError(409, 'INVALID_STATUS', 'Переместить можно только единицу на складе');
    if (before.warehouse_id === toWarehouseId) throw new HttpError(409, 'SAME_WAREHOUSE', 'Единица уже на этом складе');
    let t: repo.TransferRow;
    try {
      t = await repo.insert(tx, assetId, before.warehouse_id, toWarehouseId, caller.id);
    } catch (e) {
      if (isUniqueViolation(e, 'transfers_one_active_idx')) throw new HttpError(409, 'TRANSFER_ACTIVE', 'Единица уже в пути');
      throw e;
    }
    const after = await assets.updateStatus(tx, assetId, before.status, 'IN_TRANSIT');
    if (!after) throw new HttpError(409, 'INVALID_STATUS', 'Статус единицы уже изменился');
    await history.append(tx, { assetId, from: before.status, to: 'IN_TRANSIT', warehouseId: before.warehouse_id, actorId: caller.id });
    return { t, m: statusChangedMessage(after, before.status, 'IN_TRANSIT') };
  });
}

export async function start(body: StartTransferBody, caller: Caller): Promise<TransferDto> {
  await requireActiveWarehouse(body.toWarehouseId);
  const { t, m } = await startOne(body.assetId, body.toWarehouseId, caller);
  await publishStatusChanged(m);
  return toDto(t);
}

/** Пакетная отправка (флаг `transfers-batch`): каждая единица — своей транзакцией; ошибки — по единице. */
export async function startBatch(body: StartBatchBody, caller: Caller) {
  await requireActiveWarehouse(body.toWarehouseId);
  const results: { assetId: string; transfer?: TransferDto; error?: string }[] = [];
  for (const assetId of body.assetIds) {
    try {
      const { t, m } = await startOne(assetId, body.toWarehouseId, caller);
      await publishStatusChanged(m);
      results.push({ assetId, transfer: toDto(t) });
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      results.push({ assetId, error: e.code });
    }
  }
  return { results };
}

/** Приёмка на складе назначения: перемещение COMPLETED, единица IN_TRANSIT → IN_STOCK на новом складе. */
export async function complete(id: string, caller: Caller): Promise<TransferDto> {
  const { t, m } = await inTx(async (tx) => {
    const t0 = await repo.findById(id, tx);
    if (!t0) throw notFound();
    const t = await repo.close(tx, id, 'COMPLETED');
    if (!t) throw new HttpError(409, 'TRANSFER_CLOSED', 'Перемещение уже закрыто');
    const after = await assets.updateStatus(tx, t.asset_id, 'IN_TRANSIT', 'IN_STOCK', { warehouse_id: t.to_warehouse_id });
    if (!after) throw new HttpError(409, 'INVALID_STATUS', 'Единица не в пути');
    await history.append(tx, { assetId: t.asset_id, from: 'IN_TRANSIT', to: 'IN_STOCK', warehouseId: t.to_warehouse_id, actorId: caller.id });
    return { t, m: statusChangedMessage(after, 'IN_TRANSIT', 'IN_STOCK') };
  });
  await publishStatusChanged(m);
  return toDto(t);
}

/** Отмена в пути: перемещение CANCELLED, единица IN_TRANSIT → IN_STOCK на складе отправки. */
export async function cancel(id: string, caller: Caller): Promise<TransferDto> {
  const { t, m } = await inTx(async (tx) => {
    const t = await repo.close(tx, id, 'CANCELLED');
    if (!t) throw (await repo.findById(id, tx)) ? new HttpError(409, 'TRANSFER_CLOSED', 'Перемещение уже закрыто') : notFound();
    const after = await assets.updateStatus(tx, t.asset_id, 'IN_TRANSIT', 'IN_STOCK', { warehouse_id: t.from_warehouse_id });
    if (!after) throw new HttpError(409, 'INVALID_STATUS', 'Единица не в пути');
    await history.append(tx, { assetId: t.asset_id, from: 'IN_TRANSIT', to: 'IN_STOCK', warehouseId: t.from_warehouse_id, actorId: caller.id, note: 'отмена перемещения' });
    return { t, m: statusChangedMessage(after, 'IN_TRANSIT', 'IN_STOCK') };
  });
  await publishStatusChanged(m);
  return toDto(t);
}

export async function list(q: TransferListQuery): Promise<TransferDto[]> {
  return (await repo.list(q.status, q.warehouseId, q.limit, q.offset)).map(toDto);
}

export async function get(id: string): Promise<TransferDto> {
  const t = await repo.findById(id);
  if (!t) throw notFound();
  return toDto(t);
}
