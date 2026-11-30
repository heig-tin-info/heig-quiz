/**
 * Evaluations and their items (PLAN-MVP §3.3). Owned by the `evaluation`
 * module; `live`, `grading` and `results` read them by join and never write
 * them (CLAUDE.md, Conventions).
 *
 * Two properties live in the schema rather than in the service:
 *   - `evaluation_items` freezes ONE published question version
 *     (`question_version_id`), so the wording a student saw can never change
 *     under them (F-EVAL-03);
 *   - `evaluations_live_idx` is the partial index the ticker scans every
 *     second: only `lobby`, `running` and `paused` rows are candidates for an
 *     automatic transition, and there are never many of them;
 *   - `evaluations_running_poll_code_uq` makes a poll's session code unique
 *     among the running polls, so the code draw needs no check-then-insert;
 *   - `evaluations_home_ck` says where an evaluation lives, in exactly one
 *     place: a classroom; a course, for an evaluation template (ADR-031); or
 *     — an anonymous poll, and nothing else — with its owner;
 *   - `evaluations_template_ck` keeps everything of a RUN off a template:
 *     no date, no access code, no IP, never out of `draft`, never a poll;
 *   - `evaluations_access_code_poll_ck`: `access_code` is a poll's session
 *     code (ADR-014) and nothing else — an exam or an exercise has no access
 *     code since ADR-053.
 *
 * "An anonymous poll" is ONE predicate, {@link ownedPollSql} (and its row
 * twin {@link isOwnedPoll}): since templates, `classroom_id is null` alone
 * no longer names it, and every site that meant "owned poll" goes through it.
 */
import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  type AnyPgColumn,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  EVALUATION_CLOSERS,
  EVALUATION_MODES,
  EVALUATION_STATES,
  INTRO_SCOPES,
  ITEM_COUNTINGS,
  MCQ_SCORE_POLICIES,
} from "@quiz/domain";

import { users } from "./auth.js";
import { oneOf, type StoredInstance } from "./columns.js";
import { courseDocuments } from "./library.js";
import { classrooms, courses, enrollments } from "./org.js";
import { qualified } from "./qualified.js";
import { questionVersions } from "./pool.js";

export const evaluations = pgTable(
  "evaluations",
  {
    id: uuid("id").primaryKey(),
    /**
     * The classroom the evaluation belongs to. Null for ONE shape only, an
     * anonymous poll (ADR-014, addendum 2026-09-27): it belongs to no class,
     * and `created_by` is then its owner — `evaluations_home_ck` below.
     */
    classroomId: uuid("classroom_id").references(() => classrooms.id, { onDelete: "cascade" }),
    /**
     * Set on an evaluation TEMPLATE and on nothing else (ADR-031): its
     * presence is what makes the row a template, kept at the course level
     * and never run. `evaluations_home_ck` and `evaluations_template_ck`.
     */
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "cascade" }),
    /** A template's revision, 1 at creation; null on every other row. */
    revision: integer("revision"),
    /**
     * The template an instance was made from, and at which revision. Deleting
     * the template nulls the link and leaves the instance running.
     */
    originTemplateId: uuid("origin_template_id").references((): AnyPgColumn => evaluations.id, {
      onDelete: "set null",
    }),
    originRevision: integer("origin_revision"),
    /**
     * ADR-152: the evaluation is sat by a closed list of its classroom's
     * roster lines (`evaluation_audience`), not by the whole classroom. A
     * flag beside the list, not the list's emptiness: a partial audience
     * whose every line left the roster admits no student, never the whole
     * class. Read by {@link audienceAdmits}, the one seat predicate's half.
     */
    partialAudience: boolean("partial_audience").notNull().default(false),
    /**
     * ADR-152 §4: the exam this one is a make-up of — what the source's
     * warnings read (an open make-up sharing its questions). Written by the
     * make-up's creation, kept by a duplicate in the same classroom; a
     * deleted source nulls it, and nothing is ever written back to it.
     */
    makeupOf: uuid("makeup_of").references((): AnyPgColumn => evaluations.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    /** `poll` is stored but every route refuses it in the MVP (decision D7). */
    mode: text("mode", { enum: EVALUATION_MODES }).notNull(),
    /** The single state column of §5.1; `graded` is derived, never stored (D6). */
    state: text("state", { enum: EVALUATION_STATES })
      .notNull()
      .default("draft"),
    /** Validated by `EvaluationSettings` in `@quiz/contracts`, never read raw. */
    settings: jsonb("settings").notNull(),
    gradingScale: jsonb("grading_scale").notNull(),
    feedbackPolicy: jsonb("feedback_policy").notNull(),
    /**
     * How a multiple-answer MCQ of this evaluation is scored, for every
     * question that says `inherit` (docs/04 §4.4). Seeded from the creator's
     * preference (`users.mcq_policy`) and then owned by the evaluation: the
     * grading pass hands it to the type through `GradeContext.defaults`.
     */
    mcqPolicy: text("mcq_policy", { enum: MCQ_SCORE_POLICIES })
      .notNull()
      .default("all_or_nothing"),
    opensAt: timestamp("opens_at", { withTimezone: true }),
    closesAt: timestamp("closes_at", { withTimezone: true }),
    /**
     * How far the live controls (an extension to all, a resume after a pause)
     * have moved `closes_at` since the teacher last set the timing, in whole
     * seconds. `closes_at - opens_at - closes_at_shift_s` is the ANNOUNCED
     * window, the base of the accommodation in `deadline` timing (decision D8,
     * #253, `announcedWindowS`). Written by `extendClosesAt` only; a timing
     * edit from the configuration puts it back to 0.
     */
    closesAtShiftS: integer("closes_at_shift_s").notNull().default(0),
    durationS: integer("duration_s"),
    /** A poll's session code (ADR-014); null on any other evaluation (ADR-053). */
    accessCode: text("access_code"),
    /** Prefix list (F-EVAL-12); empty = no restriction. */
    ipAllowlist: text("ip_allowlist").array().notNull().default(sql`'{}'::text[]`),
    startedAt: timestamp("started_at", { withTimezone: true }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /**
     * Who ended the run: the ticker past its closing time (`server`), or a
     * person — the teacher's Close or End (`teacher`). Written with
     * `closed_at` by the first arrow into `closed`, cleared with it on the
     * way back to draft; null for what never closed. The Activities list
     * marks a run a person ended.
     */
    closedBy: text("closed_by", { enum: EVALUATION_CLOSERS }),
    /**
     * When the students were told that this exercise was scheduled
     * (`activity_scheduled`, ADR-030 §c and §h): at most once in its life,
     * whatever reschedules or trips back to draft follow. Claimed by one
     * conditional UPDATE (`announce.ts`); null for an exam, a poll, and an
     * exercise never scheduled. Never copied, never cleared.
     */
    scheduledAnnouncedAt: timestamp("scheduled_announced_at", { withTimezone: true }),
    /**
     * When the staff were told that the automatic grading of this closed
     * evaluation is finished (`grading_ready`, ADR-030 §c; #286): at most
     * once per completed grid. Claimed by one conditional UPDATE
     * (`claimGradingReady`) by whichever grading path — the pass or a runner
     * job — finds the grid complete first; cleared by a re-grade, which
     * empties cells, and by a reopening to draft.
     */
    gradingReadyAt: timestamp("grading_ready_at", { withTimezone: true }),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    /**
     * When the teacher published the correction of this exercise while it
     * still ran (ADR-050): the class debrief opens, and a student's own
     * correction follows the feedback policy as if released. Set once by the
     * server's clock (`setCorrectionPublished`), never cleared but by a
     * return to draft; null on every exam and poll.
     */
    correctionPublishedAt: timestamp("correction_published_at", { withTimezone: true }),
    /** Frozen grades at release (docs/05 §5.3, F-RES-04); written by WP6, never recomputed. */
    releasedGrades: jsonb("released_grades"),
    /**
     * ADR-139: when the window to contest a question of this released exam
     * closes. Set ONCE, by the release that opens it — when null, the
     * feedback policy shows results and gives a window of days > 0: that
     * release's instant plus the days — and moved only by the owner's two
     * acts, close now and extend (`setContestationWindow`). A re-release or
     * an unrelease never moves it; filing compares it with the database's
     * clock (invariant 5). Null: no window, ever opened. Never copied.
     */
    contestationClosesAt: timestamp("contestation_closes_at", { withTimezone: true }),
    modifiedAfterRelease: boolean("modified_after_release").notNull().default(false),
    /**
     * The seed of the printed paper before paper variants (ADR-125 §8),
     * superseded by {@link paperVariants} (ADR-148): migration 0164 copied
     * every value into variant 1. Read and written only where variant 1 is
     * created, in one statement: its seed is a value found here (one an
     * older server wrote during the deploy), and a new seed is written back
     * where this is null, so a rolled-back image prints the same order.
     * Expand, then contract: the contract migration removes this column,
     * that write-back and that read together. A SECRET, like a variant's seed.
     */
    paperSeed: integer("paper_seed"),
    /**
     * The unlock password of the evaluation's Safe Exam Browser (ADR-027,
     * addendum of 2026-11-06): every `.seb` of the evaluation carries its
     * SHA-256 as `hashedQuitPassword`, and the staff read it on the live
     * screen to unlock a student SEB locked after a session switch. Drawn
     * on first need by `sebUnlockPasswordOf`, the one writer, and never
     * changed. STAFF-ONLY: never in a student payload, a template, a copy, an
     * audit row, a log line, nor the assistant's or MCP tools. Never inside
     * `settings`, which the student view and the copies take whole.
     */
    sebUnlockPassword: text("seb_unlock_password"),
    /**
     * Who created the evaluation. For a poll with no classroom it is also
     * the OWNER, the one person (with the admins) who reaches it
     * (`findOwnedPoll` in `modules/guards.ts`).
     */
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("evaluations_classroom_idx").on(t.classroomId, t.state),
    index("evaluations_live_idx")
      .on(t.state)
      .where(sql`${t.state} in ('scheduled','lobby','running','paused')`),
    // Every QR scan of a poll looks its evaluation up by code (`byCode`).
    index("evaluations_access_code_idx")
      .on(t.accessCode)
      .where(sql`${t.accessCode} is not null`),
    // Two running polls never share a session code: `createPoll` draws a
    // code and lets this index refuse a collision, then draws again.
    uniqueIndex("evaluations_running_poll_code_uq")
      .on(t.accessCode)
      .where(sql`${t.mode} = 'poll' and ${t.state} = 'running'`),
    // Every evaluation has exactly one home: a classroom; a course, for a
    // template (ADR-031); or — for an anonymous poll only — an owner. An exam
    // or an exercise with neither, a row with both, or a classroom-less poll
    // nobody owns, cannot be written.
    check(
      "evaluations_home_ck",
      sql`(${t.classroomId} is not null and ${t.courseId} is null) or (${t.classroomId} is null and ${t.courseId} is not null) or (${t.classroomId} is null and ${t.courseId} is null and ${t.mode} = 'poll' and ${t.createdBy} is not null)`,
    ),
    // A template carries nothing of a run, whatever path writes it.
    check(
      "evaluations_template_ck",
      sql`${t.courseId} is null or (${t.opensAt} is null and ${t.closesAt} is null and ${t.accessCode} is null and cardinality(${t.ipAllowlist}) = 0 and ${t.state} = 'draft' and ${t.mode} <> 'poll' and ${t.revision} is not null and ${t.originTemplateId} is null)`,
    ),
    // ADR-152: an audience and a make-up link belong to a classroom's evaluation.
    check("evaluations_audience_ck", sql`(not ${t.partialAudience} and ${t.makeupOf} is null) or ${t.classroomId} is not null`),
    // The source's "open make-ups" read, and the `set null` of a deleted source.
    index("evaluations_makeup_of_idx").on(t.makeupOf),
    // `access_code` is a poll's session code, and only that (ADR-053).
    check("evaluations_access_code_poll_ck", sql`${t.accessCode} is null or ${t.mode} = 'poll'`),
    index("evaluations_owned_poll_idx")
      .on(t.createdBy, t.createdAt)
      // The one "owned poll" predicate, so the index and every query agree.
      .where(ownedPollSql()),
    index("evaluations_template_idx")
      .on(t.courseId, t.createdAt)
      .where(sql`${t.courseId} is not null`),
  ],
);

/**
 * THE "anonymous poll" predicate (ADR-014 addendum 2026-09-27, ADR-031), on
 * a query that has `evaluations` in scope: no classroom, no course, a poll.
 * Qualified by hand, so it survives being dropped into a correlated
 * subquery (see `qualified` in `modules/guards.ts`).
 */
export function ownedPollSql(): SQL {
  return sql`("evaluations"."classroom_id" is null and "evaluations"."course_id" is null and "evaluations"."mode" = 'poll')`;
}

/** {@link ownedPollSql} on a loaded row. */
export function isOwnedPoll(row: {
  classroomId: string | null;
  courseId: string | null;
  mode: string;
}): boolean {
  return row.classroomId === null && row.courseId === null && row.mode === "poll";
}

/**
 * The roster lines that sit an evaluation of partial audience (ADR-152),
 * written by the evaluation module alone (`evaluation/audience.ts`). A
 * roster line deleted leaves the list by cascade, its attempt kept as ever;
 * a line added to the roster later is not in it — a closed list. Every
 * line is a non-staff line of the evaluation's classroom: the writer checks
 * it (`422 audience_unknown`).
 */
export const evaluationAudience = pgTable(
  "evaluation_audience",
  {
    evaluationId: uuid("evaluation_id")
      .notNull()
      .references(() => evaluations.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id")
      .notNull()
      .references(() => enrollments.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.evaluationId, t.enrollmentId] }),
    // The cascade of a roster line's deletion, and a student's own partial evaluations.
    index("evaluation_audience_enrollment_idx").on(t.enrollmentId),
  ],
);

/**
 * THE audience half of the seat predicate (ADR-152, invariant 6), on a
 * query that has `enrollments` in scope: the roster line is a staff seat
 * (ADR-018: always in), or the evaluation is sat by its whole classroom, or
 * the line is in its audience. `evaluation` is either the row's columns —
 * for a join, `evaluations.id` and `evaluations.partialAudience` — or a
 * loaded row's values; a row of the whole classroom then adds nothing.
 * Qualified by hand, so it survives a correlated subquery (`qualified`).
 */
export function audienceAdmits(evaluation: { id: AnyColumn | string; partialAudience: AnyColumn | boolean }): SQL {
  if (evaluation.partialAudience === false) return sql`true`;
  const id = typeof evaluation.id === "string" ? sql`${evaluation.id}::uuid` : qualified(evaluation.id);
  const member = sql`exists (select 1 from ${evaluationAudience} where ${qualified(evaluationAudience.evaluationId)} = ${id} and ${qualified(evaluationAudience.enrollmentId)} = ${qualified(enrollments.id)})`;
  if (evaluation.partialAudience === true) return sql`(${qualified(enrollments.staff)} or ${member})`;
  return sql`(${qualified(enrollments.staff)} or not ${qualified(evaluation.partialAudience)} or ${member})`;
}

/**
 * ADR-152: the number of students in the audience of the evaluation row in
 * scope (`evaluations`), a select-list expression — null for one sat by its
 * whole classroom. Never a staff seat, which is always in and never counted.
 */
export const audienceCountOf = (): SQL<number | null> =>
  sql<number | null>`(case when ${qualified(evaluations.partialAudience)} then (select count(*) from ${evaluationAudience} inner join ${enrollments} on ${qualified(enrollments.id)} = ${qualified(evaluationAudience.enrollmentId)} where ${qualified(evaluationAudience.evaluationId)} = ${qualified(evaluations.id)} and not ${qualified(enrollments.staff)}) end)`.mapWith(
    (v: unknown) => (v === null ? null : Number(v)),
  );

/**
 * One question of an evaluation, frozen on a published version.
 *
 * `(evaluation_id, position)` is unique and NOT deferrable: a reorder moves
 * every row out of the way first (`position += 1000`) and then back, in one
 * transaction — see `reorderItems` in the service. That works on any
 * PostgreSQL and on PGlite, which a deferrable constraint generated by
 * drizzle-kit would not.
 */
export const evaluationItems = pgTable(
  "evaluation_items",
  {
    id: uuid("id").primaryKey(),
    evaluationId: uuid("evaluation_id")
      .notNull()
      .references(() => evaluations.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    questionVersionId: uuid("question_version_id")
      .notNull()
      .references(() => questionVersions.id),
    points: numeric("points", { precision: 6, scale: 2, mode: "number" }).notNull(),
    /** F-EVAL-07: navigation cannot go back past a milestone item. */
    milestone: boolean("milestone").notNull().default(false),
    /**
     * ADR-052, ADR-108: how the item counts. A bonus item's points are left
     * out of the evaluation's total (`evaluationTotal`) and floored at 0; a
     * neutralized item is out of the total and out of every student's sum
     * (`countedPoints`). The one stored source of truth.
     */
    counting: text("counting", { enum: ITEM_COUNTINGS }).notNull().default("normal"),
    /**
     * ADR-084: the teacher's markdown shown as a passage screen before this
     * item; null for none. Item content, like `milestone`.
     */
    intro: text("intro"),
    /**
     * ADR-143: what `intro` applies to — its own item, or the following
     * questions too, up to the next `following` text (a section). Only a
     * text has a scope: `following` without one is refused by a check.
     */
    introScope: text("intro_scope", { enum: INTRO_SCOPES }).notNull().default("item"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("evaluation_items_position_uq").on(t.evaluationId, t.position),
    index("evaluation_items_version_idx").on(t.questionVersionId),
    check("evaluation_items_intro_scope_ck", oneOf(t.introScope, INTRO_SCOPES)),
    // A section is opened by a text: no `following` scope on an item without one.
    check("evaluation_items_intro_scope_text_ck", sql`${t.introScope} = 'item' or ${t.intro} is not null`),
  ],
);

/**
 * The documents of its course's library an evaluation provides (ADR-144 §7,
 * F-EVAL-37), in their order: at most `MAX_PROVIDED_DOCUMENTS`, written by
 * `evaluation/providedDocuments.ts` alone, read by the `library` module's
 * student view by join.
 *
 * A join table, not a setting: a document's delete reaches it. While a
 * template or an evaluation that is not over selects the document, the
 * `library` module refuses the delete (`409 document_in_use`); otherwise the
 * rows go with the document, by cascade. Nothing here checks that the
 * document is of the evaluation's course: the writer does, under the
 * patch's transaction (`422 document_unknown`).
 */
export const evaluationProvidedDocuments = pgTable(
  "evaluation_provided_documents",
  {
    evaluationId: uuid("evaluation_id")
      .notNull()
      .references(() => evaluations.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => courseDocuments.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.evaluationId, t.documentId] }),
    index("evaluation_provided_documents_document_idx").on(t.documentId),
  ],
);

/**
 * The paper variants of an evaluation (ADR-148): a variant is ONE draw of
 * the whole paper — the item order and the choice order recomputed from its
 * `seed` (D19, ADR-097), and the values of its parameterized items STORED,
 * in the shape of `attempts.instances` (ADR-056 §5) — which the hand-out,
 * the statement with key, the blank print of a series and every paper
 * attempt entered on it share. Variant 1 is the only one so far.
 *
 * Owned by the `evaluation` module, written by `paperVariant` alone, read
 * by the `paper` and `live` modules through the evaluation service. The
 * seed is a SECRET: never in a response, a record, a log, the zone
 * manifest or a copy of the evaluation (ADR-125 §8) — with it and the
 * public code, the base order (and so an mcq's key) could be read off the
 * paper. A duplicate and a template copy nothing of it.
 */
export const paperVariants = pgTable(
  "paper_variants",
  {
    evaluationId: uuid("evaluation_id")
      .notNull()
      .references(() => evaluations.id, { onDelete: "cascade" }),
    /** From 1, unique per evaluation: what a later label is derived from, never the seed. */
    number: integer("number").notNull(),
    /** In the range of an attempt's seed, from the CSPRNG; never changed. */
    seed: integer("seed").notNull(),
    /** Item id → its values (ADR-056 §5), `fallback` included; completed at each print and paper entry. */
    instances: jsonb("instances").$type<Record<string, StoredInstance>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.evaluationId, t.number] }),
    check("paper_variants_number_ck", sql`${t.number} >= 1`),
  ],
);
