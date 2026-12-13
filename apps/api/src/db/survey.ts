/**
 * Surveys (ADR-153). Owned by the `survey` module, their only writer.
 *
 * While a survey is open, a student's answers are a row of their own
 * (`survey_answers`, §12), which no staff route serves. At the close they
 * are DETACHED in one transaction (§13): the sent sets become
 * `survey_responses` (closed answers) and `survey_texts` (free texts), each
 * in a random order of its own; who sent becomes `survey_participations`;
 * and every `survey_answers` row of the survey goes, sent or not.
 *
 * The two detached tables carry, by construction, nothing that relates a
 * row to a person or to a moment: no user, no enrollment, no timestamp, no
 * link between a text and a response, and a random (v4) id —
 * `survey.anonymity.db.test.ts` asserts it on the migrated catalog, so a
 * column added later fails there.
 */
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { LLM_FAILURES, SURVEY_ANALYSIS_KINDS, SURVEY_SYNTHESIS_DISPLAYS, SURVEY_COMMENTS, SURVEY_STATES, type SurveyAnswerSet, type SurveyStateName, type SurveyClosedAnswer, type SurveyItem, type SurveyResponse } from "@quiz/domain";

import { users } from "./auth.js";
import { oneOf } from "./columns.js";
import { classrooms, enrollments } from "./org.js";

/** The state whose count of seats is frozen (§14): a list for `oneOf`, typed by the states. */
const CLOSED: readonly SurveyStateName[] = ["closed"];

export const surveys = pgTable(
  "surveys",
  {
    id: uuid("id").primaryKey(),
    classroomId: uuid("classroom_id")
      .notNull()
      .references(() => classrooms.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** Parsed by `SurveyItems` of `@quiz/contracts` on every write; frozen at the opening (§9). */
    items: jsonb("items").$type<SurveyItem[]>().notNull(),
    /** `never` unless the teacher says otherwise (§20). */
    comments: text("comments", { enum: SURVEY_COMMENTS }).notNull().default("never"),
    state: text("state", { enum: SURVEY_STATES }).notNull().default("draft"),
    opensAt: timestamp("opens_at", { withTimezone: true }),
    /** Mandatory once scheduled or open (§7): the ticker closes the survey then. */
    closesAt: timestamp("closes_at", { withTimezone: true }),
    /**
     * Its one reminder went (§23, F-SURV-19): the survey's marker, never a
     * person's, set by the tick that sends it and never cleared. No time:
     * nothing needs it, and a moment is one more thing to relate.
     */
    reminded: boolean("reminded").notNull().default(false),
    /**
     * The classroom's claimed student seats counted by the close, in its
     * transaction (§14, amended 2026-12-13): a closed survey's rate is over
     * it, frozen, whatever the roster does afterwards. A count on the
     * survey, never a person's; null until the close (a check).
     */
    seatsAtClose: integer("seats_at_close"),
    /** NO ACTION, like `evaluations.created_by`: an account is pseudonymized, never deleted (ADR-117). */
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("surveys_classroom_idx").on(t.classroomId),
    check("surveys_state_ck", oneOf(t.state, SURVEY_STATES)),
    check("surveys_comments_ck", oneOf(t.comments, SURVEY_COMMENTS)),
    check(
      "surveys_seats_at_close_ck",
      sql`(not (${oneOf(t.state, CLOSED)}) or ${t.seatsAtClose} is not null) and (${t.seatsAtClose} is null or ${t.seatsAtClose} >= 0)`,
    ),
  ],
);

/**
 * A student's answers while the survey is open (§12): their row, read and
 * changed from any device until the close. It follows the PERSON, not the
 * roster line, which outlives its claimant: `user_id` is the account that
 * claimed the line when it wrote, and a line removed, unclaimed,
 * re-addressed or turned into a staff seat loses its rows
 * (`releaseSurveyAnswers`). No CHECK on `answers`: the domain validates
 * them before the write, and a constraint's error would print the row.
 */
export const surveyAnswers = pgTable(
  "survey_answers",
  {
    surveyId: uuid("survey_id")
      .notNull()
      .references(() => surveys.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id")
      .notNull()
      .references(() => enrollments.id, { onDelete: "cascade" }),
    /** NO ACTION: an account is pseudonymized, never deleted (ADR-117). */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    answers: jsonb("answers").$type<SurveyAnswerSet>().notNull(),
    /** A sent set may still be saved again until the close, and stays sent (§13). */
    sent: boolean("sent").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.surveyId, t.enrollmentId] }), index("survey_answers_enrollment_idx").on(t.enrollmentId)],
);

/** One respondent's closed answers, detached at the close (§13, §17). */
export const surveyResponses = pgTable(
  "survey_responses",
  {
    id: uuid("id").primaryKey(),
    surveyId: uuid("survey_id")
      .notNull()
      .references(() => surveys.id, { onDelete: "cascade" }),
    answers: jsonb("answers").$type<SurveyResponse>().notNull(),
  },
  (t) => [index("survey_responses_survey_idx").on(t.surveyId)],
);

/** One free text with its own item's closed answer, detached at the close (§13, §18). */
export const surveyTexts = pgTable(
  "survey_texts",
  {
    id: uuid("id").primaryKey(),
    surveyId: uuid("survey_id")
      .notNull()
      .references(() => surveys.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    text: text("text").notNull(),
    answer: jsonb("answer").$type<SurveyClosedAnswer>(),
    /**
     * Whether the class sees the text (§20): written at the close from the
     * comments setting, frozen since the opening — true under `all` only —,
     * then the teacher's choice, never under `never`. No time and no author:
     * who chose is the audit log's (`survey.text_mark`).
     */
    shown: boolean("shown").notNull().default(false),
  },
  (t) => [index("survey_texts_survey_idx").on(t.surveyId)],
);

/**
 * Who sent (§13): the student's card — the line AND the account that sent,
 * so that a line claimed later by someone else reads "not sent" — and the
 * response rate. No timestamp, written all at once at the close: nothing
 * relates it to a response. Goes with the enrollment.
 */
export const surveyParticipations = pgTable(
  "survey_participations",
  {
    surveyId: uuid("survey_id")
      .notNull()
      .references(() => surveys.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id")
      .notNull()
      .references(() => enrollments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.surveyId, t.enrollmentId] }), index("survey_participations_enrollment_idx").on(t.enrollmentId)],
);

/**
 * A closed survey's AI texts (ADR-153 §22): at most one of each kind per
 * survey — the teacher's analysis (`staff`) and the class synthesis
 * (`class`) —, each regenerated over itself under its own lease, deleted
 * with the survey. It relates a member of the STAFF to a text — who asked,
 * when, and the job's lease — never a respondent to anything: it holds no
 * user but the requester, no enrollment, and no link to
 * `survey_responses`; `text_ids` names the free texts it read
 * (`survey_texts.id`, rows that name nobody), which the class synthesis's
 * withdrawal reads. `survey.anonymity.db.test.ts` asserts it.
 */
export const surveyAnalyses = pgTable(
  "survey_analyses",
  {
    surveyId: uuid("survey_id")
      .notNull()
      .references(() => surveys.id, { onDelete: "cascade" }),
    /** Which of a survey's two AI texts (§22): the teacher's analysis (`staff`) or the class synthesis (`class`). */
    kind: text("kind", { enum: SURVEY_ANALYSIS_KINDS }).notNull().default("staff"),
    /** The analysis as plain text, null until one is stored; the teacher's edit replaces it (`staff` only). */
    text: text("text"),
    /** The model that wrote it, as the gateway logged it. */
    model: text("model"),
    /** Whether the teacher changed the text since it was generated; a regeneration clears it. Never for `class` (a check). */
    edited: boolean("edited").notNull().default(false),
    /**
     * Where a class synthesis stands with the presentation: `off` as written
     * (every regeneration), `shown` by the staff, `withdrawn` once a text it
     * read was hidden (only a regeneration clears it). Null for `staff`,
     * set for `class` (a check): one value, no fourth state.
     */
    display: text("display", { enum: SURVEY_SYNTHESIS_DISPLAYS }),
    /** The free texts the analysis read, by id: none of them names a person. */
    textIds: jsonb("text_ids").$type<string[]>().notNull().default([]),
    /** The member of the staff who asked for the analysis stored, or running: billed, and the audit's actor. NO ACTION, as `created_by`. */
    requestedBy: uuid("requested_by").references(() => users.id),
    /** When the analysis stored was generated. */
    generatedAt: timestamp("generated_at", { withTimezone: true }),
    /** The running job's lease (null: none runs); past `LLM_JOB_LEASE_MS` the job is taken for dead. */
    runningSince: timestamp("running_since", { withTimezone: true }),
    /** Why the last job stored nothing; null when none failed since. */
    failure: text("failure", { enum: LLM_FAILURES }),
  },
  (t) => [
    primaryKey({ columns: [t.surveyId, t.kind] }),
    check("survey_analyses_failure_ck", oneOf(t.failure, LLM_FAILURES)),
    check("survey_analyses_kind_ck", oneOf(t.kind, SURVEY_ANALYSIS_KINDS)),
    // The display is the class synthesis's, and it always has one; the edit is the teacher's analysis's (§22).
    check(
      "survey_analyses_display_ck",
      sql`(${t.kind} = 'staff' and ${t.display} is null) or (${t.kind} = 'class' and ${oneOf(t.display, SURVEY_SYNTHESIS_DISPLAYS)})`,
    ),
    check("survey_analyses_staff_only_ck", sql`${t.kind} = 'staff' or not ${t.edited}`),
  ],
);
