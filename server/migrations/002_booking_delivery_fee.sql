ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS delivery_fee_kes INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'bookings_delivery_fee_nonnegative'
      AND conrelid = 'bookings'::regclass
  ) THEN
    ALTER TABLE bookings
      ADD CONSTRAINT bookings_delivery_fee_nonnegative
      CHECK (delivery_fee_kes >= 0);
  END IF;
END $$;
