import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleCheck, LogOut } from "lucide-react";

import { ANONYMIZED_PARAM, type KioskStation, type Me } from "@quiz/contracts";
import { isTrustedClient } from "@quiz/domain";

import { api, useMe, usePublicConfig } from "./api";
import { inSebBrowser, SebQuitButton, SebQuitKeys, SebQuitPage } from "./student/SebQuit";
import { LoginRefusedPage } from "./LoginRefusedPage";
import { toKiosk, useStationSessionWatch } from "./kiosk/navigation";
import { lazyPage } from "./lazyPage";
import { kioskStationKey } from "./queryKeys";
import { build } from "./build";
import { Logo } from "./Header";
import { type Dict, useI18n, useT } from "./i18n";
import { useLiveUpdates } from "./live";
import { FooterCredit } from "./publicPage";
import { useGithubLinkReturn } from "./github/linkReturn";
import { AssistDock } from "./assist/AssistDock";
import { CoachLayer } from "./coach/CoachLayer";
import { FestiveAmbient } from "./festive/festive";
import { useWhatsNew } from "./changelog/useWhatsNew";
import { answeringAt, ROUTES, useOneTimeParam, useRoute, type Navigate, type Route, type RouteOf } from "./router";
import { ImpersonationBanner, Shell, StudentViewBanner } from "./Shell";
import { SuperPowersBanner } from "./SuperPowers";
import {
  enterStudentView,
  leaveStudentView,
  STUDENT_ROUTES,
  studentRouteFor,
  useStudentView,
} from "./studentView";
import { Alert, Button, Card, EmptyState, ErrorText, LinkButton, setDateFormat, Spinner } from "./ui";
import { ReactivatedNotice } from "./AccountAnonymize";

// One chunk per page: a student never downloads the teacher UI and vice versa.
const TeacherHome = lazyPage(() => import("./TeacherHome").then((m) => ({ default: m.TeacherHome })));
// WP9: student player
const StudentHome = lazyPage(() =>
  import("./student/StudentHome").then((m) => ({ default: m.StudentHome })),
);
const AttemptPage = lazyPage(() =>
  import("./student/Attempt").then((m) => ({ default: m.AttemptPage })),
);
const Feedback = lazyPage(() => import("./student/Feedback").then((m) => ({ default: m.Feedback })));
// F-ORG-14, F-ORG-15 (M5-02): the student's Courses and classroom page.
const StudentCourses = lazyPage(() =>
  import("./student/StudentCourses").then((m) => ({ default: m.StudentCourses })),
);
// F-ORG-14, F-RES-04: the student's Grades.
const StudentGrades = lazyPage(() =>
  import("./student/StudentGrades").then((m) => ({ default: m.StudentGrades })),
);
const StudentClassroom = lazyPage(() =>
  import("./student/StudentClassroom").then((m) => ({ default: m.StudentClassroom })),
);
// ADR-041 (#317): the student's drill, its own chunk like every page.
const DrillPage = lazyPage(() => import("./drill/DrillPage").then((m) => ({ default: m.DrillPage })));
// ADR-115: targeted revision, its own screen.
const RevisePage = lazyPage(() => import("./drill/RevisePage").then((m) => ({ default: m.RevisePage })));
const CoursePage = lazyPage(() =>
  import("./course/CoursePage").then((m) => ({ default: m.CoursePage })),
);
const TemplateEditor = lazyPage(() =>
  import("./evaluation/TemplateEditor").then((m) => ({ default: m.TemplateEditor })),
);
const ClassroomView = lazyPage(() =>
  import("./ClassroomView").then((m) => ({ default: m.ClassroomView })),
);
const ClassroomInsights = lazyPage(() =>
  import("./insights/ClassroomInsights").then((m) => ({ default: m.ClassroomInsights })),
);
const InsightsUnlockPage = lazyPage(() =>
  import("./insights/InsightsUnlockPage").then((m) => ({ default: m.InsightsUnlockPage })),
);
const ClassroomsPage = lazyPage(() =>
  import("./course/ClassroomsPage").then((m) => ({ default: m.ClassroomsPage })),
);
// F-PROJ-01 (M3-11): the new project; F-PROJ-13 (M3-12): the project page.
const NewProjectPage = lazyPage(() =>
  import("./project/NewProjectPage").then((m) => ({ default: m.NewProjectPage })),
);
const ProjectPage = lazyPage(() => import("./project/ProjectPage").then((m) => ({ default: m.ProjectPage })));
const ProjectGradingPage = lazyPage(() =>
  import("./project/grading/ProjectGradingPage").then((m) => ({ default: m.ProjectGradingPage })),
);
const RepoPage = lazyPage(() => import("./project/RepoPage").then((m) => ({ default: m.RepoPage })));
// ADR-153: the staff's survey page, and the student's answering screen.
const SurveyPage = lazyPage(() => import("./survey/SurveyPage").then((m) => ({ default: m.SurveyPage })));
const StudentSurveyPage = lazyPage(() => import("./survey/StudentSurveyPage").then((m) => ({ default: m.StudentSurveyPage })));
const SurveyPresentation = lazyPage(() => import("./survey/SurveyPresentation").then((m) => ({ default: m.SurveyPresentation })));
const SurveyPreview = lazyPage(() => import("./survey/SurveyPreview").then((m) => ({ default: m.SurveyPreview })));
const GroupSetPage = lazyPage(() => import("./group/GroupSetPage").then((m) => ({ default: m.GroupSetPage })));
const StudentProjectPage = lazyPage(() =>
  import("./student/StudentProjectPage").then((m) => ({ default: m.StudentProjectPage })),
);
const StationProjectPage = lazyPage(() =>
  import("./kiosk/StationProjectPage").then((m) => ({ default: m.StationProjectPage })),
);
// The pool screens (WP7): the teacher's authoring surface, one chunk each,
// so a student — or a teacher who only runs quizzes — never downloads them.
const PoolsPage = lazyPage(() => import("./pool/PoolsPage").then((m) => ({ default: m.PoolsPage })));
const PoolView = lazyPage(() => import("./pool/PoolView").then((m) => ({ default: m.PoolView })));
const CategoriesPage = lazyPage(() =>
  import("./pool/CategoriesPage").then((m) => ({ default: m.CategoriesPage })),
);
const QuestionEditor = lazyPage(() =>
  import("./question/QuestionEditor").then((m) => ({ default: m.QuestionEditor })),
);
// "See what the student sees" for one question (docs/spec/08 §8.2). Its own
// chunk and its own full-screen page, like the attempt: it IS the player.
const EvaluationPreviewPage = lazyPage(() =>
  import("./preview/EvaluationPreviewPage").then((m) => ({ default: m.EvaluationPreviewPage })),
);
const PaperEntryPage = lazyPage(() =>
  import("./paper/PaperEntryPage").then((m) => ({ default: m.PaperEntryPage })),
);
const StudentPreviewPage = lazyPage(() =>
  import("./question/StudentPreviewPage").then((m) => ({ default: m.StudentPreviewPage })),
);
// WP8: evaluation + dashboard
const EvaluationConfig = lazyPage(() =>
  import("./evaluation/EvaluationConfig").then((m) => ({ default: m.EvaluationConfig })),
);
const LiveDashboard = lazyPage(() =>
  import("./live/LiveDashboard").then((m) => ({ default: m.LiveDashboard })),
);
// WP10: grading + results. Two more page chunks, for the same reason as the
// pool ones: a student never downloads the grading panel, and a teacher who
// only runs quizzes never downloads the results view. (`Feedback` is already
// lazy above: it is the student's page and a teacher only reaches it through
// the student view.)
const GradingPanel = lazyPage(() =>
  import("./grading/GradingPanel").then((m) => ({ default: m.GradingPanel })),
);
const ResultsView = lazyPage(() =>
  import("./results/ResultsView").then((m) => ({ default: m.ResultsView })),
);
const CorrectionProjection = lazyPage(() =>
  import("./results/CorrectionProjection").then((m) => ({ default: m.CorrectionProjection })),
);
const SettingsPage = lazyPage(() => import("./SettingsPage").then((m) => ({ default: m.SettingsPage })));
const WhatsNewPage = lazyPage(() => import("./changelog/WhatsNew").then((m) => ({ default: m.WhatsNewPage })));
// An overlay, not a page: no reload for its chunk (`lazyPage`, ADR-110).
const WhatsNewModal = lazy(() => import("./changelog/WhatsNew").then((m) => ({ default: m.WhatsNewModal })));
const AdminPage = lazyPage(() => import("./AdminPanel").then((m) => ({ default: m.AdminPage })));
// Development only, and absent from the production bundle: behind the
// `import.meta.env.DEV` constant the dynamic import is dead code, so Rollup
// emits no DevGallery chunk at all. `parsePath` still returns the view; its
// entry in `PAGES` renders the teacher home in its place (no redirect).
const DevGallery = import.meta.env.DEV
  ? lazyPage(() => import("./DevGallery").then((m) => ({ default: m.DevGallery })))
  : () => null;

/*
 * Signed-out page. The four decisions, so the door looks like the house:
 * - Type: the drawn wordmark at 220 px over the 16 px step for the tagline;
 *   the mark carries the jump a 28 px title used to carry here.
 * - Color: one accent, the sign-in button. The mark brings its own four
 *   colours, as it does in the sidebar; everything else is fg / fg-muted /
 *   fg-faint.
 * - Space: 24 between the mark and the tagline (one group), 32 before the
 *   action, 48 down to the footer.
 * - Finish: a sheet of paper (`surface` + hairline + card radius) on the warm
 *   canvas. No shadow: it sits in the page flow.
 */
/**
 * What lands on the landing page with a one-time query parameter, said once:
 * a one-time link that was refused, or the end of the session's account.
 */
const LANDING_NOTICES: Readonly<Record<string, readonly [keyof Dict, "error" | "success"]>> = {
  seb: ["seb.invalid", "error"], // ADR-027: a `.seb` launch, in SEB
  impersonation: ["impersonation.invalid", "error"], // ADR-034: an impersonation link
  [ANONYMIZED_PARAM]: ["account.anonymized", "success"], // ADR-117 §5: the account anonymized itself
};

function Landing() {
  const t = useT();
  const param = useOneTimeParam(Object.keys(LANDING_NOTICES));
  const [notice, tone] = param === null ? [null, null] : LANDING_NOTICES[param]!;
  const seb = notice === "seb.invalid" && inSebBrowser();
  // The one unauthenticated endpoint. A failure is not an error state here:
  // the OIDC button is the real door and it is always there.
  const config = usePublicConfig();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-115 rounded-card border border-line bg-surface px-8 py-10 text-center">
        {/* The wordmark IS the name, so it is the heading: the 28 px title
            under it used to say "Quiz" a second time. */}
        <h1>
          <Logo className="mx-auto w-55" />
        </h1>
        <p className="mt-6 text-base leading-relaxed text-fg-muted">{t("landing.tagline")}</p>
        {/* ADR-027: a SEB launch that was refused lands here, in SEB; and
            ADR-034: so does a used or expired impersonation link. */}
        {notice && tone === "error" ? (
          <ErrorText role="alert" className="mt-4">
            {t(notice)}
          </ErrorText>
        ) : null}
        {notice && tone === "success" ? (
          <div className="mt-6 text-left">
            <Alert tone="success" icon={CircleCheck}>
              {t(notice)}
            </Alert>
          </div>
        ) : null}
        {/* ADR-027: inside SEB, signing in is out of its URL filter's reach. */}
        {seb ? (
          <>
            <SebQuitButton size="lg" className="mt-8 w-full" />
            <p className="text-sm">
              <SebQuitKeys />
            </p>
          </>
        ) : (
          <>
            <LinkButton href="/app/auth/login" variant="primary" size="lg" className="mt-8 w-full">
              {t("landing.signin")}
            </LinkButton>
            {config.data?.devLogin ? (
              <>
                <Button
                  variant="secondary"
                  size="lg"
                  className="mt-3 w-full"
                  onClick={() => {
                    window.location.href = "/app/auth/dev";
                  }}
                >
                  {t("landing.devSignin")}
                </Button>
                <p className="mt-2 text-xs text-fg-faint">{t("landing.devHint")}</p>
              </>
            ) : null}
          </>
        )}
      </div>
      {/* Anyone who reaches the door without an account sees what is behind it. */}
      <a
        href="/discover"
        className="group mt-8 inline-flex items-center gap-1.5 text-sm font-medium text-fg-muted transition-colors hover:text-fg"
      >
        {t("landing.discover")}
        <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
      </a>
      <FooterCredit className="mt-12 text-xs text-fg-faint" />
    </main>
  );
}

// The poll screens. The participant page is the ONE route that renders with
// no session at all: a guest who scanned a QR has nothing to log into.
const PollModeration = lazyPage(() =>
  import("./poll/PollModeration").then((m) => ({ default: m.PollModeration })),
);
const PollProjection = lazyPage(() =>
  import("./poll/PollProjection").then((m) => ({ default: m.PollProjection })),
);
const PollJoin = lazyPage(() => import("./poll/PollJoin").then((m) => ({ default: m.PollJoin })));
const OAuthConsent = lazyPage(() => import("./oauth/OAuthConsent").then((m) => ({ default: m.OAuthConsent })));
const TeamsLinkPage = lazyPage(() =>
  import("./notifications/TeamsLinkPage").then((m) => ({ default: m.TeamsLinkPage })),
);
const TeamsTabPage = lazyPage(() =>
  import("./notifications/TeamsTabPage").then((m) => ({ default: m.TeamsTabPage })),
);
// ADR-051 §7: the station's screen (drawn with no session) and the phone's pairing page.
const DiscoverPage = lazyPage(() =>
  import("./discover/DiscoverPage").then((m) => ({ default: m.DiscoverPage })),
);
const PrivacyPage = lazyPage(() =>
  import("./privacy/PrivacyPage").then((m) => ({ default: m.PrivacyPage })),
);
const KioskPage = lazyPage(() => import("./kiosk/KioskPage").then((m) => ({ default: m.KioskPage })));
const PairPage = lazyPage(() => import("./pair/PairPage").then((m) => ({ default: m.PairPage })));
const ActivitiesPage = lazyPage(() =>
  import("./activities/ActivitiesPage").then((m) => ({ default: m.ActivitiesPage })),
);
const PollLauncher = lazyPage(() =>
  import("./poll/PollLauncher").then((m) => ({ default: m.PollLauncher })),
);

/** What every page of the table may need beside its own route. */
interface PageContext {
  me: Me;
  navigate: Navigate;
  /** The teacher UI is on: a teacher or an admin, not in student view. */
  teacherUi: boolean;
  /** A teacher in their own student view (ADR-018). */
  studentView?: boolean;
  /** The frame's Teacher | Student switch, for a teacher and an admin only. */
  onToggleStudentView?: () => void;
}

type Page<V extends Route["view"]> = (route: RouteOf<V>, ctx: PageContext) => ReactNode;

/**
 * The page of every view, ONE entry per member of `Route` (the mapped type
 * makes a missing one a compile error, like `ROUTES` in `routePaths.ts`).
 *
 * The student UI only ever reaches the `studentSafe` entries: `App` sends
 * every other view to `home` first. So a teacher-only entry below can assume
 * the teacher UI, and `home` is the one entry that asks which UI is on.
 */
const PAGES: { readonly [V in Route["view"]]: Page<V> } = {
  home: (_, c) =>
    c.teacherUi ? (
      <TeacherHome navigate={c.navigate} />
    ) : (
      // WP9: student player — the student home is their evaluations.
      <StudentHome me={c.me} navigate={c.navigate} />
    ),
  // #449: on a phone, the bottom bar's Profile also holds Administration and the view switch.
  settings: (_, c) => (
    <SettingsPage
      me={c.me}
      navigate={c.navigate}
      teacherUi={c.teacherUi}
      studentView={c.studentView}
      onToggleStudentView={c.onToggleStudentView}
    />
  ),
  // ADR-087: the history of What's new, from the account menu.
  whatsNew: () => <WhatsNewPage />,
  // WP10: the student's own feedback page, reachable in either UI — a teacher
  // checking the student view opens the same page a student does. It is the
  // ONE student results page: WP9's `/results/:id` is gone.
  // ADR-018 (amended 2026-11-17): a teacher in the student view reads their own walk here, with the class's results one click away.
  feedback: (r, c) => <Feedback attemptId={r.attemptId} navigate={c.navigate} studentView={c.studentView === true} />,
  // ADR-041 (#317): a student page; the teacher UI has no drill of its own.
  drill: (_, c) =>
    c.teacherUi ? <TeacherHome navigate={c.navigate} /> : <DrillPage navigate={c.navigate} />,
  revise: (r, c) =>
    c.teacherUi ? (
      <TeacherHome navigate={c.navigate} />
    ) : (
      <RevisePage classroomId={r.classroomId} navigate={c.navigate} />
    ),
  // WP9: student player — the attempt takes the whole screen (`FULL_SCREEN`).
  attempt: (r, c) => (
    <AttemptPage evaluationId={r.evaluationId} navigate={c.navigate} practice={r.practice === true} />
  ),
  join: (r, c) => <PollJoin code={r.code} me={c.me} navigate={c.navigate} />,
  oauthConsent: (r, c) => <OAuthConsent id={r.id} me={c.me} />,
  teamsLink: (_, c) => <TeamsLinkPage me={c.me} onSettings={() => c.navigate({ view: "settings" })} />,
  teamsTab: () => null,
  kiosk: () => null,
  sebQuit: () => null,
  loginRefused: () => null,
  discover: () => null,
  privacy: () => null,
  pair: (_, c) => <PairPage me={c.me} navigate={c.navigate} />,
  // Invariant 3: the gallery exists in development only. The
  // route parses in every build; this is what refuses to render it.
  devUi: (_, c) => (import.meta.env.DEV ? <DevGallery /> : <TeacherHome navigate={c.navigate} />),
  admin: (_, c) => (c.me.role === "admin" ? <AdminPage /> : <TeacherHome navigate={c.navigate} />),
  course: (r, c) => <CoursePage id={r.id} tab={r.tab} navigate={c.navigate} />,
  template: (r, c) => <TemplateEditor id={r.id} navigate={c.navigate} />,
  // F-ORG-15: one address, two pages; the student's opens on its Activities.
  classroom: (r, c) =>
    c.teacherUi ? (
      <ClassroomView id={r.id} navigate={c.navigate} />
    ) : (
      <StudentClassroom id={r.id} tab="activities" navigate={c.navigate} />
    ),
  // #449: the teacher's "right now" classrooms, the phone bar's Classrooms slot.
  classrooms: (_, c) => <ClassroomsPage navigate={c.navigate} />,
  // F-ORG-14: the student's classrooms. A teacher's Courses is the home.
  studentCourses: (_, c) =>
    c.teacherUi ? <TeacherHome navigate={c.navigate} /> : <StudentCourses navigate={c.navigate} />,
  // F-ORG-14, F-RES-04: the student's finished work. A teacher's grades are per evaluation.
  studentGrades: (_, c) =>
    c.teacherUi ? <TeacherHome navigate={c.navigate} /> : <StudentGrades navigate={c.navigate} />,
  // F-ORG-13 (D24): the teacher classroom's Settings tab, a route of its own.
  classroomSettings: (r, c) => <ClassroomView id={r.id} navigate={c.navigate} routeTab="settings" />,
  // F-JRN-07: both roles, each the Journal tab of their classroom page. The
  // student's asks for the student payload.
  classroomJournal: (r, c) =>
    c.teacherUi ? (
      <ClassroomView id={r.id} navigate={c.navigate} routeTab="journal" journalPath={r.path} />
    ) : (
      <StudentClassroom id={r.id} tab="journal" path={r.path} navigate={c.navigate} />
    ),
  // F-GBOOK-01, F-GBOOK-05 (M5-04): both roles, each the Grades tab of their
  // classroom page; the student's asks for the student payload.
  classroomGrades: (r, c) =>
    c.teacherUi ? (
      <ClassroomView id={r.id} navigate={c.navigate} routeTab="grades" />
    ) : (
      <StudentClassroom id={r.id} tab="grades" navigate={c.navigate} />
    ),
  // ADR-150: the class insights, a page of the Grades tab (staff only).
  classroomInsights: (r, c) => <ClassroomInsights id={r.id} navigate={c.navigate} />,
  // ADR-151: the course owner's unlock of the rows for one assistant (staff only).
  classroomInsightsUnlock: (r, c) => <InsightsUnlockPage id={r.id} navigate={c.navigate} />,
  // ADR-070 (M3-16a): the classroom's Groups tab, a route of its own, and one
  // group set's page. F-PROJ-22 (M3-17): one address, the student's Groups tab
  // for a student, a teacher in the student view, an impersonation.
  classroomGroups: (r, c) =>
    c.teacherUi ? (
      <ClassroomView id={r.id} navigate={c.navigate} routeTab="groups" />
    ) : (
      <StudentClassroom id={r.id} tab="groups" navigate={c.navigate} />
    ),
  // Keyed: one set to the next (a duplicate) starts a fresh page, its write queue included.
  groupSet: (r, c) => <GroupSetPage key={r.id} classroomId={r.classroomId} id={r.id} navigate={c.navigate} />,
  // F-PROJ-13: the staff's project page (M3-12); F-PROJ-15: one address, the
  // student's project for a student, a teacher in the student view, an
  // impersonation (M3-13).
  project: (r, c) =>
    c.teacherUi ? (
      <ProjectPage id={r.id} navigate={c.navigate} />
    ) : (
      <StudentProjectPage id={r.id} navigate={c.navigate} />
    ),
  // ADR-089 §3: a station's project sitting, drawn confined (no frame); anyone else reads the project's own page.
  projectStation: (r, c) =>
    c.me.session?.kind === "kiosk" ? <StationProjectPage id={r.id} /> : renderPage({ view: "project", id: r.id }, c),
  // F-PROJ-01: "New ▾ › Project" (M3-10) leads here, M3-11's form.
  // ADR-106 §8: the grading screen of a project graded by criteria (staff only).
  projectGrading: (r, c) => <ProjectGradingPage id={r.id} navigate={c.navigate} />,
  // ADR-137: one repository of a project (staff only), keyed so the next one starts a fresh page.
  projectRepo: (r, c) => <RepoPage key={r.rowId} projectId={r.id} rowId={r.rowId} navigate={c.navigate} />,
  projectNew: (r, c) => <NewProjectPage classroomId={r.classroomId} navigate={c.navigate} />,
  // ADR-153: keyed, so a duplicate's page starts fresh, its autosave included.
  survey: (r, c) =>
    c.teacherUi ? <SurveyPage key={r.id} id={r.id} navigate={c.navigate} /> : <StudentSurveyPage key={r.id} id={r.id} navigate={c.navigate} />,
  // The projection is for a beamer: no sidebar, no chrome.
  surveyPresentation: (r, c) => <SurveyPresentation id={r.id} navigate={c.navigate} />,
  // ADR-153 §8 (amended 2026-12-13): the student's page under the preview's banner, like the evaluation's preview.
  surveyPreview: (r, c) => <SurveyPreview id={r.id} navigate={c.navigate} />,
  activities: (_, c) => <ActivitiesPage navigate={c.navigate} />,
  polls: (_, c) => <PollLauncher navigate={c.navigate} />,
  // The projection is for a beamer: no sidebar, no chrome.
  poll: (r, c) => <PollProjection id={r.id} navigate={c.navigate} />,
  pollModerate: (r) => <PollModeration id={r.id} />,
  pools: (_, c) => <PoolsPage navigate={c.navigate} />,
  pool: (r, c) => <PoolView id={r.id} navigate={c.navigate} />,
  poolCategories: (r, c) => <CategoriesPage id={r.id} navigate={c.navigate} />,
  // One editor per question: a draft still in its autosave delay is sent by
  // the editor it was typed in, to its own question, never to the next one.
  question: (r, c) => <QuestionEditor key={r.id} id={r.id} navigate={c.navigate} />,
  // The student preview of ONE question: the player, and therefore the whole
  // screen, for exactly the reason the attempt takes it — a preview framed by
  // the teacher's sidebar previews the wrong thing.
  questionPreview: (r) => <StudentPreviewPage id={r.id} />,
  // WP8: evaluation + dashboard
  evaluation: (r, c) => <EvaluationConfig id={r.id} navigate={c.navigate} />,
  live: (r, c) => <LiveDashboard id={r.id} navigate={c.navigate} />,
  // The whole evaluation as a student gets it, statelessly (issue #75): the
  // player, and therefore the whole screen, like the question preview.
  evaluationPreview: (r, c) => <EvaluationPreviewPage id={r.id} navigate={c.navigate} />,
  // The same walk of a course's template (F-EVAL-25), from the template's editor.
  templatePreview: (r, c) => <EvaluationPreviewPage kind="template" id={r.id} navigate={c.navigate} />,
  // ADR-125: one student's paper copy typed in, in the player — the whole screen, like the preview.
  paperEntry: (r, c) => <PaperEntryPage evaluationId={r.evaluationId} navigate={c.navigate} />,
  // WP10: grading + results
  grading: (r, c) => <GradingPanel evaluationId={r.evaluationId} navigate={c.navigate} />,
  results: (r, c) => <ResultsView evaluationId={r.evaluationId} navigate={c.navigate} />,
  // The projection is for a beamer: no sidebar, no chrome.
  correction: (r, c) => <CorrectionProjection evaluationId={r.evaluationId} navigate={c.navigate} />,
};

/** The page of `route` (the one cast of the table, as in `routePaths.ts`). */
function renderPage(route: Route, ctx: PageContext): ReactNode {
  return (PAGES[route.view] as Page<Route["view"]>)(route, ctx);
}

/**
 * The views drawn on the whole screen, with no sidebar. The attempt: a zen
 * player beside a navigation sidebar is not a zen player, and an exam is the
 * one place the rest of the app must go away. The question, evaluation and survey previews,
 * for the same reason. The poll, correction and survey projections, for a beamer. And the join page, which a
 * guest with no account reaches as well.
 */
const FULL_SCREEN: ReadonlySet<Route["view"]> = new Set([
  "attempt",
  "questionPreview",
  "evaluationPreview",
  "templatePreview",
  "paperEntry",
  "poll",
  "correction",
  "surveyPresentation",
  "surveyPreview",
  "join",
  "oauthConsent",
  "teamsLink",
  "pair",
]);

/**
 * The views drawn inside the frame but WITHOUT the reading-width cap of the
 * shell. The live dashboard: its grid is a matrix that grows with the
 * number of questions, and at 70 rem it scrolled sideways between two empty
 * margins (#93). The pool: it keeps the cap itself, and widens past it by the
 * width of the question pane when that pane docks beside the list. The
 * grading screen: the same, by the width of the answer pane beside its
 * table; an evaluation's and a template's editor, by the item preview beside
 * their question list. Every other page keeps the cap.
 */
const WIDE: ReadonlySet<Route["view"]> = new Set([
  "live",
  "pool",
  "grading",
  "evaluation",
  "template",
]);

/**
 * The views where a notification arriving never toasts (ADR-030 §h): every
 * full-screen one — an attempt, a preview, a projection on a beamer — and
 * the live dashboard, which a teacher may be projecting too. The bell still
 * counts what arrives.
 */
const QUIET: ReadonlySet<Route["view"]> = new Set([...FULL_SCREEN, "live"]);

/**
 * No session. The participant of an anonymous poll may have no account
 * (`settings.poll.anonymous`: the poll belongs to no classroom), and the page
 * itself sends to login for a classroom's poll.
 * The OAuth consent page and the Teams link page are the others: each
 * offers the sign-in with a `next` back to itself. Everything else is the landing page.
 */
function SignedOut({ route, navigate }: { route: Route; navigate: (r: Route) => void }) {
  if (route.view === "join") {
    return (
      <Suspense fallback={<Spinner className="py-24" />}>
        <PollJoin code={route.code} me={null} navigate={navigate} />
      </Suspense>
    );
  }
  // The Teams link page (ADR-030) signs in and comes back to itself too.
  if (route.view === "teamsLink") {
    return (
      <Suspense fallback={<Spinner className="py-24" />}>
        <TeamsLinkPage me={null} />
      </Suspense>
    );
  }
  // The phone's pairing page (ADR-051 §7) signs in and comes back with its code.
  if (route.view === "pair") {
    return (
      <Suspense fallback={<Spinner className="py-24" />}>
        <PairPage me={null} />
      </Suspense>
    );
  }
  // A kiosk station whose session just ended (ADR-051 §7) goes back to its
  // pairing screen rather than to a sign-in nobody can use there.
  if (route.view === "attempt" || route.view === "projectStation") return <StationOrLanding />;
  // An assistant's sign-in (ADR-023) must come back to its consent page.
  if (route.view === "oauthConsent") {
    return (
      <Suspense fallback={<Spinner className="py-24" />}>
        <OAuthConsent id={route.id} me={null} />
      </Suspense>
    );
  }
  return <Landing />;
}

/**
 * A signed-out `/take/:id`. On a kiosk station — the browser holds the
 * station's cookie, which only the server can read — it is a sitting whose
 * session ended (submitted, closed, expired): back to `/kiosk`. Anywhere
 * else it is the landing page. Asked only where the platform has stations.
 */
function StationOrLanding() {
  const config = usePublicConfig();
  const kiosk = config.data?.kiosk != null;
  const station = useQuery({
    queryKey: kioskStationKey,
    queryFn: () => api<KioskStation>("/app/api/kiosk/station"),
    enabled: kiosk,
    retry: false,
  });
  const isStation = station.isSuccess;
  useEffect(() => {
    if (isStation) toKiosk();
  }, [isStation]);
  if (config.isLoading || (kiosk && (station.isLoading || isStation))) return null;
  return <Landing />;
}

/**
 * ADR-027, ADR-051 §7: what a confined session (`seb`, `kiosk`) shows outside
 * its evaluation — after the submit, or on leaving the waiting room. In SEB
 * the one action is quitting it, going back to the exam the second. A kiosk
 * station has nothing to show outside its exam: it goes back to its own
 * screen.
 */
function ConfinedElsewhere({ kiosk, onBack }: { kiosk: boolean; onBack: () => void }) {
  useEffect(() => {
    if (kiosk) toKiosk();
  }, [kiosk]);
  if (kiosk) return null;
  return <SebElsewhere onBack={onBack} />;
}

function SebElsewhere({ onBack }: { onBack: () => void }) {
  const t = useT();
  return (
    <main className="mx-auto w-full max-w-160 px-4 py-16 sm:px-6">
      <Card className="px-6 py-4">
        <EmptyState
          icon={LogOut}
          title={t("seb.elsewhere.title")}
          titleAs="h1"
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <SebQuitButton />
              <Button variant="secondary" onClick={onBack}>
                {t("seb.elsewhere.back")}
              </Button>
            </div>
          }
        >
          {t("seb.elsewhere.body")}
          <SebQuitKeys />
        </EmptyState>
      </Card>
    </main>
  );
}

/**
 * The student-view switch, both ways. Going IN remembers the page it was
 * thrown from and lands on that page's student twin — the evaluation's own
 * `/take/:id` for the two screens that have one, the student home otherwise
 * (`studentRouteFor`). Coming OUT goes back to the page it was thrown from
 * (ADR-018), so the walk that began on a live dashboard ends on it and not on
 * the teacher home.
 */
function toggleStudentView(inStudentView: boolean, route: Route, navigate: (r: Route) => void) {
  if (inStudentView) navigate(leaveStudentView());
  else {
    enterStudentView(route);
    navigate(studentRouteFor(route));
  }
}

export default function App() {
  const [route, navigate] = useRoute();
  // ADR-030: the HEIG Quiz tab inside Teams has no Quiz session (Teams
  // frames it, the cookies stay behind) and must never be sent to a login
  // inside that frame, nor wait on `/me`: it is drawn before either.
  if (route.view === "teamsTab") {
    return (
      <Suspense fallback={<Spinner className="py-24" />}>
        <TeamsTabPage />
      </Suspense>
    );
  }
  // ADR-027: the `.seb`'s quit link, reached outside SEB (inside, SEB quits first).
  if (route.view === "sebQuit") return <SebQuitPage />;
  // ADR-111 §6: a refused sign-in opened no session; nothing to wait for.
  if (route.view === "loginRefused") return <LoginRefusedPage />;
  // ADR-051 §7: a kiosk station has no session to wait for; it attests
  // itself and shows its code.
  if (route.view === "kiosk") {
    return (
      <Suspense fallback={<Spinner className="py-24" />}>
        <KioskPage />
      </Suspense>
    );
  }
  // The public discovery page: the same for everyone, signed in or not.
  if (route.view === "discover") {
    return (
      <Suspense fallback={null}>
        <DiscoverPage />
      </Suspense>
    );
  }
  // N-DATA-07: the "Data and privacy" page, static and the same for everyone.
  if (route.view === "privacy") {
    return (
      <Suspense fallback={null}>
        <PrivacyPage />
      </Suspense>
    );
  }
  return <SessionApp route={route} navigate={navigate} />;
}

/** Every other page: the session decides between the landing, SEB's confinement and the app. */
function SessionApp({ route, navigate }: { route: Route; navigate: Navigate }) {
  const me = useMe();
  // Persisted, with the route to come back to (`studentView.ts`, ADR-018).
  const studentView = useStudentView();
  const { setLocale } = useI18n();
  // The hint stream invalidates queries (`realtime/hints.ts`), which is right
  // on a teacher screen and wrong during an exam: `/take/:id` runs on a POST
  // behind a query (`AttemptPage`), and invalidating it mid-flight cancels the
  // in-flight refetch — the lobby then never advances to the player, however
  // many 200s the server sends. The player and the lobby carry their own watch
  // stream (`attempt:`/`evaluation:`), which delivers the start, the deadline,
  // the pause and the closure as typed frames, so the attempt route needs no
  // hints at all.
  // ADR-027: a `seb` session has one activity, and no other page — its
  // evaluation's attempt, or (D21) its project's student page.
  const session = me.data?.session;
  // ADR-089 §3: a station's project session has its own page, the station page.
  const onStation = me.data?.session?.kind === "kiosk";
  const confinedTo: Route | null = session?.evaluationId
    ? { view: "attempt", evaluationId: session.evaluationId }
    : session?.projectId
      ? { view: onStation ? "projectStation" : "project", id: session.projectId }
      : null;
  // ADR-051 §7: a station's session ends with the attempt, or with the
  // evaluation — sometimes while the page only waits (a lobby the teacher
  // closed). Its stream dropping is how the page learns it. The stream
  // serves no project session: the station page of a project watches its
  // session itself (`StationProjectPage`).
  useStationSessionWatch(onStation && !session?.projectId);
  // ADR-110: a confined session keeps the client it was opened with.
  const confined = session !== undefined && isTrustedClient(session.kind);
  useEffect(() => build.confine(confined), [confined]);
  // ADR-110: a clean, stale tab reloads by itself where nobody loses context.
  // Watched only once the session is known, so the confinement above is set.
  const signedIn = me.data != null;
  useEffect(
    () => (signedIn ? build.watch(() => answeringAt(window.location.pathname)) : undefined),
    [signedIn],
  );
  useLiveUpdates(
    me.data != null && confinedTo === null && route.view !== "attempt",
    confinedTo !== null || QUIET.has(route.view),
  );
  // F-GH-05: back from a GitHub link round trip, on whichever page it began.
  useGithubLinkReturn(me.data != null);
  // The account's saved language wins on load, so the choice follows the user
  // across devices (no re-persist: adopt only). Unset means "the browser's".
  const serverLocale = me.data ? (me.data.locale ?? "browser") : null;
  useEffect(() => {
    if (serverLocale) setLocale(serverLocale, false);
  }, [serverLocale, setLocale]);
  // Same for the date format, but synchronously: it must be set before the
  // first view renders a date (module-level store in ui/dates.tsx, idempotent).
  setDateFormat(me.data?.dateFormat);

  // The role computation, once: a teacher (or an admin) in the teacher UI,
  // or in their own student view; everybody else is a student.
  const teacher = me.data?.role === "teacher" || me.data?.role === "admin";
  const inStudentView = teacher && studentView;
  const teacherUi = teacher && !inStudentView;
  // ADR-087: what changed since the last visit, asked before any early return.
  const whatsNew = useWhatsNew(me.data, inStudentView);
  // The student UI has a screen for the student-safe views only; every other
  // one is the student home. The address bar must name the page the reader
  // got: `replaceState` and not `navigate`, because there is nothing to go
  // back to, the screen does not change, and pushing a second entry would
  // make Back a no-op.
  const onTeacherRoute = me.data != null && !teacherUi && !STUDENT_ROUTES.has(route.view);
  useEffect(() => {
    if (onTeacherRoute) window.history.replaceState(null, "", "/");
  }, [onTeacherRoute]);

  if (me.isLoading) return null;
  if (!me.data) return <SignedOut route={route} navigate={navigate} />;
  if (confinedTo !== null) {
    return route.view === confinedTo.view ? (
      <Suspense fallback={<Spinner className="py-24" />}>
        {renderPage(confinedTo, { me: me.data, navigate, teacherUi: false })}
      </Suspense>
    ) : (
      <ConfinedElsewhere kiosk={onStation} onBack={() => navigate(confinedTo)} />
    );
  }
  const shown: Route = onTeacherRoute ? { view: "home" } : route;
  const toggleView = teacher
    ? () => toggleStudentView(inStudentView, route, navigate)
    : undefined;
  const page = (
    <Suspense fallback={<Spinner className="py-24" />}>
      {renderPage(shown, {
        me: me.data,
        navigate,
        teacherUi,
        studentView: inStudentView,
        onToggleStudentView: toggleView,
      })}
    </Suspense>
  );
  if (FULL_SCREEN.has(shown.view)) {
    // The attempt has no frame, and so no Teacher | Student switch: the
    // banner carries the way back, which leaves the attempt open (ADR-018).
    return (
      <SuperPowersBanner me={me.data}>
        {inStudentView && shown.view === "attempt" ? (
          <StudentViewBanner onLeave={toggleView}>{page}</StudentViewBanner>
        ) : (
          <ImpersonationBanner me={me.data}>{page}</ImpersonationBanner>
        )}
      </SuperPowersBanner>
    );
  }

  // ADR-034: an admin acting as this student says so on every page, the
  // full-screen ones above included (the banner is a no-op otherwise); and
  // an admin with Super Powers (ADR-054) sees them above everything.
  return (
    <SuperPowersBanner me={me.data}>
    <ImpersonationBanner me={me.data}>
    <Shell
      me={me.data}
      // The page on screen: a student on a teacher's address reads the home,
      // and the navigation must say so (the sidebar's row, the bottom bar).
      route={shown}
      navigate={navigate}
      teacherUi={teacherUi}
      studentView={inStudentView}
      onToggleStudentView={toggleView}
      wide={WIDE.has(shown.view)}
      quiet={QUIET.has(shown.view)}
    >
      {/* ADR-117 §5: a sign-in that ended a dormancy, said once above the page. */}
      <ReactivatedNotice navigate={navigate} />
      {page}
    </Shell>
    {/* Inside the frame only: a full-screen view (an exam, a projection)
        returned above and never gets a bubble. */}
    {/* The coach waits while What's new has something to say (ADR-087). */}
    <CoachLayer me={me.data} view={shown.view} teacherUi={teacherUi} paused={whatsNew.pending} />
    {/* ADR-087: on the home and the lists only (`whatsNew` of ROUTES), never mid-task. */}
    {whatsNew.entries.length > 0 && ROUTES[shown.view].whatsNew ? (
      <Suspense fallback={null}>
        <WhatsNewModal entries={whatsNew.entries} onClose={whatsNew.acknowledge} />
      </Suspense>
    ) : null}
    {/* ADR-093: inside the frame only, on the home and the lists, once What's new has spoken. */}
    <FestiveAmbient playable={ROUTES[shown.view].whatsNew === true && !whatsNew.pending} />
    {/* The teacher assistant (ADR-080): inside the frame only, like the coach. */}
    <AssistDock me={me.data} route={shown} teacherUi={teacherUi} navigate={navigate} />
    </ImpersonationBanner>
    </SuperPowersBanner>
  );
}
