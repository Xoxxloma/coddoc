import { z } from 'zod';
import { request } from './http';

export const TripStatus = z.enum(['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'COMPLETED']);
export type TripStatus = z.infer<typeof TripStatus>;

export const TripSummary = z.object({
  id: z.string(),
  destinationCity: z.string(),
  dateFrom: z.string(),
  dateTo: z.string(),
  status: TripStatus,
});
export type TripSummary = z.infer<typeof TripSummary>;

const TripList = z.object({ items: z.array(TripSummary), total: z.number().int() });
export type TripList = z.infer<typeof TripList>;

export const Trip = TripSummary.extend({
  purpose: z.string(),
  costCenterCode: z.string(),
  projectCode: z.string(),
  needsHotel: z.boolean(),
  hotelNote: z.string().nullable(),
  createdAt: z.string(),
  history: z.array(z.object({ at: z.string(), status: TripStatus, by: z.string() })),
});
export type Trip = z.infer<typeof Trip>;

export function listTrips(onlyActive: boolean): Promise<TripList> {
  return request(`/trips?mine=true${onlyActive ? '&active=true' : ''}`, TripList);
}

export function getTrip(id: string): Promise<Trip> {
  return request(`/trips/${encodeURIComponent(id)}`, Trip);
}

/** Тело POST /api/trips. */
export type NewTrip = {
  destinationCity: string;
  costCenterCode: string;
  projectCode: string;
  dateFrom: string;
  dateTo: string;
  purpose: string;
  needsHotel: boolean;
  hotelNote: string | null;
};

const CreatedTrip = z.object({ id: z.string(), status: TripStatus, createdAt: z.string() });
export type CreatedTrip = z.infer<typeof CreatedTrip>;

export function createTrip(body: NewTrip): Promise<CreatedTrip> {
  return request('/trips', CreatedTrip, { method: 'POST', body: JSON.stringify(body) });
}
