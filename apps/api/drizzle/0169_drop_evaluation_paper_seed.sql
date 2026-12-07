-- The CONTRACT step of paper variants (ADR-148 §2; the expand step is 0164).
-- NOT ADDITIVE: it drops `evaluations.paper_seed`, the seed of the printed
-- paper before variants. The code reads and writes `paper_variants` only; the
-- column was kept, and written back, for a rolled-back image.
--
-- Checked in production on 2026-12-07: 19 evaluations hold a `paper_seed`,
-- every one with its variant 1. The insert below is 0164's own backfill,
-- repeated: a seed an older image wrote after 0164 (a rollback, on staging or
-- a development database) becomes variant 1 rather than being lost; a
-- variant 1 already there is kept. A rollback to an image older than this
-- migration needs the pre-migration dump restored: such an image reads the
-- dropped column (deployment guide, rollback list).
INSERT INTO "paper_variants" ("evaluation_id", "number", "seed", "instances", "created_at", "updated_at")
SELECT "id", 1, "paper_seed", '{}'::jsonb, now(), now() FROM "evaluations" WHERE "paper_seed" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "evaluations" DROP COLUMN "paper_seed";
