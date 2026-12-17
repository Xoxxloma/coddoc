export const BOOKING_STATUSES = ['DRAFT', 'CONFIRMED', 'IN_USE', 'FINISHED', 'ON_HOLD'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Разрешённые переходы статуса брони. */
export const TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  DRAFT: ['CONFIRMED'],
  CONFIRMED: ['IN_USE', 'ON_HOLD'],
  IN_USE: ['FINISHED'],
  FINISHED: [],
  ON_HOLD: [],
};

export function canMove(from: BookingStatus, to: BookingStatus): boolean {
  return TRANSITIONS[from].includes(to);
}
