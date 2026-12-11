-- ADR-139 §14, amendment of 2026-12-11: the platform's analysis of a project
-- criterion's contestation, asked by a member of the staff. ADDITIVE: three
-- nullable columns, the analysis's lease, its launcher and its last failure.
ALTER TABLE "project_contestations" ADD COLUMN "analysis_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_contestations" ADD COLUMN "analysis_started_by" uuid;--> statement-breakpoint
ALTER TABLE "project_contestations" ADD COLUMN "analysis_failure" text;--> statement-breakpoint
ALTER TABLE "project_contestations" ADD CONSTRAINT "project_contestations_analysis_started_by_users_id_fk" FOREIGN KEY ("analysis_started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;