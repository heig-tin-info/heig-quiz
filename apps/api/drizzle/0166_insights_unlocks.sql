CREATE TABLE "insights_unlocks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"classroom_id" uuid NOT NULL,
	"grant_id" uuid,
	"token_id" uuid,
	"level" text NOT NULL,
	"granted_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "insights_unlocks_one_connection_ck" CHECK (("insights_unlocks"."grant_id" is null) <> ("insights_unlocks"."token_id" is null)),
	CONSTRAINT "insights_unlocks_level_ck" CHECK ("insights_unlocks"."level" in ('handle'))
);
--> statement-breakpoint
ALTER TABLE "insights_unlocks" ADD CONSTRAINT "insights_unlocks_classroom_id_classrooms_id_fk" FOREIGN KEY ("classroom_id") REFERENCES "public"."classrooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_unlocks" ADD CONSTRAINT "insights_unlocks_grant_id_oauth_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."oauth_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_unlocks" ADD CONSTRAINT "insights_unlocks_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_unlocks" ADD CONSTRAINT "insights_unlocks_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "insights_unlocks_classroom_idx" ON "insights_unlocks" USING btree ("classroom_id");--> statement-breakpoint
CREATE UNIQUE INDEX "insights_unlocks_grant_classroom_uq" ON "insights_unlocks" USING btree ("grant_id","classroom_id");--> statement-breakpoint
CREATE UNIQUE INDEX "insights_unlocks_token_classroom_uq" ON "insights_unlocks" USING btree ("token_id","classroom_id");