import { HttpError } from '../common/errors.js';
import type { Caller } from '../common/auth.js';
import * as repo from './bookings.repo.js';
import { canMove, type BookingStatus } from './booking-status.js';
import { publishStatusChanged } from './booking-events.js';
import type { BookingDto, CreateBookingBody, FeedbackBody, ListQuery } from './bookings.schema.js';

export function toDto(b: repo.BookingRow): BookingDto {
  return {
    id: b.id,
    employeeId: b.employee_id,
    roomId: b.room_id,
    status: b.status,
    seats: b.seats,
    slotStart: b.slot_start.toISOString(),
    slotEnd: b.slot_end.toISOString(),
    createdAt: b.created_at.toISOString(),
    confirmedAt: b.confirmed_at?.toISOString() ?? null,
    checkedInAt: b.checked_in_at?.toISOString() ?? null,
    feedbackRating: b.feedback_rating,
  };
}

async function load(id: string, caller: Caller): Promise<repo.BookingRow> {
  const b = await repo.findById(id);
  if (!b || (caller.role === 'employee' && b.employee_id !== caller.id)) throw new HttpError(404, 'BOOKING_NOT_FOUND', 'Бронь не найдена');
  return b;
}

/** Переход статуса: проверка по TRANSITIONS, затем UPDATE с условием на прежний статус. */
async function move(id: string, caller: Caller, to: BookingStatus, patch: Record<string, unknown> = {}) {
  const before = await load(id, caller);
  if (!canMove(before.status, to)) throw new HttpError(409, 'INVALID_STATUS', `Нельзя перевести бронь из ${before.status} в ${to}`);
  const after = await repo.updateStatus(id, before.status, to, patch);
  if (!after) throw new HttpError(409, 'INVALID_STATUS', 'Статус брони уже изменился');
  return { before, after };
}

export async function create(body: CreateBookingBody, caller: Caller): Promise<BookingDto> {
  return toDto(await repo.insert(caller.id, body));
}

export async function get(id: string, caller: Caller): Promise<BookingDto> {
  return toDto(await load(id, caller));
}

export async function list(q: ListQuery, caller: Caller): Promise<BookingDto[]> {
  const rows = await repo.list(caller.role === 'employee' ? caller.id : null, q.limit, q.offset);
  return rows.map(toDto);
}

export async function confirm(id: string, caller: Caller): Promise<BookingDto> {
  const { before, after } = await move(id, caller, 'CONFIRMED', { confirmed_at: new Date() });
  await publishStatusChanged({ bookingId: after.id, from: before.status, to: after.status, changedAt: new Date().toISOString() });
  return toDto(after);
}

export async function checkIn(id: string, caller: Caller): Promise<BookingDto> {
  const { before, after } = await move(id, caller, 'IN_USE', { checked_in_at: new Date() });
  await publishStatusChanged({ bookingId: after.id, from: before.status, to: after.status, changedAt: new Date().toISOString() });
  return toDto(after);
}

/** Оценка встречи: только у завершённой брони. */
export async function leaveFeedback(id: string, caller: Caller, body: FeedbackBody): Promise<BookingDto> {
  const b = await load(id, caller);
  const after = b.status === 'FINISHED' ? await repo.saveFeedback(id, body) : null;
  if (!after) throw new HttpError(409, 'INVALID_STATUS', 'Оценить можно только завершённую бронь');
  return toDto(after);
}
