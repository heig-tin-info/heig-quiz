-- Whether the class sees a survey's free text (ADR-153 §20): the comments
-- setting's default, written at the close, then the teacher's choice. A
-- survey closed before this column existed gets its texts' default here:
-- shown under `all`, hidden otherwise (the column's default).
ALTER TABLE "survey_texts" ADD COLUMN "shown" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "survey_texts" SET "shown" = true FROM "surveys" WHERE "surveys"."id" = "survey_texts"."survey_id" AND "surveys"."comments" = 'all';
