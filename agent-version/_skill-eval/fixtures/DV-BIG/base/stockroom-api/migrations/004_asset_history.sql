CREATE TABLE asset_history (
  id            bigserial PRIMARY KEY,
  asset_id      uuid NOT NULL REFERENCES assets (id),
  from_status   text NOT NULL,
  to_status     text NOT NULL,
  warehouse_id  uuid,
  actor_id      uuid,
  note          text,
  at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX asset_history_asset_idx ON asset_history (asset_id, at DESC);
