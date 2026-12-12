/**
 * API payload types shared by the API (producers) and the web app
 * (consumers). Wire format: dates travel as ISO strings. Any payload drift
 * becomes a compile error on the side that diverges.
 */

import { z } from "zod";

import { LOCALES, TRUSTED_CLIENTS } from "@quiz/domain";

import { McqPolicy } from "./evaluation.js";
import type { TeacherCodespaceGrant } from "./codespace.js";
import { USER_ROLES } from "./admin.js";
import type { CourseRole } from "./common.js";
import type { PoolColor } from "./pool.js";

/** Display format for date-times; null falls back to ISO (`2026-09-01 08:00`). */
export const DATE_FORMATS = ["iso", "eu", "uk", "us"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/**
 * The single unauthenticated endpoint (`GET /app/api/config`): what the
 * sign-in screen needs to know before anyone has a session. It carries no
 * personal data and no secret.
 */
export interface PublicConfig {
  /** The API exposes the persona picker at `/app/auth/dev` (never in prod). */
  devLogin: boolean;
  /**
   * The kiosk path (ADR-051), null when `KIOSK_ATTESTATION` is `off`. Present,
   * an exam may accept kiosk stations and the setting is offered;
   * `extensionId` is the companion extension the `/kiosk` page talks to (null
   * when not configured), and `mock` says the attestation is the development
   * fixture, which answers `mock:<device id>` instead of asking an extension.
   */
  kiosk: { extensionId: string | null; mock: boolean } | null;
  /**
   * The server makes PDFs: its Typst binary answered the probe (ADR-125 §3).
   * False, the web app hides every PDF button; a PDF route would answer
   * `503 pdf_unavailable`.
   */
  pdf: boolean;
  /**
   * Surveys (ADR-153) are on: `SURVEYS`, off unless set while the feature is
   * built. False, the web app offers nothing of them and the `survey`
   * module's routes answer 404.
   */
  surveys: boolean;
}

/**
 * What a browser session is (ADR-027). `portal`: the ordinary sign-in, the
 * whole application. `seb`: opened by a one-time launch ticket inside Safe
 * Exam Browser, confined to ONE activity: an evaluation, or an `online_seb`
 * project's page and workspace (D21, M6-07). `impersonation`: an admin acting
 * as a student (ADR-034), opened by a one-time link, reaching what a
 * `portal` session of that student reaches, read-only in production.
 * `kiosk`: opened on one of the school's attested stations by a pairing
 * (ADR-051), confined to ONE evaluation like `seb`. `seb` and `kiosk` are the
 * confined kinds, the trusted clients an exam may require. A route accepts
 * `portal` (and so `impersonation`) only unless it declares otherwise.
 */
export const SESSION_KINDS = ["portal", "impersonation", ...TRUSTED_CLIENTS] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/**
 * The name a first-party cookie of `base` takes (audit L8). With `secure`
 * (production and staging, over https) it carries the `__Host-` prefix: a
 * browser then keeps it only when it is `Secure`, on `Path=/` and without a
 * `Domain`, so no sibling host under the same parent domain (the codespace
 * portal, staging, a neighbour) can set, shadow or fixate it. Browsers refuse
 * a `__Host-` cookie that is not `Secure`, so development over plain http
 * keeps the bare name. The one rule for the API and the SPA.
 */
export function cookieName(base: string, secure: boolean): string {
  return secure ? `__Host-${base}` : base;
}

/**
 * The double-submit CSRF pair: the API sets the cookie at sign-in, the SPA
 * copies its value into the header of every write (`apps/web/src/api.ts`).
 * The base name: the cookie itself is `cookieName(CSRF_COOKIE, secure)`.
 */
export const CSRF_COOKIE = "quiz_csrf";
export const CSRF_HEADER = "x-csrf-token";

/**
 * Set by the SPA on a request made while its person is idle — the page
 * hidden, or no key, click or touch for a while (`apps/web/src/idle.ts`): a
 * poll, a refetch the event stream asked for. Such a request is not counted
 * as the person's activity (ADR-107). It can only narrow what is counted.
 */
export const IDLE_HEADER = "x-quiz-idle";

/**
 * The commit the API runs, on its answers to an authenticated request
 * (ADR-110): a tab of an older build learns it is stale. Never on `/healthz`
 * nor on a signed-out answer (audit L21).
 */
export const BUILD_HEADER = "x-quiz-build";

/** The quit link of every `.seb` Quiz builds, on Quiz's own host (ADR-027). */
export const SEB_QUIT_PATH = "/seb/quit";

/**
 * Where the OIDC callback sends a sign-in it refused, before writing
 * anything, with `?reason=` (ADR-111 §6): a public page drawn with no session.
 */
export const LOGIN_REFUSED_PATH = "/sign-in/refused";

/**
 * Why: `restricted`, the staging allowlist (ADR-028 §3) or a forged subject;
 * `not_invited`, admission (ADR-111); `retry`, admission on a partial picture
 * (edu-ID's userinfo did not answer).
 */
export const LOGIN_REFUSALS = ["restricted", "not_invited", "retry"] as const;
export type LoginRefusal = (typeof LOGIN_REFUSALS)[number];

/**
 * The account as its owner reads it: `GET /app/api/me` without its
 * `session`, and the identity of the personal data export (ADR-112). One
 * schema, so both answers carry the same fields.
 */
export const Account = z.object({
  id: z.uuid(),
  email: z.string(),
  givenName: z.string(),
  familyName: z.string(),
  role: z.enum(USER_ROLES),
  lastLoginAt: z.iso.datetime().nullable(),
  avatarUrl: z.string().nullable(),
  hasUploadedAvatar: z.boolean(),
  locale: z.enum(LOCALES).nullable(),
  dateFormat: z.enum(DATE_FORMATS).nullable(),
  /**
   * Default MCQ scoring policy for the evaluations this user creates; null
   * means `DEFAULT_MCQ_POLICY`. Only the creation of an evaluation reads it —
   * changing it never moves an evaluation that already exists.
   */
  mcqPolicy: McqPolicy.nullable(),
  /**
   * The coach marks: whether they are shown (null means yes) and the ids of
   * those already read or dismissed. Kept on the account, not in the
   * browser, so a teacher who met a screen on their laptop is not taught it
   * again on the classroom's PC.
   */
  coach: z.object({ enabled: z.boolean().nullable(), seen: z.array(z.string()) }),
  /** The on-screen calculator works in RPN (ADR-069); null means no, the infix one. */
  rpnCalculator: z.boolean().nullable(),
});
export type Account = z.infer<typeof Account>;

export interface Me extends Account {
  /**
   * The session this request rode on; `evaluationId` is set on a confined
   * one only (`seb` or `kiosk`, the evaluation it is confined to), or
   * `projectId` instead (a `seb` session of an `online_seb` project, D21),
   * and `readOnly` says the server refuses its writes (an
   * `impersonation` outside development, ADR-034). Absent: `portal`.
   * `superPowersUntil` is the server's end of this session's Super Powers
   * (ADR-054), ISO; null when they are off. The browser only counts down
   * to it for display: the server decides, by its own clock.
   */
  session?: {
    kind: SessionKind;
    evaluationId: string | null;
    projectId: string | null;
    readOnly: boolean;
    superPowersUntil: string | null;
    /** This session may switch Super Powers on: an admin's own portal session (ADR-054). */
    superPowersAvailable: boolean;
  };
}

/**
 * `POST /app/api/me/super-powers` switches them on for one hour, and
 * `DELETE` off (ADR-054): an admin's own portal session reaches every
 * course and pool until then. Neither takes a body; both answer this.
 */
export const SuperPowersState = z.object({ superPowersUntil: z.string().nullable() });
export type SuperPowersState = z.infer<typeof SuperPowersState>;

/**
 * `POST /app/api/classrooms/:id/roster/:eid/impersonation` (ADR-034): the
 * one-time link that opens a session as this student, for an admin to paste
 * into a private window. Valid five minutes, once.
 */
export interface ImpersonationLink {
  url: string;
}

/**
 * The path parameter of a one-time link (`/app/auth/as/:secret`): 32 random
 * bytes in base64url, nothing else reaches the database.
 */
export const LaunchSecretParams = z.object({ secret: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

/** A coach mark's id: `<screen>.<step>`, lower case (`pool.new-question`). */
const CoachId = z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*$/).max(64);

/**
 * `POST /app/api/me/coach` — coach marks marked as seen (merged into the set,
 * never replacing it: two tabs each reporting their own must not lose the
 * other's), or the whole set forgotten (`reset`, "Show the tips again").
 */
export const CoachSeenPatch = z.union([
  z.object({ seen: z.array(CoachId).min(1).max(50) }).strict(),
  z.object({ reset: z.literal(true) }).strict(),
]);
export type CoachSeenPatch = z.infer<typeof CoachSeenPatch>;

/**
 * `PATCH /app/api/me` — the account preferences, persisted server-side so
 * they follow the user across devices (invariant 7: the route validates with
 * this schema and the SPA sends what it types).
 *
 * Every field is optional and each one is nullable: a null is "no preference,
 * fall back to the default", which is a value the user can set back.
 */
export const MePatch = z
  .object({
    locale: z.enum(LOCALES).nullable().optional(),
    dateFormat: z.enum(DATE_FORMATS).nullable().optional(),
    mcqPolicy: McqPolicy.nullable().optional(),
    coachEnabled: z.boolean().nullable().optional(),
    rpnCalculator: z.boolean().nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });
export type MePatch = z.infer<typeof MePatch>;

// --- Courses and classrooms (teacher) ---

interface CourseStaffMember {
  userId: string;
  givenName: string;
  familyName: string;
  email: string;
  avatarUrl: string | null;
  role: CourseRole;
}

export interface ClassroomSummary {
  id: string;
  name: string;
  period: string;
  /** First and last month of the period (`YYYY-MM`), or both null (F-ORG-03). */
  periodStart: string | null;
  periodEnd: string | null;
  courseId: string;
  courseName: string;
  courseCode: string;
  createdAt: string;
  archivedAt: string | null;
  students: number;
  claimed: number;
  /**
   * Where the classroom's journal stands for its students (#805), null when
   * it has none. STAFF only: this summary is served by `GET /courses`, a
   * teacher's route, and never to a student. The rule is the student view's
   * (`visibleToStudents` of the `journal` module): not a draft, and
   * `visible_from` passed on the DATABASE's clock. The same in both modes
   * (ADR-057).
   */
  journal: ClassroomJournalSignal | null;
}

/** A page of the journal named on a classroom's row: its title (its path without one) and its moment. */
export interface JournalPageMark {
  title: string;
  at: string;
}

export interface ClassroomJournalSignal {
  /**
   * The page that most recently became visible to students: the later of
   * its `visible_from` and its creation. A page created as a draft and
   * un-drafted later counts from its creation (no column records the
   * un-drafting).
   */
  lastPage: JournalPageMark | null;
  /** The next page a `visible_from` will show them (never a draft); `at` is that `visible_from`. */
  nextPage: JournalPageMark | null;
}

export interface CourseSummary {
  id: string;
  name: string;
  code: string;
  /** A lucide icon name, drawn as a pool's is; null shows the default. */
  icon: string | null;
  /** The icon's colour; null is grey, the default. */
  color: PoolColor | null;
  createdAt: string;
  /**
   * The caller hid this course from their own navigation (#155, ADR-032):
   * the course list, the sidebar and the command palette leave it out, the
   * pickers keep it. Per user, never seen by the other staff members.
   */
  hidden: boolean;
  /** How many evaluation templates the course keeps (ADR-031). */
  templates: number;
  /** Non-archived classrooms of this course, oldest first. */
  classrooms: ClassroomSummary[];
  staff: CourseStaffMember[];
  /**
   * What the caller may do on this course (ADR-068): `owner` under Super
   * Powers, otherwise their seat's role. The screens hide what only an
   * owner may do; the routes refuse it anyway (`owner_required`).
   */
  myRole: CourseRole;
}

export interface RosterEntry {
  id: string;
  nom: string;
  prenom: string;
  email: string;
  status: "pending" | "claimed";
  conflictFlag: boolean;
  staff: boolean;
  /** Accommodation: extra time in percent of the nominal duration (0 = none). */
  timeBonusPercent: number;
  note: string | null;
  lastLoginAt: string | null;
  avatarUrl: string | null;
  userId: string | null;
  /** The student's linked GitHub login (F-GH-05); null unless the classroom is connected to GitHub. */
  githubLogin: string | null;
}

export interface ClassroomDetail {
  id: string;
  name: string;
  period: string;
  periodStart: string | null;
  periodEnd: string | null;
  archivedAt: string | null;
  /** ADR-041 §6: the teacher enabled the drill for this classroom (`PUT /classrooms/:id/drill`). */
  drillEnabled: boolean;
  course: { id: string; name: string; code: string };
  roster: RosterEntry[];
}

// --- Administration ---

export interface AdminTeacher {
  id: string;
  email: string;
  grantedAt: string;
  givenName: string | null;
  familyName: string | null;
  lastLoginAt: string | null;
  /** Upload, else IdP picture; null before the first sign-in or with neither. */
  avatarUrl: string | null;
  signedUp: boolean;
  courses: number;
  /**
   * The address is the administrator's (ADR-047, amendment 2026-11-16): the
   * row sets their workspace quota, their workspace is always on
   * (`codespace.enabled` is true) and `PATCH …/codespace` refuses `enabled`.
   */
  admin: boolean;
  /** The online workspace grant (ADR-047 §4); null when the feature is off (`CODESPACE_URL` empty). */
  codespace: TeacherCodespaceGrant | null;
}
