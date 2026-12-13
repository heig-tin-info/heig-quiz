-- ADR-153 §22, 2026-12-13: a survey's two AI texts, the teacher's analysis (`staff`, the rows already there) and the class synthesis (`class`).
ALTER TABLE "survey_analyses" ADD COLUMN "kind" text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD COLUMN "shown" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD COLUMN "withdrawn" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "survey_analyses" DROP CONSTRAINT "survey_analyses_pkey";--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_survey_id_kind_pk" PRIMARY KEY("survey_id","kind");--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_kind_ck" CHECK ("survey_analyses"."kind" in ('staff', 'class'));--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_class_only_ck" CHECK ("survey_analyses"."kind" = 'class' or (not "survey_analyses"."shown" and not "survey_analyses"."withdrawn"));--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_staff_only_ck" CHECK ("survey_analyses"."kind" = 'staff' or not "survey_analyses"."edited");
