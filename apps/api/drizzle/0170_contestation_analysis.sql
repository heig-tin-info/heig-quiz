-- ADR-139 §14, amendment of 2026-12-11: the platform's analysis of a project
-- criterion's contestation, asked by a member of the staff. ADDITIVE: two
-- nullable columns, the analysis's lease and its last failure.
ALTER TABLE "project_contestations" ADD COLUMN "analysis_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_contestations" ADD COLUMN "analysis_failure" text;