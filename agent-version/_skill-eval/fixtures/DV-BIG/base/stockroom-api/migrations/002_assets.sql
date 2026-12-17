CREATE TABLE assets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_tag       text NOT NULL UNIQUE,
  category        text NOT NULL,
  model           text NOT NULL,
  serial_no       text,
  status          text NOT NULL DEFAULT 'IN_STOCK',
  warehouse_id    uuid REFERENCES warehouses (id),
  holder_id       uuid,
  purchased_at    date,
  purchase_price  numeric(12, 2),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'ISSUED') = (holder_id IS NOT NULL))
);

CREATE INDEX assets_warehouse_status_idx ON assets (warehouse_id, status);
CREATE INDEX assets_holder_idx ON assets (holder_id) WHERE holder_id IS NOT NULL;
