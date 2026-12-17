/** Статусы инвентаризации и переходы между ними. */
export const COUNT_STATUSES = ['OPEN', 'SUBMITTED', 'APPROVED', 'CANCELLED'] as const;
export type CountStatus = (typeof COUNT_STATUSES)[number];

const TRANSITIONS: Record<CountStatus, readonly CountStatus[]> = {
  OPEN: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['APPROVED', 'OPEN'],
  APPROVED: [],
  CANCELLED: [],
};

export function canMoveCount(from: CountStatus, to: CountStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Активная инвентаризация — не больше одной на склад (inventory_counts_one_active_idx). */
export const ACTIVE: readonly CountStatus[] = ['OPEN', 'SUBMITTED'];
