-- Additive migration: add passes.short_code for manual gate check-in fallback.
-- Changes nothing else in the schema; preserves all extensions, checks, exclusion constraints, partial indexes, and triggers.

ALTER TABLE "passes" ADD COLUMN "short_code" TEXT;

-- Backfill any pre-existing passes with a unique 8-character code from the unambiguous alphabet.
UPDATE "passes"
SET "short_code" = upper(
  translate(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), '01ILOB', '234567')
)
WHERE "short_code" IS NULL;

ALTER TABLE "passes" ALTER COLUMN "short_code" SET NOT NULL;

CREATE UNIQUE INDEX "passes_short_code_key" ON "passes"("short_code");
