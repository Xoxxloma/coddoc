CREATE TABLE inventory_counts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id    uuid NOT NULL REFERENCES warehouses (id),
  status          text NOT NULL DEFAULT 'OPEN',
  note            text,
  started_by      uuid NOT NULL,
  started_at      timestamptz NOT NULL DEFAULT now(),
  submitted_at    timestamptz,
  decided_by      uuid,
  decided_at      timestamptz,
  expected_total  integer
);

CREATE UNIQUE INDEX inventory_counts_one_active_idx ON inventory_counts (warehouse_id) WHERE status IN ('OPEN', 'SUBMITTED');
CREATE INDEX inventory_counts_warehouse_started_idx ON inventory_counts (warehouse_id, started_at DESC);

CREATE TABLE inventory_count_marks (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  count_id          uuid NOT NULL REFERENCES inventory_counts (id),
  asset_tag         text NOT NULL,
  asset_id          uuid REFERENCES assets (id),
  discrepancy_kind  text,
  note              text,
  marked_by         uuid NOT NULL,
  marked_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (count_id, asset_tag)
);

CREATE INDEX inventory_count_marks_kind_idx ON inventory_count_marks (count_id, discrepancy_kind) WHERE discrepancy_kind IS NOT NULL;
