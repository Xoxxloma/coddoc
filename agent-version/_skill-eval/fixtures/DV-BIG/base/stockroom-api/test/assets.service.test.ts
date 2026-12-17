import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../src/db.js', () => ({ db: {}, inTx: vi.fn(async (fn: (tx: unknown) => unknown) => fn({})), isUniqueViolation: () => false }));
vi.mock('../src/assets/assets.repo.js');
vi.mock('../src/history/history.repo.js');
vi.mock('../src/events/publisher.js', () => ({ publish: vi.fn() }));
vi.mock('../src/integrations/hr-client.js', () => ({ activeEmployee: vi.fn(async () => ({ id: 'e1', active: true })) }));
vi.mock('../src/warehouses/warehouses.service.js', () => ({ requireActiveWarehouse: vi.fn() }));

import * as repo from '../src/assets/assets.repo.js';
import { publish } from '../src/events/publisher.js';
import * as service from '../src/assets/assets.service.js';

const row = (over: { [K in keyof repo.AssetRow]?: repo.AssetRow[K] } = {}): repo.AssetRow => ({
  id: 'a1',
  asset_tag: 'NB-000123',
  category: 'LAPTOP',
  model: 'X1',
  serial_no: null,
  status: 'IN_STOCK',
  warehouse_id: 'w1',
  holder_id: null,
  purchased_at: null,
  purchase_price: null,
  repair_until: null,
  repair_vendor: null,
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-02T00:00:00Z'),
  ...over,
});

const caller = { id: 'k1', role: 'storekeeper' as const };

describe('assets.service', () => {
  beforeEach(() => vi.resetAllMocks());

  it('issue публикует assets.status-changed с прежним составом', async () => {
    vi.mocked(repo.findById).mockResolvedValue(row());
    vi.mocked(repo.updateStatus).mockResolvedValue(row({ status: 'ISSUED', holder_id: 'e1', warehouse_id: null }));
    await service.issue('a1', { holderId: 'e1' }, caller);
    expect(publish).toHaveBeenCalledWith('assets.status-changed', {
      assetId: 'a1',
      assetTag: 'NB-000123',
      from: 'IN_STOCK',
      to: 'ISSUED',
      warehouseId: null,
      changedAt: '2026-01-02T00:00:00.000Z',
    });
  });

  it('markLost из IN_REPAIR — 409', async () => {
    vi.mocked(repo.findById).mockResolvedValue(row({ status: 'IN_REPAIR' }));
    await expect(service.markLost('a1', {}, caller)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
  });
});
