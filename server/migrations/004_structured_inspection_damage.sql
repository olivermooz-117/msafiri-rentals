-- Migration 004: structured inspection damage reporting
-- Additive and retry-safe. Existing records are preserved:
-- damage_reported defaults to FALSE, category/severity default to NULL.

ALTER TABLE inspection_checklists
  ADD COLUMN IF NOT EXISTS damage_reported BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE inspection_checklists
  ADD COLUMN IF NOT EXISTS damage_category TEXT;

ALTER TABLE inspection_checklists
  ADD COLUMN IF NOT EXISTS damage_severity TEXT;
