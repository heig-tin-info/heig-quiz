-- #1145: a CI pass's LLM review done, which the grading screen waits for before Validate. Nothing recorded it before: every pass already settled is taken as reviewed at its close, so no repository waits for a review that ran, or will never run, before this column.
ALTER TABLE "grade_dispatches" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
UPDATE "grade_dispatches" SET "reviewed_at" = "closed_at" WHERE "closed_at" IS NOT NULL;
