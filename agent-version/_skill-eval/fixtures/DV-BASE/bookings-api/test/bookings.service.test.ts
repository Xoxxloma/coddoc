import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/bookings/bookings.repo.js');
vi.mock('../src/bookings/booking-events.js');

import * as repo from '../src/bookings/bookings.repo.js';
import { publishStatusChanged } from '../src/bookings/booking-events.js';
import { confirm } from '../src/bookings/bookings.service.js';

const row = (status: string) => ({
  id: '00000000-0000-0000-0000-000000000001', employee_id: 'e1', room_id: 'r1', status, seats: 4,
  slot_start: new Date('2026-12-20T10:00:00Z'), slot_end: new Date('2026-12-20T11:00:00Z'),
  created_at: new Date('2026-12-01T00:00:00Z'), confirmed_at: null, checked_in_at: null,
});

describe('confirm', () => {
  it('DRAFT → CONFIRMED и событие смены статуса', async () => {
    vi.mocked(repo.findById).mockResolvedValue(row('DRAFT') as never);
    vi.mocked(repo.updateStatus).mockResolvedValue({ ...row('CONFIRMED'), confirmed_at: new Date() } as never);
    const out = await confirm('00000000-0000-0000-0000-000000000001', { id: 'e1', role: 'employee' });
    expect(out.status).toBe('CONFIRMED');
    expect(publishStatusChanged).toHaveBeenCalledWith(expect.objectContaining({ from: 'DRAFT', to: 'CONFIRMED' }));
  });

  it('CONFIRMED → CONFIRMED — 409', async () => {
    vi.mocked(repo.findById).mockResolvedValue(row('CONFIRMED') as never);
    await expect(confirm('00000000-0000-0000-0000-000000000001', { id: 'e1', role: 'employee' })).rejects.toMatchObject({ code: 'INVALID_STATUS' });
  });
});
