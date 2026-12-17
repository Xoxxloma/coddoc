ALTER TABLE bookings ADD COLUMN access_card text;
-- Кто из администраторов заселил; для разбора споров.
ALTER TABLE bookings ADD COLUMN checked_in_by uuid;
