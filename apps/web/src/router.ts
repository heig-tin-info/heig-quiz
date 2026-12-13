import { useCallback, useEffect, useRef, useState } from "react";

import { LOGIN_REFUSED_PATH, SEB_QUIT_PATH, encodeJournalPath, projectStationPath, safeJournalPath } from "@quiz/contracts";
import { COURSE_TABS, type AdminTab, type ClassroomQueryTab, type CourseTab } from "@quiz/domain";

import { build, useHold } from "./build";
import type { RepoFilter } from "./project/projectPage";

const isCourseTab = (s: string | undefined): s is CourseTab =>
  (COURSE_TABS as readonly (string | undefined)[]).includes(s);

/**
 * Minimal history-backed router: every in-app navigation pushes a real URL,
 * so the browser (and mouse) back/forward buttons work, and deep links
 * survive a reload (the server falls back to index.html for non-API GETs).
 */
export type Route =
  | { view: "home" }
  | { view: "settings" }
  /** What's new on the platform (ADR-087), every entry the reader may see. */
  | { view: "whatsNew" }
  /**
   * `tab`: the Administration tab to open on (a system alert opens the
   * System status). Written into `?tab=` only: `parsePath` never reads it
   * back, the page reads it off the query string, like the classroom's.
   */
  | { view: "admin"; tab?: AdminTab }
  /**
   * One course, in tabs: its classrooms, its evaluation templates, its
   * linked pools, its members and its settings (F-ORG-12). `tab` absent is
   * the classrooms. The Courses row stays lit: it is a page of that section,
   * as a pool is one of the pools'.
   */
  | { view: "course"; id: string; tab?: CourseTab }
  /**
   * One evaluation template of a course, edited in place (F-EVAL-25). A page
   * of its course, so the Courses row stays lit too.
   */
  | { view: "template"; id: string }
  /**
   * `tab`: the section to open on (the launch checklist's "Roster" link,
   * #152), carried in `?tab=` like the page's own tabs; `parsePath` never
   * sees it, the page reads it off the query string. Without one, the
   * classroom opens on its evaluations.
   */
  | { view: "classroom"; id: string; tab?: ClassroomQueryTab }
  /**
   * The teacher's "right now" classrooms (#449): the list the sidebar holds
   * under its Classrooms heading, as a page of its own for the phone, whose
   * bottom bar leaves no drawer to hold it.
   */
  | { view: "classrooms" }
  /**
   * The student's Courses (F-ORG-14, D07; a page of the classroom merge,
   * ADR-035, `docs/merge/05-web.md` §5.2): their classrooms, each card opening
   * the classroom's page. `/courses` alone; `/courses/:id` is a teacher's course.
   */
  | { view: "studentCourses" }
  /**
   * The student's Grades (F-ORG-14, F-RES-04): their finished work, by
   * classroom, `/grades`. The bottom bar's and the sidebar's Grades slot.
   */
  | { view: "studentGrades" }
  /**
   * The teacher classroom's Settings tab (F-ORG-13, D24): GitHub, Journal,
   * rename… `connect` opens its "Connect to GitHub" sheet (`?connect=1`,
   * M2-07), for a page that needs the classroom connected (M3-11).
   */
  | { view: "classroomSettings"; id: string; connect?: true }
  /**
   * The classroom's journal, both roles (F-JRN-07): `path` is the page's
   * journal path, DECODED (`20-semaine 2/10-tableaux.md`), absent for the
   * journal's home. The address encodes each segment on its own.
   */
  | { view: "classroomJournal"; id: string; path?: string }
  /** The classroom's Grades tab: the teacher's export, the student's table (§5.2). */
  | { view: "classroomGrades"; id: string }
  /**
   * The class insights of a classroom (ADR-150), a page of its Grades tab:
   * the staff's only — a student, or a teacher in the student view, gets the
   * home. The student it follows rides in `?student=`, which the page reads.
   */
  | { view: "classroomInsights"; id: string }
  /**
   * The course owner's unlock of a classroom's student rows for one
   * connected assistant (ADR-151 §6, §7), the link an assistant hands the
   * teacher. `connection` (`o.<grant>` or `t.<token>`) rides in
   * `?connection=`; `parsePath` never reads it, the page does. Staff only.
   */
  | { view: "classroomInsightsUnlock"; id: string; connection?: string }
  /**
   * The classroom's Groups tab (ADR-070, M3-16a): its group sets, the staff's
   * only — a student, or a teacher in the student view, gets the home.
   */
  | { view: "classroomGroups"; id: string }
  /**
   * One group set of a classroom (ADR-070 §3): its students in no group and
   * its groups. `fromProject`, the project page it was opened from, is
   * carried in `?fromProject=` (as the question editor's `from`) so the way
   * back survives a reload; the page reads it off the query string,
   * `parsePath` never sees it.
   */
  | { view: "groupSet"; classroomId: string; id: string; fromProject?: string }
  /**
   * One project, the staff's page (F-PROJ-13, M3-12; `project/ProjectPage`).
   * `tab` and `filter` (a tile's sub-figure, `RepoFilter`) are written into
   * `?tab=` and `?filter=` only, the way back from a repository's page —
   * and the Grading tab on its contested repositories (`contested`, ADR-139
   * §13), the `project_contestation_filed` notification's link; `at`, the
   * student's page scrolled to its criteria (`?at=criteria`), the answer's.
   * `parsePath` never reads them back, the page reads them off the query.
   */
  | { view: "project"; id: string; tab?: "repositories" | "grading"; filter?: RepoFilter | "contested"; at?: "criteria" }
  /**
   * One row of a project's Repositories tab, its own page (ADR-137,
   * `project/RepoPage`): `rowId` is its repository's id, else — a row not
   * accepted yet — its group's or its student's roster line's. `filter`,
   * the table's filter it was opened under, rides in `?filter=` for its
   * previous and next.
   */
  | { view: "projectRepo"; id: string; rowId: string; filter?: RepoFilter }
  /** The grading screen of a project graded by criteria (ADR-106 §8; `project/grading/ProjectGradingPage`); `?repo=` the repository on screen. */
  | { view: "projectGrading"; id: string }
  /** One survey: the staff's page, or the student's answering screen (ADR-153; `survey/SurveyPage`, `survey/StudentSurveyPage`). */
  | { view: "survey"; id: string }
  /** A closed survey's results projected in class (ADR-153 §21; `survey/SurveyPresentation`). */
  | { view: "surveyPresentation"; id: string }
  /** Any survey as its students answer it, the staff's preview (ADR-153 §8, amended 2026-12-13; `survey/SurveyPreview`). */
  | { view: "surveyPreview"; id: string }
  /**
   * A kiosk station's project sitting (ADR-089 §3): the bar and the framed
   * workspace, for a `kiosk` session confined to that project only. Its
   * own address, so the API widens the CSP's `frame-src` there alone (§10).
   */
  | { view: "projectStation"; id: string }
  /**
   * A new project in one classroom (F-PROJ-01): where "New ▾ › Project" leads
   * on a connected classroom (M3-10), M3-11's form (`project/NewProjectPage`).
   */
  | { view: "projectNew"; classroomId: string }
  /**
   * Every evaluation and poll the teacher manages, across classrooms (#190):
   * a table, cards or a week-by-week schedule, "Live now" on top.
   */
  | { view: "activities" }
  /** The teacher's question pools (WP7). */
  | { view: "pools" }
  /**
   * `tab`: the pool's tab to open on (the editor's AI card links to the
   * "LLM review", ADR-082). Written into `?tab=` only, like the classroom's:
   * `parsePath` never reads it back, the page reads it off the query string.
   */
  | { view: "pool"; id: string; tab?: "review" }
  /** The categories of one pool, as a tree to rename, move and reorder. */
  | { view: "poolCategories"; id: string }
  /**
   * `from`: the evaluation the editor was opened from (issue #127), carried
   * in `?from=` so the way back survives a reload; `fromTemplate`, likewise,
   * a template (F-EVAL-25), in `?fromTemplate=`; `fromGrading` and `item`,
   * the grading screen of an evaluation and the question it was on (ADR-044,
   * addendum). The editor reads them off the query string
   * (`useSearchParam`); `parsePath` never sees them.
   */
  | ({ view: "question"; id: string } & QuestionOrigin)
  /**
   * What a student would see for ONE question, in a page of its own
   * (docs/spec/08 §8.2, "See what the student sees"). The editor opens it in
   * a new tab, so the draft the teacher is writing stays where it was.
   */
  | { view: "questionPreview"; id: string }
  // WP9: student player
  /**
   * The student's attempt: the server decides between the lobby and the
   * player. `practice`: a practice attempt on an exercise that is over
   * (ADR-122, `/take/:id/practice`), the ready screen or the player.
   */
  | { view: "attempt"; evaluationId: string; practice?: true }
  // WP8: evaluation + dashboard
  /** The three-step configuration; the step lives in `?step=`. */
  | { view: "evaluation"; id: string }
  /** The live grid of one evaluation. */
  | { view: "live"; id: string }
  /**
   * The teacher walks the whole evaluation as a student, statelessly, and
   * gets the full correction (issue #75). Opened in a new tab from the
   * evaluation page, so the configuration stays open beside it.
   */
  | { view: "evaluationPreview"; id: string }
  /**
   * The same walk of a course's evaluation template (F-EVAL-25), opened in a
   * new tab from the template's editor.
   */
  | { view: "templatePreview"; id: string }
  /**
   * ADR-125: a staff member types in one student's paper copy, in the
   * player, and hands it in once. `user`, `date` and the paper `variant`
   * printed on the copy (ADR-148) travel as `?user=`, `?date=` and
   * `?variant=`; the page reads them back from the address.
   */
  | { view: "paperEntry"; evaluationId: string; user?: string; date?: string; variant?: number }
  /** The poll launcher: pick or write the question, then the wall (F-LIVE-13). */
  | { view: "polls" }
  /** The projection of a poll: the question, the tally, the QR (F-LIVE-14). */
  | { view: "poll"; id: string }
  /** A brainstorm's moderation board, in a tab beside the wall (ADR-071). */
  | { view: "pollModerate"; id: string }
  /** A participant joining a poll by its session code — with or without an account. */
  | { view: "join"; code: string }
  /**
   * The OAuth consent page (ADR-023): an MCP client such as claude.ai asks to
   * act for the teacher. `id` is the pending request, or `invalid` when the
   * server refused the request before it could be trusted (`?reason=`).
   */
  | { view: "oauthConsent"; id: string }
  /**
   * The Teams link page (ADR-030): the HEIG Quiz tab in Teams opens it in the
   * browser with the pending link's one-time token in `?token=`, which the
   * page reads itself.
   */
  | { view: "teamsLink" }
  /**
   * The HEIG Quiz tab INSIDE Teams (ADR-030): rendered with no session at
   * all — Teams frames it, and the platform's cookies do not follow.
   */
  | { view: "teamsTab" }
  /**
   * A kiosk station's screen (ADR-051 §7): a school Chromebook locked on
   * `/kiosk` attests itself, then shows its code and QR until a phone pairs
   * it. Drawn with no session and without waiting on `/me` (App.tsx).
   */
  | { view: "kiosk" }
  /** The `.seb`'s quit link outside SEB, drawn with no session (ADR-027). */
  | { view: "sebQuit" }
  /**
   * A sign-in the OIDC callback refused (ADR-111 §6), `?reason=` read by the
   * page itself: drawn with no session and without waiting on `/me`.
   */
  | { view: "loginRefused" }
  /**
   * The public discovery page: what Quiz is, for someone with no account.
   * Drawn with no session and without waiting on `/me` (App.tsx).
   */
  | { view: "discover" }
  /**
   * The "Data and privacy" page (N-DATA-07): static, the same for everyone.
   * Drawn with no session and without waiting on `/me` (App.tsx).
   */
  | { view: "privacy" }
  /**
   * The phone's half of the pairing (ADR-051 §7): the code of the station in
   * front of the student, from the QR (`?code=`, which the page reads itself)
   * or typed; then the exam to open there.
   */
  | { view: "pair" }
  // WP10: grading + results
  /**
   * The teacher's grading panel for one evaluation; `item`, the question it
   * opens on, travels in `?item=` (the panel reads and keeps it there), and
   * `filter`, the contested answers only (ADR-139), in `?filter=contested`
   * — the link of the `contestation_filed` notification and its e-mail.
   */
  | { view: "grading"; evaluationId: string; item?: string; filter?: "contested" }
  /** The teacher's results table for one evaluation. */
  | { view: "results"; evaluationId: string }
  /** The correction of a graded evaluation, projected in class (F-RES-03, ADR-033). */
  | { view: "correction"; evaluationId: string }
  /** The student's own feedback on one finished attempt (the ONE such page). */
  | { view: "feedback"; attemptId: string }
  /** The student's drill (ADR-041, #317): today's session and the classrooms it draws from. */
  | { view: "drill" }
  /** Targeted revision of one concept of a classroom's course (ADR-115): its own screen, from the drill. */
  | { view: "revise"; classroomId: string }
  /** Development only: the gallery of the shared primitives (App.tsx gates it). */
  | { view: "devUi" };

/**
 * The query parameters that tell the question editor where it was opened
 * from, and on which item: one list, which the route writes in one loop and
 * the editor reads (`QuestionEditor`'s `ORIGINS`).
 */
export const QUESTION_ORIGIN_PARAMS = [
  "from",
  "fromTemplate",
  "fromGrading",
  "fromPreview",
  "fromTemplatePreview",
  "item",
] as const;
export type QuestionOrigin = Partial<Record<(typeof QUESTION_ORIGIN_PARAMS)[number], string>>;

/** The one member of `Route` whose `view` is `V`. */
export type RouteOf<V extends Route["view"]> = Extract<Route, { view: V }>;

/**
 * The teacher sidebar's sections (`Shell`'s `Nav`): the row that stays lit
 * while a view is up. The student's sidebar is lit by `bottomSlot` instead.
 */
export type NavSection = "home" | "activities" | "pools" | "polls" | "admin";

/**
 * The slots of the bottom bar on a phone (`bottomNavSlots.ts`): the
 * student's (#191), which the student's desktop sidebar mirrors, and the
 * teacher's (#449), Polls in the middle.
 */
export type StudentSlotId = "activities" | "courses" | "drill" | "grades" | "profile";
export type TeacherSlotId = "activities" | "courses" | "polls" | "classrooms" | "profile";
export type BottomSlotId = StudentSlotId | TeacherSlotId;

/**
 * Everything the app knows about one view, in one place: how it is written
 * as a path, how a path is recognized as it, whether a student has a screen
 * for it, and where it sits in the navigation. `path` and `match` are methods (not arrow properties) so a
 * spec for one view is usable where a spec for any view is expected.
 */
export interface RouteSpec<V extends Route["view"]> {
  path(route: RouteOf<V>): string;
  /** The route this path names, or `null` when it is not this view's. */
  match(parts: string[]): RouteOf<V> | null;
  /**
   * A student (or a teacher in student view) has a screen for this view.
   * Everything else falls through to the student home (`studentView.ts`).
   */
  studentSafe: boolean;
  /** The sidebar row lit while this view is up; absent when none is. */
  section?: NavSection;
  /**
   * The bottom bar's slot lit while this view is up, in each UI. A view
   * without one for the UI on screen has no bar there (DESIGN.md, "The
   * bottom bar (phone)").
   */
  bottomSlot?: { student?: StudentSlotId; teacher?: TeacherSlotId };
  /**
   * Present on the teacher screens of ONE evaluation that link to each other
   * (the palette's "grading" and "results" entries): the evaluation's id.
   */
  evaluationId?(route: RouteOf<V>): string;
  /**
   * What's new may open its dialog over this view (ADR-087): the home and the
   * lists a visit starts from. Absent everywhere else — an attempt, a live
   * run, a poll, a drill, a correction, a preview, an editor is never
   * interrupted, and a new view stays out until it says so.
   */
  whatsNew?: true;
  /**
   * The student answers here, and the page holds what the server has not yet
   * acknowledged: an attempt (lobby, player, end), the drill, a poll. A newer
   * build never replaces it by a full load (ADR-110).
   */
  answering?: true;
}

/** A view whose path is one fixed segment (`/settings`, `/polls`, …), whatever follows it. */
function fixed<V extends Route["view"]>(
  segment: string,
  route: RouteOf<V>,
  studentSafe = false,
): RouteSpec<V> {
  return {
    path: () => `/${segment}`,
    match: ([head]) => (head === segment ? route : null),
    studentSafe,
  };
}

type EvaluationTailView =
  | "live"
  | "poll"
  | "pollModerate"
  | "grading"
  | "results"
  | "correction"
  | "evaluationPreview";

/** `/evaluations/:id/<tail>`: one of the screens that hang off an evaluation. */
function evaluationTail<V extends EvaluationTailView>(
  tail: string,
  make: (id: string) => RouteOf<V>,
  extra: NoInfer<Pick<RouteSpec<V>, "section" | "evaluationId" | "bottomSlot">> = {},
): RouteSpec<V> {
  return {
    path: (route) => `/evaluations/${evaluationIdOf(route)}/${tail}`,
    match: ([head, id, rest]) => (head === "evaluations" && id && rest === tail ? make(id) : null),
    studentSafe: false,
    ...extra,
  };
}

/** The evaluation a screen of the evaluation family belongs to. */
function evaluationIdOf(route: RouteOf<EvaluationTailView | "evaluation">): string {
  return "id" in route ? route.id : route.evaluationId;
}

/**
 * The route table: ONE entry per member of `Route`. The mapped type makes a
 * view added to the union and forgotten here a compile error, and
 * `router.test.ts` walks the table against the union as well.
 *
 * `parsePath` asks the entries IN THIS ORDER and takes the first match. Most
 * are told apart by their first segment and could sit anywhere; order
 * matters in a family with a catch-all, the evaluation's first: `evaluation`
 * accepts ANY tail after the id — an unknown tail lands on the configuration screen
 * rather than on the home — so it comes after `live`, `poll`, `grading`,
 * `results` and `evaluationPreview`. The classroom's tabs and a group set
 * precede `classroom` for the same reason, and `templatePreview` precedes
 * `template`. `home`
 * matches nothing: it is the fallback.
 */
export const ROUTES: { readonly [V in Route["view"]]: RouteSpec<V> } = {
  home: {
    whatsNew: true,
    path: () => "/",
    match: () => null,
    studentSafe: true,
    section: "home",
    bottomSlot: { student: "activities", teacher: "courses" },
  },
  settings: {
    ...fixed("settings", { view: "settings" }, true),
    bottomSlot: { student: "profile", teacher: "profile" },
  },
  whatsNew: {
    ...fixed("whats-new", { view: "whatsNew" }, true),
    bottomSlot: { student: "profile", teacher: "profile" },
  },
  // On a phone, Administration is a row of the settings (#449).
  admin: {
    ...fixed("admin", { view: "admin" }),
    path: (r) => `/admin${r.tab ? `?tab=${r.tab}` : ""}`,
    section: "admin",
    bottomSlot: { teacher: "profile" },
  },
  course: {
    whatsNew: true,
    path: (r) => `/courses/${r.id}${r.tab && r.tab !== "classrooms" ? `/${r.tab}` : ""}`,
    // An unknown tail is the course's classrooms, never the home. The
    // former Conditions tab is a section of the settings now (F-ORG-16):
    // its old links land there.
    match: ([head, id, tail]) =>
      head === "courses" && id
        ? tail === "conditions"
          ? { view: "course", id, tab: "settings" }
          : isCourseTab(tail) && tail !== "classrooms"
            ? { view: "course", id, tab: tail }
            : { view: "course", id }
        : null,
    studentSafe: false,
    section: "home",
    bottomSlot: { teacher: "courses" },
  },
  // Before `template`, which takes any tail after the id.
  templatePreview: {
    path: (r) => `/templates/${r.id}/preview`,
    match: ([head, id, tail]) =>
      head === "templates" && id && tail === "preview" ? { view: "templatePreview", id } : null,
    studentSafe: false,
  },
  template: {
    path: (r) => `/templates/${r.id}`,
    match: ([head, id]) => (head === "templates" && id ? { view: "template", id } : null),
    studentSafe: false,
    section: "home",
    bottomSlot: { teacher: "courses" },
  },
  // F-ORG-14 (D07): `/courses` alone, the student's classrooms. A teacher's
  // Courses is the home; `/courses/:id` is one course (above). A student's
  // sidebar lights its Courses row through the slot.
  studentCourses: {
    whatsNew: true,
    path: () => "/courses",
    match: ([head, id]) => (head === "courses" && !id ? { view: "studentCourses" } : null),
    studentSafe: true,
    bottomSlot: { student: "courses", teacher: "courses" },
  },
  // F-ORG-14, F-RES-04: the student's finished work, every classroom's. A
  // teacher's UI has no page of its own here; it gets the home.
  studentGrades: {
    ...fixed("grades", { view: "studentGrades" }, true),
    bottomSlot: { student: "grades", teacher: "courses" },
  },
  // The classroom's tabs that are routes (§5.2). Before `classroom`, which
  // takes any tail after the id.
  classroomSettings: {
    path: (r) => `/classrooms/${r.id}/settings${r.connect ? "?connect=1" : ""}`,
    match: ([head, id, tail]) =>
      head === "classrooms" && id && tail === "settings" ? { view: "classroomSettings", id } : null,
    studentSafe: false,
    bottomSlot: { teacher: "classrooms" },
  },
  // M3-10: "New ▾ › Project" on a connected classroom, M3-11's form. In
  // every build since M3-12 shipped the page it lands on.
  projectNew: {
    path: (r) => `/classrooms/${r.classroomId}/projects/new`,
    match: ([head, id, tail, leaf]) =>
      head === "classrooms" && id && tail === "projects" && leaf === "new"
        ? { view: "projectNew", classroomId: id }
        : null,
    studentSafe: false,
    bottomSlot: { teacher: "classrooms" },
  },
  classroomJournal: {
    path: (r) => `/classrooms/${r.id}/journal${r.path ? `/${encodeJournalPath(r.path)}` : ""}`,
    match: ([head, id, tail, ...rest]) => {
      if (head !== "classrooms" || !id || tail !== "journal") return null;
      const path = journalPathOf(rest);
      return path === undefined ? { view: "classroomJournal", id } : { view: "classroomJournal", id, path };
    },
    studentSafe: true,
    bottomSlot: { student: "courses", teacher: "classrooms" },
  },
  // ADR-070 (M3-16a): a group set, then the Groups tab that lists them, in
  // every build. A set's page is the staff's: a student's UI gets the home.
  // The Groups tab is role-dispatched like the classroom (F-PROJ-22, M3-17):
  // the student's page of it lists the sets they form their group in.
  groupSet: {
    path: (r) =>
      `/classrooms/${r.classroomId}/groups/${r.id}${r.fromProject ? `?fromProject=${encodeURIComponent(r.fromProject)}` : ""}`,
    match: ([head, classroomId, tail, id]) =>
      head === "classrooms" && classroomId && tail === "groups" && id ? { view: "groupSet", classroomId, id } : null,
    studentSafe: false,
    bottomSlot: { teacher: "classrooms" },
  },
  classroomGroups: {
    path: (r) => `/classrooms/${r.id}/groups`,
    match: ([head, id, tail, leaf]) =>
      head === "classrooms" && id && tail === "groups" && leaf === undefined ? { view: "classroomGroups", id } : null,
    studentSafe: true,
    bottomSlot: { student: "courses", teacher: "classrooms" },
  },
  // ADR-150: the class insights, under the Grades tab's address, and
  // ADR-151's unlock under theirs; the tab itself takes no other tail.
  classroomInsightsUnlock: {
    path: (r) => `/classrooms/${r.id}/grades/insights/unlock${r.connection ? `?connection=${encodeURIComponent(r.connection)}` : ""}`,
    match: ([head, id, tail, leaf, end]) =>
      head === "classrooms" && id && tail === "grades" && leaf === "insights" && end === "unlock"
        ? { view: "classroomInsightsUnlock", id }
        : null,
    studentSafe: false,
    bottomSlot: { teacher: "classrooms" },
  },
  classroomInsights: {
    path: (r) => `/classrooms/${r.id}/grades/insights`,
    match: ([head, id, tail, leaf, end]) =>
      head === "classrooms" && id && tail === "grades" && leaf === "insights" && end === undefined ? { view: "classroomInsights", id } : null,
    studentSafe: false,
    bottomSlot: { teacher: "classrooms" },
  },
  classroomGrades: {
    path: (r) => `/classrooms/${r.id}/grades`,
    match: ([head, id, tail, leaf]) =>
      head === "classrooms" && id && tail === "grades" && leaf === undefined ? { view: "classroomGrades", id } : null,
    studentSafe: true,
    bottomSlot: { student: "courses", teacher: "classrooms" },
  },
  // Role-dispatched (F-ORG-15): the teacher's classroom, or the student's page
  // of it (M5-02), whose Activities tab it is.
  classroom: {
    whatsNew: true,
    path: (r) => `/classrooms/${r.id}${r.tab ? `?tab=${r.tab}` : ""}`,
    match: ([head, id]) => (head === "classrooms" && id ? { view: "classroom", id } : null),
    studentSafe: true,
    bottomSlot: { student: "courses", teacher: "classrooms" },
  },
  // #449: `/classrooms` alone, the teacher's "right now" list. A student's
  // classrooms are their Courses (`/courses`): their UI gets the home.
  classrooms: {
    whatsNew: true,
    path: () => "/classrooms",
    match: ([head, id]) => (head === "classrooms" && !id ? { view: "classrooms" } : null),
    studentSafe: false,
    bottomSlot: { teacher: "classrooms" },
  },
  // F-PROJ-13 (M3-12): the staff's project page. One
  // address, two pages (F-PROJ-15, M3-13): a student, a teacher in the
  // student view and an impersonation get the student's project, under the
  // Courses slot like the classroom's pages it hangs off.
  project: {
    path: (r) =>
      withQuery(`/projects/${r.id}`, { ...(r.tab ? { tab: r.tab } : {}), ...(r.filter ? { filter: r.filter } : {}), ...(r.at ? { at: r.at } : {}) }),
    match: ([head, id, tail]) =>
      head === "projects" && id && tail === undefined ? { view: "project", id } : null,
    studentSafe: true,
    section: "activities",
    bottomSlot: { student: "courses", teacher: "activities" },
  },
  // ADR-137: one repository of the project, the staff's page, a tail of the project.
  projectRepo: {
    path: (r) => withQuery(`/projects/${r.id}/repos/${r.rowId}`, r.filter ? { filter: r.filter } : undefined),
    match: ([head, id, tail, rowId, rest]) =>
      head === "projects" && id && tail === "repos" && rowId && rest === undefined ? { view: "projectRepo", id, rowId } : null,
    studentSafe: false,
    section: "activities",
    bottomSlot: { teacher: "activities" },
  },
  // ADR-153: one address, two pages, as a project's: the staff's survey
  // page, and the student's answering screen (a student, a teacher in the
  // student view, an impersonation), under the Courses slot. The student
  // answers there, and the autosave may hold a change: never a full load.
  survey: {
    path: (r) => `/surveys/${r.id}`,
    match: ([head, id, tail]) => (head === "surveys" && id && tail === undefined ? { view: "survey", id } : null),
    studentSafe: true,
    section: "activities",
    bottomSlot: { student: "courses", teacher: "activities" },
    answering: true,
  },
  // ADR-153 §21: the results on a beamer, the staff's; like the correction's, it lights no slot.
  surveyPresentation: {
    path: (r) => `/surveys/${r.id}/present`,
    match: ([head, id, tail, rest]) =>
      head === "surveys" && id && tail === "present" && rest === undefined ? { view: "surveyPresentation", id } : null,
    studentSafe: false,
  },
  // ADR-153 §8 (amended 2026-12-13): the staff's preview of the student's page, drawn like the
  // presentation, outside the frame; it lights no slot either.
  surveyPreview: {
    path: (r) => `/surveys/${r.id}/preview`,
    match: ([head, id, tail, rest]) =>
      head === "surveys" && id && tail === "preview" && rest === undefined ? { view: "surveyPreview", id } : null,
    studentSafe: false,
  },
  // ADR-106 §8: the staff's grading screen of a project graded by criteria, a tail of the project.
  projectGrading: {
    path: (r) => `/projects/${r.id}/grading`,
    match: ([head, id, tail, leaf]) =>
      head === "projects" && id && tail === "grading" && leaf === undefined ? { view: "projectGrading", id } : null,
    studentSafe: false,
    section: "activities",
    bottomSlot: { teacher: "activities" },
  },
  // ADR-089 §3: the station's page of a project, a tail of the project. A kiosk session draws it
  // confined, without the frame; anyone else gets the project's page there, in the frame (`App.tsx`).
  projectStation: {
    path: (r) => projectStationPath(r.id),
    match: ([head, id, tail, leaf]) =>
      head === "projects" && id && tail === "station" && leaf === undefined ? { view: "projectStation", id } : null,
    studentSafe: true,
    // The frame holds the student's open editor: a newer build never reloads it (ADR-110).
    answering: true,
    section: "activities",
    bottomSlot: { student: "courses", teacher: "activities" },
  },
  activities: {
    ...fixed("activities", { view: "activities" }),
    section: "activities",
    bottomSlot: { teacher: "activities" },
  },
  // The phone's bar has no Pools slot: pools are reached from a course, and
  // light its slot (#449). The question editor has no bar at all.
  pools: {
    whatsNew: true,
    path: () => "/pools",
    match: ([head, id]) => (head === "pools" && !id ? { view: "pools" } : null),
    studentSafe: false,
    section: "pools",
    bottomSlot: { teacher: "courses" },
  },
  // Before `pool`, which takes any tail after the id.
  poolCategories: {
    path: (r) => `/pools/${r.id}/categories`,
    match: ([head, id, tail]) =>
      head === "pools" && id && tail === "categories" ? { view: "poolCategories", id } : null,
    studentSafe: false,
    section: "pools",
    bottomSlot: { teacher: "courses" },
  },
  pool: {
    path: (r) => `/pools/${r.id}${r.tab ? `?tab=${r.tab}` : ""}`,
    match: ([head, id]) => (head === "pools" && id ? { view: "pool", id } : null),
    studentSafe: false,
    section: "pools",
    bottomSlot: { teacher: "courses" },
  },
  polls: { ...fixed("polls", { view: "polls" }), section: "polls", bottomSlot: { teacher: "polls" } },
  // `/questions/:id/preview` is the student preview; every other tail is the
  // editor itself (its tab lives in the query string, not in the path).
  question: {
    path: (r) => {
      const query = new URLSearchParams();
      for (const name of QUESTION_ORIGIN_PARAMS) {
        const value = r[name];
        if (value) query.set(name, value);
      }
      const q = query.toString();
      return `/questions/${r.id}${q ? `?${q}` : ""}`;
    },
    match: ([head, id, tail]) =>
      head === "questions" && id && tail !== "preview" ? { view: "question", id } : null,
    studentSafe: false,
    // A question is read inside its pool, not beside it.
    section: "pools",
  },
  questionPreview: {
    path: (r) => `/questions/${r.id}/preview`,
    match: ([head, id, tail]) =>
      head === "questions" && id && tail === "preview" ? { view: "questionPreview", id } : null,
    studentSafe: false,
  },
  // WP9: student player
  attempt: {
    path: (r) => `/take/${r.evaluationId}${r.practice ? "/practice" : ""}`,
    match: ([head, evaluationId, tail]) =>
      head === "take" && evaluationId
        ? tail === "practice"
          ? { view: "attempt", evaluationId, practice: true }
          : { view: "attempt", evaluationId }
        : null,
    studentSafe: true,
    answering: true,
  },
  // A poll's session code, as printed under the QR. Upper-cased so a code
  // typed by hand on a phone survives the keyboard's habits.
  join: {
    path: (r) => `/p/${r.code}`,
    match: ([head, code]) =>
      head === "p" && code ? { view: "join", code: code.toUpperCase() } : null,
    studentSafe: true,
    answering: true,
  },
  // ADR-023: reached from `/app/oauth/authorize`, signed in or not; a student
  // lands on it too and is told it is a teacher's page.
  oauthConsent: {
    path: (r) => `/oauth/authorize/${r.id}`,
    match: ([head, tail, id]) =>
      head === "oauth" && tail === "authorize" && id ? { view: "oauthConsent", id } : null,
    studentSafe: true,
  },
  // ADR-030: opened from the HEIG Quiz tab in Teams, signed in or not, by any role.
  teamsLink: {
    path: () => "/teams/link",
    match: ([head, tail]) => (head === "teams" && tail === "link" ? { view: "teamsLink" } : null),
    studentSafe: true,
  },
  // ADR-030: the tab itself, `/teams` exactly — the manifest's `contentUrl`.
  // `apps/api/src/csp.ts` keys the Teams framing on this exact path.
  teamsTab: {
    path: () => "/teams",
    match: (parts) => (parts.length === 1 && parts[0] === "teams" ? { view: "teamsTab" } : null),
    studentSafe: true,
  },
  // ADR-051 §7: the station's screen, `/kiosk` exactly — the kiosk policy's
  // start URL — and the phone's pairing page.
  kiosk: {
    path: () => "/kiosk",
    match: (parts) => (parts.length === 1 && parts[0] === "kiosk" ? { view: "kiosk" } : null),
    studentSafe: true,
  },
  // ADR-027: `/seb/quit` exactly, the `.seb`'s quit link.
  sebQuit: {
    path: () => SEB_QUIT_PATH,
    match: (parts) => (parts.join("/") === SEB_QUIT_PATH.slice(1) ? { view: "sebQuit" } : null),
    studentSafe: true,
  },
  // ADR-111 §6: where the OIDC callback sends a refused sign-in.
  loginRefused: {
    path: () => LOGIN_REFUSED_PATH,
    match: (parts) => (parts.join("/") === LOGIN_REFUSED_PATH.slice(1) ? { view: "loginRefused" } : null),
    studentSafe: true,
  },
  pair: fixed("pair", { view: "pair" }, true),
  discover: {
    path: () => "/discover",
    match: (parts) => (parts.length === 1 && parts[0] === "discover" ? { view: "discover" } : null),
    studentSafe: true,
  },
  // N-DATA-07: what the platform records, for a student, signed in or not.
  privacy: {
    path: () => "/privacy",
    match: (parts) => (parts.length === 1 && parts[0] === "privacy" ? { view: "privacy" } : null),
    studentSafe: true,
  },
  // WP10: the student's feedback on one attempt — the ONE student results page.
  feedback: {
    path: (r) => `/attempts/${r.attemptId}/feedback`,
    match: ([head, attemptId, tail]) =>
      head === "attempts" && attemptId && tail === "feedback"
        ? { view: "feedback", attemptId }
        : null,
    studentSafe: true,
    bottomSlot: { student: "grades" },
  },
  // ADR-115: targeted revision, under the drill's slot. Before `drill`, which
  // takes whatever follows `/drill`.
  revise: {
    path: (r) => `/drill/classrooms/${r.classroomId}/revise`,
    match: ([head, sub, classroomId, tail]) =>
      head === "drill" && sub === "classrooms" && classroomId && tail === "revise"
        ? { view: "revise", classroomId }
        : null,
    studentSafe: true,
    bottomSlot: { student: "drill" },
    answering: true,
  },
  // ADR-041 (#317): the student's drill, the centre slot of the bottom bar.
  drill: {
    ...fixed("drill", { view: "drill" }, true),
    bottomSlot: { student: "drill" },
    answering: true,
  },
  // WP8 + WP10: ONE place decides what follows an evaluation id, so a new
  // tail is an entry here and nowhere else.
  live: evaluationTail("live", (id) => ({ view: "live", id }), { evaluationId: evaluationIdOf }),
  evaluationPreview: evaluationTail("preview", (id) => ({ view: "evaluationPreview", id })),
  // The projection IS the poll: the launcher's row stays lit while it is up.
  // It is drawn on the whole screen (App.tsx), so no bottom bar shows on it;
  // its moderation board, inside the frame, lights the Polls slot.
  poll: evaluationTail("poll", (id) => ({ view: "poll", id }), { section: "polls" }),
  pollModerate: evaluationTail("moderate", (id) => ({ view: "pollModerate", id }), {
    section: "polls",
    bottomSlot: { teacher: "polls" },
  }),
  grading: {
    ...evaluationTail("grading", (evaluationId) => ({ view: "grading", evaluationId }), {
      evaluationId: evaluationIdOf,
    }),
    path: (r) => {
      const query = new URLSearchParams({
        ...(r.item ? { item: r.item } : {}),
        ...(r.filter ? { filter: r.filter } : {}),
      }).toString();
      return `/evaluations/${r.evaluationId}/grading${query ? `?${query}` : ""}`;
    },
  },
  results: evaluationTail("results", (evaluationId) => ({ view: "results", evaluationId }), {
    evaluationId: evaluationIdOf,
    bottomSlot: { teacher: "activities" },
  }),
  // The results' Questions tab on a beamer: like the poll, it links to none
  // of the screens above.
  correction: evaluationTail("correction", (evaluationId) => ({ view: "correction", evaluationId })),
  // `/evaluations/:id/paper/new?user=&date=&variant=`: before `evaluation`, which takes any tail.
  paperEntry: {
    path: (r) => {
      const query = new URLSearchParams({
        ...(r.user ? { user: r.user } : {}),
        ...(r.date ? { date: r.date } : {}),
        ...(r.variant ? { variant: String(r.variant) } : {}),
      }).toString();
      return `/evaluations/${r.evaluationId}/paper/new${query ? `?${query}` : ""}`;
    },
    match: ([head, evaluationId, tail, sub]) =>
      head === "evaluations" && evaluationId && tail === "paper" && sub === "new"
        ? { view: "paperEntry", evaluationId }
        : null,
    studentSafe: false,
  },
  // After the tails above: this one takes whatever tail is left.
  evaluation: {
    path: (r) => `/evaluations/${r.id}`,
    match: ([head, id]) => (head === "evaluations" && id ? { view: "evaluation", id } : null),
    studentSafe: false,
    evaluationId: evaluationIdOf,
  },
  // Parsed in every build so the route is one pure function; App.tsx is what
  // refuses to render it outside development.
  devUi: {
    path: () => "/dev/ui",
    match: ([head, sub]) => (head === "dev" && sub === "ui" ? { view: "devUi" } : null),
    studentSafe: false,
  },
};

/** Every view, in the order `parsePath` asks them. */
export const ROUTE_VIEWS = Object.keys(ROUTES) as Route["view"][];

/**
 * The spec of `view`, typed for any route. The one cast of the table: the
 * compiler cannot correlate `r.view` with the member of `Route` it selects.
 */
function specOf(view: Route["view"]): RouteSpec<Route["view"]> {
  return ROUTES[view] as RouteSpec<Route["view"]>;
}

export function routeToPath(r: Route): string {
  return specOf(r.view).path(r);
}

/**
 * The bottom bar's slot `route` lights in the UI on screen (the teacher's or
 * the student's), or `null` when the view has no bar there.
 */
export function bottomSlotOf(route: Route, teacherUi: boolean): BottomSlotId | null {
  const slot = specOf(route.view).bottomSlot;
  return (teacherUi ? slot?.teacher : slot?.student) ?? null;
}

/** The sidebar section `route` belongs to, or `null` when it lights no row. */
export function sectionOf(route: Route): NavSection | null {
  return specOf(route.view).section ?? null;
}

/**
 * The evaluation whose teacher screens `route` is one of (configuration,
 * live dashboard, grading, results), or `null` anywhere else — the poll
 * projection included: it hangs off an evaluation but links to none of them.
 */
export function evaluationInView(route: Route): string | null {
  return specOf(route.view).evaluationId?.(route) ?? null;
}

/** Whether the page at `path` (its query aside) is one where the student answers (`RouteSpec.answering`). */
export function answeringAt(path: string): boolean {
  return specOf(parsePath(path.split("?")[0] ?? "").view).answering === true;
}

/** One segment of an address, decoded; a malformed escape is kept as written (the reader then finds no such page). */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * The journal path the segments after `/journal/` name, or undefined — the
 * journal's home — when they name none the journal's routes would serve
 * (`safeJournalPath`, N-SEC-15): a climb, an escaped dot or slash, a control
 * character, a path over the cap. A segment holding an encoded slash is
 * refused outright rather than read as two segments.
 */
function journalPathOf(segments: string[]): string | undefined {
  if (segments.length === 0 || segments.some((s) => /%2f/i.test(s))) return undefined;
  return safeJournalPath(segments.map(decodeSegment).join("/")) ?? undefined;
}

/**
 * The route a path names. Split on `/`, empty segments dropped: a trailing
 * slash, or a doubled one, names the same page. Segments reach `match` as
 * the address wrote them, still encoded; a route whose segment is free text
 * (the journal's path) decodes it itself.
 */
export function parsePath(path: string): Route {
  const parts = path.split("/").filter(Boolean);
  for (const view of ROUTE_VIEWS) {
    const route = specOf(view).match(parts);
    if (route) return route;
  }
  return { view: "home" };
}

/**
 * How a screen moves the app. `replace` swaps the current history entry
 * instead of pushing one: a page that only ever forwards (the player of a
 * finished retake attempt, which goes to the score) must not be a Back
 * target that bounces the student forward again.
 *
 * The router's own resolves true once the app moved, false when the leave
 * guard kept it on the screen (the assistant says which, ADR-080 P2b); a
 * caller that does not care ignores it, and a stand-in may return nothing.
 */
export type Navigate = (r: Route, options?: NavigateOptions) => void | Promise<boolean>;

export interface NavigateOptions {
  replace?: boolean;
  /**
   * Query parameters the route itself does not carry, added to its address
   * (the pool's search `?q=`, a results tab): the assistant's way to open a
   * screen already filtered (ADR-080 P2b). The screen reads them with
   * `useSearchParam`, as it reads its own.
   */
  query?: Readonly<Record<string, string>>;
}

/** `path` with `query` merged into its own query string; a parameter the path sets already is kept. */
export function withQuery(path: string, query: Readonly<Record<string, string>> | undefined): string {
  if (!query || Object.keys(query).length === 0) return path;
  const url = new URL(path, "http://app");
  for (const [name, value] of Object.entries(query)) {
    if (!url.searchParams.has(name)) url.searchParams.set(name, value);
  }
  return url.pathname + url.search;
}

/**
 * What asks before the app leaves a screen that holds unsaved work (the
 * journal's editor, M4-06): resolves true to leave. One at a time — the
 * screen on view — and null while nothing is at stake.
 */
export type LeaveGuard = () => Promise<boolean>;
let leaveGuard: LeaveGuard | null = null;

/**
 * Asks `ask` before any navigation away while `dirty`: an in-app link or
 * `navigate` (held until it answers), Back and Forward (undone, then redone
 * once it answers yes), and a reload or a closed tab (the browser's own
 * prompt, which is all a page may do there).
 */
export function useLeaveGuard(dirty: boolean, ask: LeaveGuard): void {
  const askRef = useRef(ask);
  askRef.current = ask;
  // ADR-110: unsaved work holds this tab on its build until the screen goes.
  useHold(dirty);
  useEffect(() => {
    if (!dirty) return;
    const guard: LeaveGuard = () => askRef.current();
    leaveGuard = guard;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      if (leaveGuard === guard) leaveGuard = null;
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty]);
}

/**
 * Fired by `useSearchParam` right after it rewrote the query string, and by
 * `navigate` once it moved. `history.replaceState` and `pushState` emit no
 * `popstate`, so two hooks reading the same parameter — the sidebar's
 * category tree and the pool page it drives — each kept their own copy and
 * never saw the other's write. One event, dispatched on `window`, is what
 * makes the query string the single source of truth.
 */
const SEARCH_PARAM_EVENT = "quiz:searchparam";

/** The address on view, query included, as the router last showed it. */
const here = () => window.location.pathname + window.location.search;

export function useRoute(): [Route, Navigate] {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname));
  const shown = useRef(here());
  useEffect(() => {
    const onPop = () => {
      const guard = leaveGuard;
      if (guard === null) {
        // ADR-110: a stale tab takes the new build on its way to the next
        // screen; the browser has moved already, so a reload lands there. An
        // anchor of the same page (`#…`) is no new screen.
        if (here() !== shown.current && build.mayLoad(answeringAt(shown.current))) {
          build.load(here(), true);
          return;
        }
        shown.current = here();
        setRoute(parsePath(window.location.pathname));
        return;
      }
      // The browser has moved already: put the page back, then ask.
      window.history.pushState(null, "", shown.current);
      void guard().then((ok) => {
        if (!ok) return;
        leaveGuard = null;
        window.history.back();
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = useCallback<Navigate>((r, options) => {
    const path = withQuery(routeToPath(r), options?.query);
    const go = () => {
      // ADR-110: a stale tab loads the new build with the next screen, never
      // from a page where the student answers nor past a leave guard (its
      // screen holds the build until it unmounts).
      if (path !== here() && build.mayLoad(answeringAt(here()))) {
        build.load(path, options?.replace);
        return;
      }
      // The whole address, query included: a click on the page on view
      // drops its `?tab=` too, and lands where the route says.
      if (path !== here()) {
        if (options?.replace) window.history.replaceState(null, "", path);
        else window.history.pushState(null, "", path);
        // No `popstate` either: without this, a page that stays mounted (one
        // classroom to the next) kept the old address's `?tab=`.
        window.dispatchEvent(new Event(SEARCH_PARAM_EVENT));
      }
      shown.current = here();
      setRoute(r);
    };
    const guard = leaveGuard;
    if (guard === null || path === window.location.pathname) {
      go();
      return Promise.resolve(true);
    }
    return guard().then((ok) => {
      if (!ok) return false;
      leaveGuard = null;
      go();
      return true;
    });
  }, []);
  return [route, navigate];
}

/**
 * One query-string parameter as state (tabs inside a page, the selected
 * category of a pool). Reading survives a reload; writing replaces the entry
 * so Back still leaves the page.
 *
 * It listens to `popstate` — Back and Forward move between pages that carry a
 * `?tab=` of their own, and without this the value stayed on whatever the
 * previous page had selected — and to `SEARCH_PARAM_EVENT`, so every instance
 * on the screen re-reads the URL whenever any of them writes it.
 */
export function useSearchParam(name: string, fallback: string): [string, (v: string) => void] {
  const read = useCallback(
    () => new URLSearchParams(window.location.search).get(name) ?? fallback,
    [name, fallback],
  );
  const [value, setValue] = useState(read);
  useEffect(() => {
    const sync = () => setValue(read());
    window.addEventListener("popstate", sync);
    window.addEventListener(SEARCH_PARAM_EVENT, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(SEARCH_PARAM_EVENT, sync);
    };
  }, [read]);
  const set = useCallback(
    (v: string) => {
      const params = new URLSearchParams(window.location.search);
      if (v === fallback) params.delete(name);
      else params.set(name, v);
      const q = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (q ? `?${q}` : ""));
      setValue(v);
      // After the URL changed, never before: a listener reads `location`.
      window.dispatchEvent(new Event(SEARCH_PARAM_EVENT));
    },
    [name, fallback],
  );
  return [value, set];
}

/**
 * A one-time word a redirect left in the address (`?github=` of a GitHub
 * link, `?reactivated` of a sign-in, `?anonymized` of the landing page): its
 * value, or null, and the address without it, the rest of the query and the
 * fragment kept, so a reload or a shared link never says it again.
 */
export function takeSearchParam(name: string): string | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get(name);
  if (value === null) return null;
  url.searchParams.delete(name);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  return value;
}

/**
 * The first of `names` the address carried when the page loaded, read once
 * and taken out of it by {@link takeSearchParam} after the render (React may
 * run a state initializer twice). Null when none was there.
 */
export function useOneTimeParam(names: readonly string[]): string | null {
  const [found] = useState(() => names.find((n) => new URLSearchParams(window.location.search).has(n)) ?? null);
  useEffect(() => {
    if (found !== null) takeSearchParam(found);
  }, [found]);
  return found;
}
