import type { AssetRow } from './assets.repo.js';
import type { AssetDto } from './assets.schema.js';
import { isWriteOffCause } from './write-off-cause.js';

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Строка БД → ответ API. Цена закупки наружу не отдаётся: её видит только бухгалтерия. */
export function toAssetDto(a: AssetRow): AssetDto {
  return {
    id: a.id,
    assetTag: a.asset_tag,
    category: a.category,
    model: a.model,
    serialNo: a.serial_no,
    status: a.status,
    warehouseId: a.warehouse_id,
    holderId: a.holder_id,
    purchasedAt: day(a.purchased_at),
    repairUntil: day(a.repair_until),
    repairVendor: a.repair_vendor,
    lastCountedAt: a.last_counted_at?.toISOString() ?? null,
    writtenOffAt: a.written_off_at?.toISOString() ?? null,
    writeOffCause: isWriteOffCause(a.write_off_cause) ? a.write_off_cause : null,
    createdAt: a.created_at.toISOString(),
    updatedAt: a.updated_at.toISOString(),
  };
}
