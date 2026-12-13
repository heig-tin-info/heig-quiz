-- ADR-153 §22, 2026-12-13: a survey's two AI texts, the teacher's analysis (`staff`, the rows already there) and the class synthesis (`class`), whose display is one value.
ALTER TABLE "survey_analyses" ADD COLUMN "kind" text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD COLUMN "display" text;--> statement-breakpoint
ALTER TABLE "survey_analyses" DROP CONSTRAINT "survey_analyses_pkey";--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_survey_id_kind_pk" PRIMARY KEY("survey_id","kind");--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_kind_ck" CHECK ("survey_analyses"."kind" in ('staff', 'class'));--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_display_ck" CHECK (("survey_analyses"."kind" = 'staff' and "survey_analyses"."display" is null) or ("survey_analyses"."kind" = 'class' and "survey_analyses"."display" in ('off', 'shown', 'withdrawn')));--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_staff_only_ck" CHECK ("survey_analyses"."kind" = 'staff' or not "survey_analyses"."edited");
