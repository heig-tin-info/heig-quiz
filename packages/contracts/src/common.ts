/**
 * Building blocks shared by every route schema (PLAN-MVP §4).
 *
 * The same objects validate the request on the server and type the call on
 * the client (invariant 7): a route change breaks both sides at compile time.
 */
import { z } from "zod";

import { COURSE_ROLES } from "@quiz/domain";

/**
 * What a seat on a course's staff may do (ADR-068): an `owner` runs the
 * course — its staff, its pools, its classrooms, the release of results —
 * and an `assistant` does the day-to-day work in it.
 */
export const CourseRole = z.enum(COURSE_ROLES);
export type CourseRole = z.infer<typeof CourseRole>;

/**
 * ADR-097: the marker the three answer writes that can reach a shuffled view
 * carry — the autosave, the drill's answer, the preview's grading. It says
 * that the choices the answer names are DISPLAYED POSITIONS, as the student
 * views name them since ADR-097, and nothing about the order itself. A
 * client built before it sends none, and named choices by canonical index:
 * the server refuses such a write (`422 answer_invalid`) on an item whose
 * view is shuffled, where the two readings differ, so a tab left open across
 * that deploy shows "not saved" until it reloads and never stores a wrong
 * tick. A poll and an unshuffled item accept either.
 */
export const AnswerCoordinates = z.literal("position");
export type AnswerCoordinates = z.infer<typeof AnswerCoordinates>;

/** The marker's one value, for the clients to send. */
export const ANSWER_COORDINATES: AnswerCoordinates = "position";

/** `/…/:id` — the only path shape the loaders of `guards.ts` accept. */
export const IdParam = z.object({ id: z.uuid() });
export type IdParam = z.infer<typeof IdParam>;

/**
 * The page of an assistant's read (`?offset=`): the offset of its first row,
 * the `next` of the previous page; 0 by default. The open contestations
 * (ADR-139 §14) and the class insights' rows (ADR-151) page alike
 * (`assistantPage` of `@quiz/domain`).
 */
export const PageOffset = z.strictObject({ offset: z.coerce.number().int().min(0).max(100_000).default(0) });
export type PageOffset = z.infer<typeof PageOffset>;

/**
 * An item of an evaluation as the staff sees it: the grading queue, the
 * results, the dashboard and the inspector all name it this way.
 */
export const StaffItemRef = z.object({
  id: z.uuid(),
  position: z.number().int(),
  internalName: z.string(),
  type: z.string(),
  points: z.number(),
});
export type StaffItemRef = z.infer<typeof StaffItemRef>;

/** An account named to the staff: a pool's member or candidate, a course's staff seat. */
export const PersonRef = z.object({
  userId: z.uuid(),
  email: z.string(),
  givenName: z.string(),
  familyName: z.string(),
});
export type PersonRef = z.infer<typeof PersonRef>;

/**
 * A zod issue, reduced to what a UI can show. `PUT /questions/:id/draft`
 * returns these for a config that was stored anyway (decision D16), so the
 * editor can underline the fields without knowing zod.
 */
export const ZodIssueLite = z.object({
  path: z.array(z.string()),
  code: z.string(),
  message: z.string(),
  /** What a `too_small` / `too_big` measured: `string`, `array`, `number`… */
  origin: z.string().optional(),
  /** The bound a `too_small` / `too_big` enforced, so the UI can say it in its own words. */
  limit: z.number().optional(),
  /** What a publication issue names (`{ refs: "C1.1, w3" }`), for the sentence its key translates to. */
  params: z.record(z.string(), z.string()).optional(),
});
export type ZodIssueLite = z.infer<typeof ZodIssueLite>;

/**
 * A zod error reduced to {@link ZodIssueLite}. It lives beside the schema it
 * produces so that both sides of invariant 7 agree on the shape: the API
 * builds its `400 validation` body with it, and the client parses the result
 * with `ZodIssueLite`. Anything that is not a `ZodError` collapses to a
 * single issue with an empty path, so a caller never has to branch.
 */
/** The code of an issue that did not come from zod: its message is the error's own. */
export const NOT_ZOD_ISSUE = "invalid";

export function issuesOf(error: unknown): ZodIssueLite[] {
  if (error instanceof z.ZodError) {
    return error.issues.map((i) => {
      const bound = i.code === "too_small" ? i.minimum : i.code === "too_big" ? i.maximum : undefined;
      return {
        path: i.path.map(String),
        code: i.code,
        message: i.message,
        ...(i.code === "too_small" || i.code === "too_big" ? { origin: i.origin } : {}),
        ...(bound === undefined ? {} : { limit: Number(bound) }),
      };
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return [{ path: [], code: NOT_ZOD_ISSUE, message }];
}

/** Cursor pagination: `nextCursor === null` means "last page". */
export function pageOf<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}

/**
 * A repeated query parameter (`?tag=a&tag=b`) or a comma-separated one
 * (`?tag=a,b`). Fastify hands over a string for one occurrence and an array
 * for several, and the filter bar of the web app produces both.
 */
export const StringList = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : v.split(",")))
  .pipe(z.array(z.string().trim().min(1)));

/** Same, for the numeric filters (difficulty). */
export const IntList = z
  .union([z.string(), z.array(z.string()), z.array(z.number())])
  .transform((v) =>
    Array.isArray(v) ? v.map(Number) : v.split(",").map((s) => Number(s.trim())),
  )
  .pipe(z.array(z.number().int()));

/** `?flag=1` / `?flag=true` — anything else is false. */
export const BoolFlag = z
  .union([z.string(), z.boolean()])
  .transform((v) => v === true || v === "1" || v === "true");

// --- The staff directory: teachers picked by name (F-POOL-05, ADR-068) ---

/**
 * `GET /pools/:id/candidates?q=` and `GET /courses/:id/staff/candidates?q=`:
 * a few letters of a name or an address.
 */
export const TeacherCandidateQuery = z.object({ q: z.string().trim().max(100).default("") });
export type TeacherCandidateQuery = z.infer<typeof TeacherCandidateQuery>;

/**
 * A teacher or admin account that holds no seat on the pool or the course
 * yet: what the picker of a share sheet or of the course's staff offers.
 */
export const TeacherCandidate = PersonRef;
export type TeacherCandidate = z.infer<typeof TeacherCandidate>;

export const TeacherCandidates = z.array(TeacherCandidate);
export type TeacherCandidates = z.infer<typeof TeacherCandidates>;

/**
 * Whom a seat goes to: the account picked among the candidates (`userId`),
 * or one named by an address the picker does not list — one of the two,
 * never both.
 */
const teacherChoiceShape = {
  userId: z.uuid().optional(),
  email: z.string().trim().toLowerCase().email().max(200).optional(),
};
const oneOfTheTwo = (b: { userId?: unknown; email?: unknown }) =>
  (b.userId === undefined) !== (b.email === undefined);

/** A teacher choice with more fields beside it (the role of the seat). */
export function teacherChoiceWith<S extends z.ZodRawShape>(shape: S) {
  return z.object({ ...teacherChoiceShape, ...shape }).refine(oneOfTheTwo, {
    message: "Either userId or email",
  });
}

/** Whom a seat goes to, nothing else beside it. */
export const TeacherChoice = teacherChoiceWith({});
export type TeacherChoice = z.infer<typeof TeacherChoice>;
