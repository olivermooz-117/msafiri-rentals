-- Correct the original dropoff_city CHECK constraint.
-- Migration 001 accidentally checked the city column a second time.

ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_dropoff_city_check;

-- Also make this migration safe to reapply in test environments.
ALTER TABLE bookings
  DROP CONSTRAINT IF EXISTS bookings_dropoff_city_valid;

ALTER TABLE bookings
  ADD CONSTRAINT bookings_dropoff_city_valid
  CHECK (dropoff_city IN ('Nairobi', 'Mombasa', 'Kisumu'));
