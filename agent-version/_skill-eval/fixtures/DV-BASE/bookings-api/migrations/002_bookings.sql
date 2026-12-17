CREATE TABLE bookings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id    uuid NOT NULL,
  room_id        uuid NOT NULL REFERENCES rooms (id),
  status         text NOT NULL DEFAULT 'DRAFT',
  seats          integer NOT NULL CHECK (seats > 0),
  slot_start     timestamptz NOT NULL,
  slot_end       timestamptz NOT NULL CHECK (slot_end > slot_start),
  created_at     timestamptz NOT NULL DEFAULT now(),
  confirmed_at   timestamptz,
  checked_in_at  timestamptz
);

CREATE INDEX bookings_room_slot_idx ON bookings (room_id, slot_start);
CREATE INDEX bookings_employee_slot_idx ON bookings (employee_id, slot_start DESC);
