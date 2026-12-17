import { db } from '../db.js';
import type { BookingStatus } from './booking-status.js';
import type { CreateBookingBody, FeedbackBody } from './bookings.schema.js';
import type { FeedbackRating } from './feedback-rating.js';

export interface BookingRow {
  id: string;
  employee_id: string;
  room_id: string;
  status: BookingStatus;
  seats: number;
  slot_start: Date;
  slot_end: Date;
  created_at: Date;
  confirmed_at: Date | null;
  checked_in_at: Date | null;
  feedback_rating: FeedbackRating | null;
  feedback_comment: string | null;
}

export async function findById(id: string): Promise<BookingRow | null> {
  const { rows } = await db.query<BookingRow>('SELECT * FROM bookings WHERE id = $1', [id]);
  return rows[0] ?? null;
}

/** Брони сотрудника (или все — для администратора), ближайшие слоты сверху. */
export async function list(employeeId: string | null, limit: number, offset: number): Promise<BookingRow[]> {
  const { rows } = await db.query<BookingRow>(
    `SELECT * FROM bookings
      WHERE ($1::uuid IS NULL OR employee_id = $1)
      ORDER BY slot_start DESC
      LIMIT $2 OFFSET $3`,
    [employeeId, limit, offset],
  );
  return rows;
}

export async function insert(employeeId: string, body: CreateBookingBody): Promise<BookingRow> {
  const { rows } = await db.query<BookingRow>(
    'INSERT INTO bookings (employee_id, room_id, seats, slot_start, slot_end) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [employeeId, body.roomId, body.seats, body.slotStart, body.slotEnd],
  );
  return rows[0];
}

/** Занятые брони, у которых слот уже кончился. */
export async function findExpiredInUse(now: Date): Promise<BookingRow[]> {
  const { rows } = await db.query<BookingRow>("SELECT * FROM bookings WHERE status = 'IN_USE' AND slot_end < $1", [now]);
  return rows;
}

/** Оценка завершённой брони; бронь не в FINISHED — null. */
export async function saveFeedback(id: string, body: FeedbackBody): Promise<BookingRow | null> {
  const { rows } = await db.query<BookingRow>(
    "UPDATE bookings SET feedback_rating = $2, feedback_comment = $3 WHERE id = $1 AND status = 'FINISHED' RETURNING *",
    [id, body.rating, body.comment ?? null],
  );
  return rows[0] ?? null;
}

/** Переход статуса одним UPDATE: только если бронь всё ещё в `from`. Иначе — null. */
export async function updateStatus(
  id: string,
  from: BookingStatus,
  to: BookingStatus,
  patch: Record<string, unknown> = {},
): Promise<BookingRow | null> {
  const cols = Object.keys(patch);
  const sets = ['status = $3', ...cols.map((c, i) => `${c} = $${i + 4}`)];
  const { rows } = await db.query<BookingRow>(
    `UPDATE bookings SET ${sets.join(', ')} WHERE id = $1 AND status = $2 RETURNING *`,
    [id, from, to, ...cols.map((c) => patch[c])],
  );
  return rows[0] ?? null;
}
