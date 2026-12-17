import { HttpError } from '../common/errors.js';
import type { Caller } from '../common/auth.js';
import { inTx } from '../db.js';
import * as repo from './assets.repo.js';
import * as history from '../history/history.repo.js';
import { canMove } from './asset-status.js';
import { publishStatusChanged, statusChangedMessage } from './asset-events.js';
import { toAssetDto } from './asset-dto.js';
import { postWriteOff } from '../integrations/accounting-client.js';
import type { AssetDto, WriteOffBody } from './assets.schema.js';

/**
 * Списание: IN_STOCK, IN_REPAIR или LOST → WRITTEN_OFF. После фиксации — сообщение о смене статуса и проводка
 * в бухгалтерию; сбой бухгалтерии списание не отменяет.
 */
export async function writeOff(id: string, body: WriteOffBody, caller: Caller): Promise<AssetDto> {
  const { before, after } = await inTx(async (tx) => {
    const before = await repo.findById(id, tx);
    if (!before) throw new HttpError(404, 'ASSET_NOT_FOUND', 'Единица не найдена');
    if (!canMove(before.status, 'WRITTEN_OFF')) throw new HttpError(409, 'INVALID_STATUS', `Нельзя списать единицу в статусе ${before.status}`);
    const after = await repo.updateStatus(tx, id, before.status, 'WRITTEN_OFF', {
      holder_id: null,
      written_off_at: new Date(),
      write_off_cause: body.writeOffCause,
    });
    if (!after) throw new HttpError(409, 'INVALID_STATUS', 'Статус единицы уже изменился');
    await history.append(tx, {
      assetId: id,
      from: before.status,
      to: 'WRITTEN_OFF',
      warehouseId: before.warehouse_id,
      actorId: caller.id,
      note: body.comment ?? null,
    });
    return { before, after };
  });
  await publishStatusChanged(statusChangedMessage(after, before.status, 'WRITTEN_OFF'));
  const posted = await postWriteOff({
    assetTag: after.asset_tag,
    writtenOffAt: (after.written_off_at ?? after.updated_at).toISOString(),
    cause: body.writeOffCause,
    comment: body.comment ?? null,
  });
  if (posted) await repo.setLedgerPosted(id);
  return toAssetDto(after);
}
