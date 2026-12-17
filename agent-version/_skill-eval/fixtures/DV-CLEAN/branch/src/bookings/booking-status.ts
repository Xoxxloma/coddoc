export const BOOKING_STATUSES = ['DRAFT', 'CONFIRMED', 'IN_USE', 'FINISHED', 'CANCELLED'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Разрешённые переходы статуса брони. */
export const TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  DRAFT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['IN_USE', 'CANCELLED'],
  IN_USE: ['FINISHED'],
  FINISHED: [],
  CANCELLED: [],
};

export function canMove(from: BookingStatus, to: BookingStatus): boolean {
  return TRANSITIONS[from].includes(to);
}
