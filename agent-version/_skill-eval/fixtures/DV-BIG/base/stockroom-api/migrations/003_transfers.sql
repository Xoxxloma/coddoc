CREATE TABLE transfers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id           uuid NOT NULL REFERENCES assets (id),
  from_warehouse_id  uuid NOT NULL REFERENCES warehouses (id),
  to_warehouse_id    uuid NOT NULL REFERENCES warehouses (id),
  status             text NOT NULL DEFAULT 'IN_TRANSIT',
  created_by         uuid NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz,
  CHECK (from_warehouse_id <> to_warehouse_id)
);

CREATE UNIQUE INDEX transfers_one_active_idx ON transfers (asset_id) WHERE status = 'IN_TRANSIT';
