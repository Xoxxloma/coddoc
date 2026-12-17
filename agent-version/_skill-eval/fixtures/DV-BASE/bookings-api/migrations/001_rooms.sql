CREATE TABLE rooms (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name    text NOT NULL UNIQUE,
  floor   integer NOT NULL,
  seats   integer NOT NULL CHECK (seats > 0)
);
