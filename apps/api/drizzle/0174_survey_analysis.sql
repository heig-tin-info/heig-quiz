CREATE TABLE "survey_analyses" (
	"survey_id" uuid PRIMARY KEY NOT NULL,
	"text" text,
	"model" text,
	"edited" boolean DEFAULT false NOT NULL,
	"text_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"requested_by" uuid,
	"generated_at" timestamp with time zone,
	"running_since" timestamp with time zone,
	"failure" text,
	CONSTRAINT "survey_analyses_failure_ck" CHECK ("survey_analyses"."failure" in ('llm_budget', 'llm_not_configured', 'grader_error'))
);
--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_survey_id_surveys_id_fk" FOREIGN KEY ("survey_id") REFERENCES "public"."surveys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_analyses" ADD CONSTRAINT "survey_analyses_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;