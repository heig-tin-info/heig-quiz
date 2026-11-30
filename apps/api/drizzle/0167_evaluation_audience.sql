CREATE TABLE "evaluation_audience" (
	"evaluation_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	CONSTRAINT "evaluation_audience_evaluation_id_enrollment_id_pk" PRIMARY KEY("evaluation_id","enrollment_id")
);
--> statement-breakpoint
ALTER TABLE "evaluations" ADD COLUMN "partial_audience" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "evaluations" ADD COLUMN "makeup_of" uuid;--> statement-breakpoint
ALTER TABLE "evaluation_audience" ADD CONSTRAINT "evaluation_audience_evaluation_id_evaluations_id_fk" FOREIGN KEY ("evaluation_id") REFERENCES "public"."evaluations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_audience" ADD CONSTRAINT "evaluation_audience_enrollment_id_enrollments_id_fk" FOREIGN KEY ("enrollment_id") REFERENCES "public"."enrollments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "evaluation_audience_enrollment_idx" ON "evaluation_audience" USING btree ("enrollment_id");--> statement-breakpoint
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_makeup_of_evaluations_id_fk" FOREIGN KEY ("makeup_of") REFERENCES "public"."evaluations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "evaluations_makeup_of_idx" ON "evaluations" USING btree ("makeup_of");--> statement-breakpoint
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_audience_ck" CHECK ((not "evaluations"."partial_audience" and "evaluations"."makeup_of" is null) or "evaluations"."classroom_id" is not null);