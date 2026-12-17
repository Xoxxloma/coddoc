import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../src/db.js', () => ({ db: {}, inTx: vi.fn(async (fn: (tx: unknown) => unknown) => fn({})), isUniqueViolation: () => false }));
vi.mock('../src/counts/counts.repo.js');
vi.mock('../src/assets/assets.repo.js');
vi.mock('../src/warehouses/warehouses.service.js', () => ({ isKeeper: vi.fn(async () => true), requireActiveWarehouse: vi.fn() }));
vi.mock('../src/events/publisher.js', () => ({ publish: vi.fn() }));

import * as repo from '../src/counts/counts.repo.js';
import * as assets from '../src/assets/assets.repo.js';
import * as service from '../src/counts/counts.service.js';

const count = (status: repo.CountRow['status']): repo.CountRow => ({
  id: 'c1',
  warehouse_id: 'w1',
  status,
  note: null,
  started_by: 'k1',
  started_at: new Date('2026-12-15T09:00:00Z'),
  submitted_at: null,
  decided_by: null,
  decided_at: null,
  expected_total: null,
});

const keeper = { id: 'k1', role: 'storekeeper' as const };

describe('counts.service', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(repo.markStats).mockResolvedValue({ found: 0, discrepancies: 0 });
  });

  it('номер чужого склада — расхождение', async () => {
    vi.mocked(repo.findById).mockResolvedValue(count('OPEN'));
    vi.mocked(repo.findMark).mockResolvedValue(null);
    vi.mocked(assets.findByTag).mockResolvedValue({ id: 'a1', warehouse_id: 'w2', status: 'IN_STOCK' } as never);
    vi.mocked(repo.insertMark).mockImplementation(async (_tx, m) => ({
      id: 'm1', count_id: m.countId, asset_tag: m.assetTag, asset_id: m.assetId, discrepancy_kind: m.kind, note: m.note, marked_by: m.by, marked_at: new Date(),
    }));
    const r = await service.mark('c1', { assetTag: 'NB-000123' }, keeper);
    expect(r.mark.discrepancyKind).not.toBeNull();
  });

  it('повтор номера — прежняя отметка, не ошибка', async () => {
    vi.mocked(repo.findById).mockResolvedValue(count('OPEN'));
    vi.mocked(repo.findMark).mockResolvedValue({
      id: 'm1', count_id: 'c1', asset_tag: 'NB-000123', asset_id: 'a1', discrepancy_kind: null, note: null, marked_by: 'k1', marked_at: new Date(),
    });
    const r = await service.mark('c1', { assetTag: 'NB-000123' }, keeper);
    expect(r.created).toBe(false);
  });
});
