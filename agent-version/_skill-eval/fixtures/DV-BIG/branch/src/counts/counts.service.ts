import { HttpError } from '../common/errors.js';
import type { Caller } from '../common/auth.js';
import { inTx, isUniqueViolation } from '../db.js';
import { log } from '../common/logger.js';
import { pageOf, type PageOf } from '../common/pagination.js';
import * as repo from './counts.repo.js';
import * as assets from '../assets/assets.repo.js';
import * as history from '../history/history.repo.js';
import { canMoveCount, type CountStatus } from './count-status.js';
import type { DiscrepancyKind } from './discrepancy-kind.js';
import { publishStatusChanged, statusChangedMessage, type StatusChangedMessage } from '../assets/asset-events.js';
import { isKeeper, requireActiveWarehouse } from '../warehouses/warehouses.service.js';
import type { CountDto, CountListQuery, MarkBody, MarkDto, StartCountBody } from './counts.schema.js';

const notFound = () => new HttpError(404, 'COUNT_NOT_FOUND', 'Инвентаризация не найдена');

/** Журнал хода инвентаризации — для разбора жалоб кладовщиков. */
function traceCount(event: string, countId: string, fields: Record<string, unknown> = {}): void {
  log('info', `count ${event}`, { countId, ...fields });
}

async function toDto(c: repo.CountRow): Promise<CountDto> {
  const [expected, stats] = await Promise.all([
    c.expected_total ?? repo.inStockNow(c.warehouse_id),
    repo.markStats(c.id),
  ]);
  return {
    id: c.id,
    warehouseId: c.warehouse_id,
    status: c.status,
    note: c.note,
    startedBy: c.started_by,
    startedAt: c.started_at.toISOString(),
    submittedAt: c.submitted_at?.toISOString() ?? null,
    decidedBy: c.decided_by,
    decidedAt: c.decided_at?.toISOString() ?? null,
    expected,
    found: stats.found,
    discrepancies: stats.discrepancies,
    progressPercent: expected ? Math.min(100, Math.round((stats.found * 100) / expected)) : 0,
  };
}

function toMarkDto(m: repo.MarkRow): MarkDto {
  return {
    id: m.id,
    countId: m.count_id,
    assetTag: m.asset_tag,
    assetId: m.asset_id,
    discrepancyKind: m.discrepancy_kind,
    note: m.note,
    markedBy: m.marked_by,
    markedAt: m.marked_at.toISOString(),
  };
}

async function load(id: string): Promise<repo.CountRow> {
  const c = await repo.findById(id);
  if (!c) throw notFound();
  return c;
}

/** Кладовщик закреплён за складом инвентаризации; остальные роли проверены на ручке. */
async function assertKeeper(warehouseId: string, caller: Caller): Promise<void> {
  if (caller.role === 'storekeeper' && !(await isKeeper(warehouseId, caller.id))) {
    throw new HttpError(403, 'NOT_WAREHOUSE_KEEPER', 'Вы не закреплены за этим складом');
  }
}

function assertMove(c: repo.CountRow, to: CountStatus): void {
  if (!canMoveCount(c.status, to)) throw new HttpError(409, 'INVALID_STATUS', `Нельзя перевести инвентаризацию из ${c.status} в ${to}`);
}

export async function start(body: StartCountBody, caller: Caller): Promise<CountDto> {
  const w = await requireActiveWarehouse(body.warehouseId);
  await assertKeeper(w.id, caller);
  let c: repo.CountRow;
  try {
    c = await repo.insert(w.id, body.note ?? null, caller.id);
  } catch (e) {
    if (isUniqueViolation(e, 'inventory_counts_one_active_idx')) throw new HttpError(409, 'COUNT_ALREADY_ACTIVE', `На складе ${w.code} уже идёт инвентаризация`);
    throw e;
  }
  traceCount('started', c.id, { warehouseId: w.id, by: caller.id });
  return toDto(c);
}

export async function list(q: CountListQuery): Promise<PageOf<CountDto>> {
  const { rows, total } = await repo.list(q.warehouseId, q.status, q.limit, q.offset);
  return pageOf(await Promise.all(rows.map(toDto)), total, q);
}

export async function get(id: string): Promise<CountDto> {
  return toDto(await load(id));
}

/**
 * Отметка отсканированного номера. Повтор того же номера — прежняя отметка (`created: false`): сканер шлёт дубли.
 */
export async function mark(id: string, body: MarkBody, caller: Caller): Promise<{ mark: MarkDto; created: boolean }> {
  const c = await load(id);
  if (c.status !== 'OPEN') throw new HttpError(409, 'COUNT_NOT_OPEN', 'Инвентаризация не в работе');
  await assertKeeper(c.warehouse_id, caller);
  const existing = await repo.findMark(c.id, body.assetTag);
  if (existing) return { mark: toMarkDto(existing), created: false };

  const asset = await assets.findByTag(body.assetTag);
  let kind: DiscrepancyKind | null;
  if (!asset) kind = 'SURPLUS';
  else if (asset.warehouse_id === c.warehouse_id && asset.status === 'IN_STOCK') kind = null;
  else kind = 'MISPLACED';

  try {
    const m = await inTx(async (tx) => {
      const m = await repo.insertMark(tx, { countId: c.id, assetTag: body.assetTag, assetId: asset?.id ?? null, kind, note: body.note ?? null, by: caller.id });
      await repo.bumpTotals(tx, c.id, kind ? 0 : 1, kind ? 1 : 0);
      return m;
    });
    traceCount('marked', c.id, { assetTag: body.assetTag, kind });
    return { mark: toMarkDto(m), created: true };
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    const again = await repo.findMark(c.id, body.assetTag);
    if (!again) throw e;
    return { mark: toMarkDto(again), created: false };
  }
}

/** Отправка: OPEN → SUBMITTED; неотмеченные единицы склада — MISSING. */
export async function submit(id: string, caller: Caller): Promise<CountDto> {
  const c0 = await load(id);
  assertMove(c0, 'SUBMITTED');
  await assertKeeper(c0.warehouse_id, caller);
  const c = await inTx(async (tx) => {
    const c = await repo.updateStatus(tx, id, 'OPEN', 'SUBMITTED', { submitted_at: new Date() });
    if (!c) throw new HttpError(409, 'INVALID_STATUS', 'Статус инвентаризации уже изменился');
    const missing = await repo.insertMissing(tx, id, c.warehouse_id, caller.id);
    await repo.bumpTotals(tx, id, 0, missing);
    traceCount('submitted', id, { missing });
    return c;
  });
  return toDto(c);
}

/**
 * Утверждение: SUBMITTED → APPROVED. Недостача, всё ещё IN_STOCK на складе, → LOST; найденным — last_counted_at.
 * Сообщения о смене статуса — после фиксации, с countId.
 */
export async function approve(id: string, caller: Caller): Promise<CountDto> {
  const c0 = await load(id);
  assertMove(c0, 'APPROVED');
  const now = new Date();
  const { c, messages } = await inTx(async (tx) => {
    const expected = await repo.inStockNow(c0.warehouse_id, tx);
    const c = await repo.updateStatus(tx, id, 'SUBMITTED', 'APPROVED', { decided_by: caller.id, decided_at: now, expected_total: expected });
    if (!c) throw new HttpError(409, 'INVALID_STATUS', 'Статус инвентаризации уже изменился');
    const messages: StatusChangedMessage[] = [];
    for (const assetId of await repo.assetIdsByKind(tx, id, 'MISSING')) {
      const before = await assets.findById(assetId, tx);
      if (!before || before.status !== 'IN_STOCK' || before.warehouse_id !== c.warehouse_id) continue;
      const after = await assets.updateStatus(tx, assetId, 'IN_STOCK', 'LOST');
      if (!after) continue;
      await history.append(tx, { assetId, from: 'IN_STOCK', to: 'LOST', warehouseId: c.warehouse_id, actorId: caller.id, note: `недостача по инвентаризации ${id}` });
      messages.push(statusChangedMessage(after, 'IN_STOCK', 'LOST', id));
    }
    await assets.setLastCounted(tx, await repo.assetIdsByKind(tx, id, null), now);
    return { c, messages };
  });
  for (const m of messages) await publishStatusChanged(m);
  traceCount('approved', id, { lost: messages.length });
  return toDto(c);
}

/** На пересчёт: SUBMITTED → OPEN, недостача снимается. */
export async function recount(id: string, caller: Caller): Promise<CountDto> {
  const c0 = await load(id);
  assertMove(c0, 'OPEN');
  const c = await inTx(async (tx) => {
    const c = await repo.updateStatus(tx, id, 'SUBMITTED', 'OPEN');
    if (!c) throw new HttpError(409, 'INVALID_STATUS', 'Статус инвентаризации уже изменился');
    await repo.bumpTotals(tx, id, 0, -(await repo.deleteMissing(tx, id)));
    return c;
  });
  traceCount('recount', id, { by: caller.id });
  return toDto(c);
}

/** Отмена: отметки остаются. */
export async function cancel(id: string, caller: Caller): Promise<CountDto> {
  const c0 = await load(id);
  assertMove(c0, 'CANCELLED');
  await assertKeeper(c0.warehouse_id, caller);
  const c = await inTx(async (tx) => {
    const c = await repo.updateStatus(tx, id, c0.status, 'CANCELLED', { decided_by: caller.id, decided_at: new Date() });
    if (!c) throw new HttpError(409, 'INVALID_STATUS', 'Статус инвентаризации уже изменился');
    return c;
  });
  traceCount('cancelled', id, { by: caller.id });
  return toDto(c);
}
