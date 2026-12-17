CREATE TABLE warehouses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE,
  title       text NOT NULL,
  address     text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE warehouse_keepers (
  warehouse_id  uuid NOT NULL REFERENCES warehouses (id),
  user_id       uuid NOT NULL,
  PRIMARY KEY (warehouse_id, user_id)
);
