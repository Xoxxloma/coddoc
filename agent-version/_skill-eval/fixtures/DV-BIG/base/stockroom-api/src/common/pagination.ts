import { z } from 'zod';

export const Page = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type Page = z.infer<typeof Page>;

export interface PageOf<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export const pageOf = <T>(items: T[], total: number, p: Page): PageOf<T> => ({ items, total, limit: p.limit, offset: p.offset });
