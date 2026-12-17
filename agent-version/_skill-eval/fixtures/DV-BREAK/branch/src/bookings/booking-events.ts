import { publish } from '../events/publisher.js';
import type { BookingStatus } from './booking-status.js';
import type { BookingRow } from './bookings.repo.js';

export const STATUS_CHANGED_TOPIC = 'bookings.status-changed';

/** Сообщение о смене статуса брони; читает calendar-sync. */
export interface StatusChangedEvent {
  bookingId: string;
  from: BookingStatus;
  to: BookingStatus;
  updatedAt: string;
}

export async function publishStatusChanged(e: StatusChangedEvent): Promise<void> {
  await publish(STATUS_CHANGED_TOPIC, e);
}

/** Смена статуса по строкам брони до и после перехода. */
export async function emitStatusChanged(before: BookingRow, after: BookingRow): Promise<void> {
  await publishStatusChanged({ bookingId: after.id, from: before.status, to: after.status, updatedAt: new Date().toISOString() });
}
