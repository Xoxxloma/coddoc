import { z } from 'zod';
import { BOOKING_STATUSES } from './booking-status.js';

export const CreateBookingBody = z
  .object({
    roomId: z.string().uuid(),
    seats: z.number().int().positive(),
    slotStart: z.string().datetime(),
    slotEnd: z.string().datetime(),
  })
  .refine((b) => b.slotEnd > b.slotStart, { message: 'slotEnd раньше slotStart' });
export type CreateBookingBody = z.infer<typeof CreateBookingBody>;

export const CheckInBody = z.object({
  accessCard: z.string().min(1),
});
export type CheckInBody = z.infer<typeof CheckInBody>;

export const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListQuery = z.infer<typeof ListQuery>;

/** Бронь в ответах API. */
export const BookingDto = z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
  roomId: z.string().uuid(),
  status: z.enum(BOOKING_STATUSES),
  seats: z.number().int(),
  slotStart: z.string().datetime(),
  slotEnd: z.string().datetime(),
  createdAt: z.string().datetime(),
  confirmedAt: z.string().datetime().nullable(),
  checkedInAt: z.string().datetime().nullable(),
  accessCard: z.string().nullable(),
  doorQrUrl: z.string().url().nullable(),
});
export type BookingDto = z.infer<typeof BookingDto>;
