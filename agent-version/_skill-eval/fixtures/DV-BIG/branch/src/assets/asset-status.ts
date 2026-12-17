/** Статусы единицы оборудования и разрешённые переходы. */
export const ASSET_STATUSES = ['IN_STOCK', 'ISSUED', 'IN_TRANSIT', 'IN_REPAIR', 'LOST', 'WRITTEN_OFF'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

const TRANSITIONS: Record<AssetStatus, readonly AssetStatus[]> = {
  IN_STOCK: ['ISSUED', 'IN_TRANSIT', 'IN_REPAIR', 'LOST', 'WRITTEN_OFF'],
  ISSUED: ['IN_STOCK', 'LOST'],
  IN_TRANSIT: ['IN_STOCK', 'LOST'],
  IN_REPAIR: ['IN_STOCK', 'WRITTEN_OFF'],
  LOST: ['IN_STOCK', 'WRITTEN_OFF'],
  WRITTEN_OFF: [],
};

export function canMove(from: AssetStatus, to: AssetStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Статусы, в которых единица числится на складе (`warehouse_id` задан). */
export const ON_SHELF: readonly AssetStatus[] = ['IN_STOCK', 'IN_REPAIR'];
