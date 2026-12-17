import { HttpError } from '../common/errors.js';
import type { Caller } from '../common/auth.js';
import { inTx, isUniqueViolation, type Tx } from '../db.js';
import { pageOf, type PageOf } from '../common/pagination.js';
import { log } from '../common/logger.js';
import * as repo from './assets.repo.js';
import * as history from '../history/history.repo.js';
import { canMove, type AssetStatus } from './asset-status.js';
import { publishStatusChanged, statusChangedMessage } from './asset-events.js';
import { toAssetDto } from './asset-dto.js';
import { activeEmployee } from '../integrations/hr-client.js';
import { requireActiveWarehouse } from '../warehouses/warehouses.service.js';
import type { AcceptBody, AssetDto, AssetListQuery, CreateAssetBody, IssueBody, NoteBody, RepairBody } from './assets.schema.js';

export const notFound = () => new HttpError(404, 'ASSET_NOT_FOUND', 'Единица не найдена');

/** Сотрудник видит только выданное ему; остальные роли — всё. */
function visible(a: repo.AssetRow, caller: Caller): boolean {
  return caller.role !== 'employee' || a.holder_id === caller.id;
}

interface Moved {
  before: repo.AssetRow;
  after: repo.AssetRow;
}

/**
 * Переход статуса в транзакции: строка под условием на прежний статус, запись истории.
 * Сообщение о смене статуса — после фиксации, его шлёт вызывающий метод.
 */
async function move(
  id: string,
  caller: Caller,
  to: AssetStatus,
  patch: repo.StatusPatch = {},
  note?: string,
  guard?: (a: repo.AssetRow) => void,
): Promise<Moved> {
  return inTx(async (tx: Tx) => {
    const before = await repo.findById(id, tx);
    if (!before) throw notFound();
    if (!canMove(before.status, to)) throw new HttpError(409, 'INVALID_STATUS', `Нельзя перевести единицу из ${before.status} в ${to}`);
    guard?.(before);
    const after = await repo.updateStatus(tx, id, before.status, to, patch);
    if (!after) throw new HttpError(409, 'INVALID_STATUS', 'Статус единицы уже изменился');
    await history.append(tx, {
      assetId: id,
      from: before.status,
      to,
      warehouseId: after.warehouse_id ?? before.warehouse_id,
      actorId: caller.id,
      note: note ?? null,
    });
    return { before, after };
  });
}

export async function list(q: AssetListQuery, caller: Caller): Promise<PageOf<AssetDto>> {
  const filter: repo.AssetFilter = { warehouseId: q.warehouseId, status: q.status, category: q.category, holderId: q.holderId, q: q.q };
  if (caller.role === 'employee') filter.holderId = caller.id;
  const { rows, total } = await repo.list(filter, q.limit, q.offset);
  return pageOf(rows.map(toAssetDto), total, q);
}

export async function get(id: string, caller: Caller): Promise<AssetDto> {
  const a = await repo.findById(id);
  if (!a || !visible(a, caller)) throw notFound();
  return toAssetDto(a);
}

export async function create(body: CreateAssetBody, caller: Caller): Promise<AssetDto> {
  await requireActiveWarehouse(body.warehouseId);
  try {
    const row = await repo.insert(body);
    log('info', 'asset created', { assetId: row.id, by: caller.id });
    return toAssetDto(row);
  } catch (e) {
    if (isUniqueViolation(e, 'assets_asset_tag_key')) throw new HttpError(409, 'ASSET_TAG_TAKEN', `Номер ${body.assetTag} уже занят`);
    throw e;
  }
}

/** Выдача сотруднику: IN_STOCK → ISSUED; сотрудник должен быть в справочнике и не уволен. */
export async function issue(id: string, body: IssueBody, caller: Caller): Promise<AssetDto> {
  await activeEmployee(body.holderId);
  const { before, after } = await move(id, caller, 'ISSUED', { holder_id: body.holderId, warehouse_id: null }, body.note);
  await publishStatusChanged(statusChangedMessage(after, before.status, after.status));
  return toAssetDto(after);
}

/** Приём на склад от сотрудника: ISSUED → IN_STOCK. */
export async function accept(id: string, body: AcceptBody, caller: Caller): Promise<AssetDto> {
  await requireActiveWarehouse(body.warehouseId);
  const { before, after } = await move(id, caller, 'IN_STOCK', { holder_id: null, warehouse_id: body.warehouseId }, body.note, (a) => {
    if (a.status !== 'ISSUED') throw new HttpError(409, 'INVALID_STATUS', 'Принять можно только выданную единицу');
  });
  await publishStatusChanged(statusChangedMessage(after, before.status, after.status));
  return toAssetDto(after);
}

/** Отправка в ремонт: IN_STOCK → IN_REPAIR; единица числится за прежним складом. */
export async function sendToRepair(id: string, body: RepairBody, caller: Caller): Promise<AssetDto> {
  const { before, after } = await move(
    id,
    caller,
    'IN_REPAIR',
    { repair_vendor: body.vendor, repair_until: new Date(body.until) },
    body.note,
  );
  await publishStatusChanged(statusChangedMessage(after, before.status, after.status));
  return toAssetDto(after);
}

/** Из ремонта: IN_REPAIR → IN_STOCK. */
export async function finishRepair(id: string, body: NoteBody, caller: Caller): Promise<AssetDto> {
  const { before, after } = await move(id, caller, 'IN_STOCK', { repair_vendor: null, repair_until: null }, body.note, (a) => {
    if (a.status !== 'IN_REPAIR') throw new HttpError(409, 'INVALID_STATUS', 'Единица не в ремонте');
  });
  await publishStatusChanged(statusChangedMessage(after, before.status, after.status));
  return toAssetDto(after);
}

/** Отметка утери вручную: IN_STOCK или ISSUED → LOST; выданная снимается с сотрудника. */
export async function markLost(id: string, body: NoteBody, caller: Caller): Promise<AssetDto> {
  const { before, after } = await move(id, caller, 'LOST', { holder_id: null }, body.note);
  await publishStatusChanged(statusChangedMessage(after, before.status, after.status));
  return toAssetDto(after);
}

/** Нашлась: LOST → IN_STOCK на указанный склад. */
export async function restore(id: string, body: AcceptBody, caller: Caller): Promise<AssetDto> {
  await requireActiveWarehouse(body.warehouseId);
  const { before, after } = await move(id, caller, 'IN_STOCK', { warehouse_id: body.warehouseId }, body.note, (a) => {
    if (a.status !== 'LOST') throw new HttpError(409, 'INVALID_STATUS', 'Единица не отмечена утерянной');
  });
  await publishStatusChanged(statusChangedMessage(after, before.status, after.status));
  return toAssetDto(after);
}
