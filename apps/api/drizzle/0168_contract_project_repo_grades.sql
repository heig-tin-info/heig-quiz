-- The CONTRACT step of `project_repo_grades` (database remediation, Phase 4;
-- the expand step is 0151). NOT ADDITIVE: it drops the sixteen grading
-- columns of `project_repos`, their legacy check and their two foreign keys
-- to `users`, and the two triggers (and their functions) that kept them equal
-- to `project_repo_grades`. The code has read and written `project_repo_grades`
-- only since 0151; the old columns were a copy for an older image.
--
-- Run after a week of 0151 in production, a fresh dump, and its verification
-- query (in 0151's header) returning zero rows: on 2026-12-07, 0 rows, 283
-- rows in `project_repo_grades`. A rollback to an image older than this
-- migration needs that pre-migration dump restored: such an image reads the
-- dropped columns (deployment guide, rollback list).
--
-- The triggers go first: `project_repo_grades_from_legacy` fires on UPDATE OF
-- the old columns, which therefore cannot be dropped while it exists.
DROP TRIGGER "project_repo_grades_to_legacy" ON "project_repo_grades";--> statement-breakpoint
DROP TRIGGER "project_repo_grades_from_legacy" ON "project_repos";--> statement-breakpoint
DROP FUNCTION "project_repo_grades_to_legacy"();--> statement-breakpoint
DROP FUNCTION "project_repo_grades_from_legacy"();--> statement-breakpoint
ALTER TABLE "project_repos" DROP CONSTRAINT "project_repos_grade_adjust_whole";--> statement-breakpoint
ALTER TABLE "project_repos" DROP CONSTRAINT "project_repos_teacher_graded_by_users_id_fk";
--> statement-breakpoint
ALTER TABLE "project_repos" DROP CONSTRAINT "project_repos_grade_adjusted_by_users_id_fk";
--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "teacher_points";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "teacher_max";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "teacher_comment";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "teacher_graded_by";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "teacher_graded_at";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "grade_adjust_kind";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "grade_adjust_value";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "grade_adjust_base";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "grade_adjust_comment";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "grade_adjusted_by";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "grade_adjusted_at";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "released_points";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "released_max";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "released_grade";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "released_comment";--> statement-breakpoint
ALTER TABLE "project_repos" DROP COLUMN "released_adjustment_comment";