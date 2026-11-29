import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  Dumbbell,
  Download,
  GraduationCap,
  UsersRound,
  Settings as SettingsIcon,
  Sheet as GradesIcon,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ClassroomPatch, type ClassroomDetail } from "@quiz/contracts";
import type { ClassroomQueryTab } from "@quiz/domain";

import { NewActivity, newProjectAction } from "./activities/NewActivity";
import { api, useMe } from "./api";
import { ClassroomActivities } from "./ClassroomActivities";
import { PeriodFields, periodBody, periodInvalid, type PeriodDraft } from "./ClassroomPeriod";
import { ClassroomSettings } from "./ClassroomSettings";
import { ClassroomDrill } from "./drill/ClassroomDrill";
import { githubAbsent, useClassroomGithub } from "./github/api";
import { gradebookCsvPath } from "./gradebook/api";
import { StaffGradebook } from "./gradebook/StaffGradebook";
import { useCreateGroupSet } from "./group/api";
import { GroupSetList } from "./group/GroupSetList";
import { useT } from "./i18n";
import { useStaffJournal } from "./journal/api";
import { JournalReader } from "./journal/JournalReader";
// WP8: evaluation + dashboard
import { NewEvaluationModal } from "./evaluation/NewEvaluationModal";
import { useErrorToast } from "./notify";
import { RosterImport } from "./RosterImport";
import { useJoinClassroom } from "./student/joinClassroom";
import { RosterTable } from "./RosterTable";
import { routeToPath, useSearchParam, type Navigate, type Route } from "./router";
import { useScreenCommands } from "./screenCommands";
import { useTrainingStatus } from "./training/api";
import { TrainingCard, trainingAccent } from "./training/TrainingCard";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FormDialog,
  GithubIcon,
  isPlainClick,
  LinkButton,
  PageHeader,
  QueryError,
  Skeleton,
  Tabs,
} from "./ui";
import { Trail, useClassroomCrumbs } from "./Trail";
import { invalidateHint } from "./realtime/hints";
import { useClassroom } from "./course/parts";

/**
 * One classroom: its roster, its activities, its drill and its settings,
 * one tab each.
 *
 * Two lists that never answer the same question sat stacked on one page, so
 * a teacher looking for a quiz scrolled past thirty names to find it. The
 * tabs also settle the primary action, and the page header carries it in the
 * same slot whichever tab is open: "Add students" on the roster — an empty
 * roster is the only thing that blocks everything a classroom is for — and
 * "New evaluation" on the Activities tab (#295, #683), a "New ▾" of Evaluation
 * and Project since M3-10 (`NewActivity`), whose projects share the tab's
 * tables (`ClassroomActivities`). The tab's value stays `evaluations`, so
 * old links keep working. The third tab, the drill
 * (ADR-041, #317), is a read view — each student's practice — so the slot
 * stays empty there. The fourth, Settings (F-ORG-13, D24), is a route of its
 * own (`/classrooms/:id/settings`): rename, archive, delete and the drill
 * switch moved there from the header and the Drill tab, beside GitHub; its
 * one accent is its own ("Connect to GitHub"), so the header's slot stays
 * empty there too. The header keeps the name and the period. The Journal
 * (F-JRN-07, M4-05) is a route too (`/classrooms/:id/journal/<path>`), and a
 * tab only while the classroom has a journal (F-JRN-01): the reader, whose
 * staff bar holds Refresh; Edit, its primary inside a page, is M4-06's.
 * The Groups (ADR-070, M3-16a) are a route too (`/classrooms/:id/groups`):
 * the classroom's group sets, whose primary, "New group set", takes the
 * header's slot and leads straight to the new set's page. So are the Grades
 * (F-GBOOK, M5-04, `/classrooms/:id/grades`): the gradebook's matrix, whose
 * primary, "Export CSV", takes the header's slot.
 *
 * The training classroom (ADR-105 §4) carries its progress card above the
 * activities, for the teacher it was provisioned for: while `trainingAccent`
 * names a mission, its button is the tab's one accent and "New ▾" steps down
 * to secondary; the other tabs keep their primary. The card leads mission 1
 * to this page's own "Join as student", which the page brings into view.
 */

type RouteTab = "journal" | "groups" | "grades" | "settings";
export type ClassroomTab = ClassroomQueryTab | RouteTab;
type Tab = ClassroomTab;

/** The help topic of a tab that has its own; the classroom's for the others. */
const TAB_HELP: Partial<Record<Tab, string>> = { groups: "groups", journal: "journal", roster: "roster" };

/**
 * The tabs that are routes of their own (`/classrooms/:id/<tab>`), not a
 * `?tab=` on the classroom's address: the Journal, the Groups, the Grades and the Settings.
 */
const ROUTE_TABS: Record<RouteTab, (id: string) => Route> = {
  journal: (id) => ({ view: "classroomJournal", id }),
  groups: (id) => ({ view: "classroomGroups", id }),
  grades: (id) => ({ view: "classroomGrades", id }),
  settings: (id) => ({ view: "classroomSettings", id }),
};
const isRouteTab = (t: Tab): t is RouteTab => t in ROUTE_TABS;

/**
 * The period: its dates and its label (F-ORG-03, #156), in a dialog.
 *
 * It opens from the period beside the title, and from the "Set period" link
 * that stands there when there is none (#295): an empty period still has
 * something on screen to click. It does not edit in place like the name,
 * because it is two fields (the dates with their presets, and the label) —
 * so a modal, and not a sheet.
 */
function PeriodModal({ room, onClose }: { room: ClassroomDetail; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toastError = useErrorToast();
  const [draft, setDraft] = useState<PeriodDraft>({
    period: room.period,
    periodStart: room.periodStart ?? "",
    periodEnd: room.periodEnd ?? "",
  });
  const body = ClassroomPatch.safeParse(periodBody(draft));
  const save = useMutation({
    mutationFn: () =>
      api(`/app/api/classrooms/${room.id}`, {
        method: "PATCH",
        body: JSON.stringify(body.data),
      }),
    onSuccess: async () => {
      await invalidateHint(qc, ["classrooms"]);
      onClose();
    },
    onError: toastError("error.save"),
  });
  return (
    <FormDialog
      title={t("classrooms.setPeriod")}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      submitLabel={t("common.save")}
      submitting={save.isPending}
      canSubmit={body.success}
    >
      <PeriodFields value={draft} onChange={setDraft} invalid={periodInvalid(body)} />
    </FormDialog>
  );
}

/**
 * The period beside the title, as the door to its dialog (#295): the label —
 * or the months, for a dated period left without one — in the title's quiet
 * 16 px grey, with no pencil, since it is a detail of the name and not a
 * second title. Same hover as the breadcrumb. Without a period it reads "Set
 * period", so there is always something to click.
 */
function PeriodLink({ room, onOpen }: { room: ClassroomDetail; onOpen: () => void }) {
  const t = useT();
  const value =
    room.period ||
    (room.periodStart && room.periodEnd ? `${room.periodStart} – ${room.periodEnd}` : "");
  return (
    <button
      type="button"
      onClick={onOpen}
      // The value is in the name, as the classroom's is in its rename button.
      aria-label={value ? t("classrooms.changePeriod", { period: value }) : undefined}
      className="text-base font-normal text-fg-muted transition-colors hover:text-fg hover:underline"
    >
      {value || t("classrooms.setPeriodLink")}
    </button>
  );
}

export function ClassroomView({
  id,
  navigate,
  routeTab,
  journalPath,
}: {
  id: string;
  navigate: Navigate;
  /** The tab the route names, for a tab that is a route (`ROUTE_TABS`). */
  routeTab?: Tab;
  /** On the Journal tab, the page the address names (absent: the journal's home). */
  journalPath?: string;
}) {
  const t = useT();
  const me = useMe();
  /** The one dialog open over the page: the roster import, the period, a new evaluation. */
  const [layer, setLayer] = useState<"import" | "period" | "evaluation" | null>(null);
  const closeLayer = () => setLayer(null);
  // The evaluations are where the page opens, whatever the roster holds: the
  // sidebar and the course page land there, the Roster is one click away.
  const [tabParam, setTab] = useSearchParam("tab", "evaluations");
  // The Settings' GitHub connect sheet, in the address so the palette's
  // "Connect this classroom to GitHub" can open it from any tab.
  const [connectParam, setConnect] = useSearchParam("connect", "");
  const github = useClassroomGithub(id);
  // F-JRN-01: the Journal tab exists exactly while the classroom has a
  // journal, in either mode (ADR-057). A 404 is no journal routes: no tab.
  const journal = useStaffJournal(id);
  const hasJournal = journal.data?.mode != null;
  const noJournal = journal.data?.mode === null || githubAbsent(journal.error);

  const crumbs = useClassroomCrumbs(id);
  /** ADR-150: where the Grades tab's "Explore statistics" leads. */
  const insights: Route = { view: "classroomInsights", id };
  const room = useClassroom(id);
  // ADR-105: the card is this classroom's only when the status names it;
  // every other classroom reads the same cached status and shows nothing.
  const training = useTrainingStatus();
  const trainingStatus = training.data?.course?.classroomId === id ? training.data : undefined;
  const joinButton = useRef<HTMLButtonElement>(null);
  /** Brings "Join as student" into view and under focus (jsdom has no `scrollIntoView`). */
  const revealJoin = () => {
    joinButton.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    joinButton.current?.focus();
  };
  /**
   * The teacher takes a (staff) seat in their own classroom, to walk the
   * student flow without a second account. It stays out of the headcount.
   */
  const join = useJoinClassroom(id);
  // ADR-070 §2: a new set, named by the server, opened at once.
  const newSet = useCreateGroupSet(id, (created) => navigate({ view: "groupSet", classroomId: id, id: created.set.id }));
  const createSet = () => newSet.mutate();

  /** A tab: a route of its own (`ROUTE_TABS`), or a `?tab=` on the classroom's address. */
  const openTab = (next: Tab) => {
    if (isRouteTab(next)) navigate(ROUTE_TABS[next](id));
    else if (routeTab) navigate({ view: "classroom", id, tab: next });
    else setTab(next);
  };
  const openConnect = () => {
    if (routeTab !== "settings") openTab("settings");
    setConnect("1");
  };
  const link = github.data?.link;
  // The Journal's address on a classroom without one (removed meanwhile, or
  // no App): the classroom's page, in place, rather than an error.
  useEffect(() => {
    if (routeTab === "journal" && noJournal) navigate({ view: "classroom", id }, { replace: true });
  }, [routeTab, noJournal, navigate, id]);
  // F-GH-02: the palette's door to the connect sheet, on a classroom that
  // has none (and on a platform whose App exists: the route answered).
  useScreenCommands(
    github.data && link === null
      ? [
          {
            id: "classroom-github-connect",
            // Opens the connect sheet; connecting is the sheet's own step.
            effect: "none",
            label: t("github.connectTitle"),
            icon: GithubIcon,
            group: "action",
            run: openConnect,
          },
        ]
      : [],
  );

  if (room.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (room.isError || !room.data) {
    return (
      <QueryError title={t("classrooms.notFound")} query={room} />
    );
  }

  const data = room.data;
  const tab: Tab =
    routeTab ?? (tabParam === "roster" || tabParam === "drill" ? tabParam : "evaluations");
  const mine = me.data;
  const seat = mine
    ? data.roster.find(
        (r) => r.userId === mine.id || r.email.toLowerCase() === mine.email.toLowerCase(),
      )
    : undefined;
  const seated = seat !== undefined;
  // ADR-105 §4: the one rule the card shares, so the two never disagree.
  const cardAccent = trainingStatus !== undefined && trainingAccent(trainingStatus, seated) !== null;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={<Trail navigate={navigate} items={crumbs} />}
        title={
          <span className="flex flex-wrap items-baseline gap-3">
            {data.name}
            <PeriodLink room={data} onOpen={() => setLayer("period")} />
            {data.archivedAt ? <Badge tone="zinc">{t("classrooms.archived")}</Badge> : null}
            {link ? (
              <Badge tone="zinc" icon={GithubIcon}>
                {link.org.login}
              </Badge>
            ) : null}
          </span>
        }
        help={TAB_HELP[tab] ?? "classroom"}
        actions={
          <>
            {/* Secondary, and to the left of the primary: it is a detour into
                the student view, not what the page is for. Once the seat is
                taken there is nothing left to do, so the button goes; the
                roster's staff badge shows the seat. */}
            {seat ? null : (
              <Button
                ref={joinButton}
                variant="secondary"
                data-coach="classroom.join"
                loading={join.isPending}
                onClick={() => join.mutate()}
              >
                <GraduationCap /> {t("roster.join")}
              </Button>
            )}
            {/* The open tab's one primary action, always in this slot: the
                page never shows both, so the squint test has one answer. */}
            {tab === "roster" ? (
              <Button data-coach="classroom.add" onClick={() => setLayer("import")}>
                <UserPlus /> {t("roster.add")}
              </Button>
            ) : tab === "evaluations" ? (
              <NewActivity
                classroomId={id}
                github={github.isSuccess ? github.data : undefined}
                navigate={navigate}
                onEvaluation={() => setLayer("evaluation")}
                onConnect={openConnect}
                variant={cardAccent ? "secondary" : "primary"}
              />
            ) : tab === "groups" && !data.archivedAt ? (
              <Button loading={newSet.isPending} onClick={createSet}>
                <UsersRound /> {t("groups.new")}
              </Button>
            ) : tab === "grades" ? (
              <>
                {/* ADR-150: the class insights, a reading beside the table; secondary, left of the primary. */}
                <LinkButton
                  href={routeToPath(insights)}
                  onClick={(e) => {
                    if (!isPlainClick(e)) return;
                    e.preventDefault();
                    navigate(insights);
                  }}
                >
                  <BarChart3 /> {t("insights.explore")}
                </LinkButton>
                {/* A plain link: the CSV is a GET the browser does on its own (F-GBOOK-04). */}
                <LinkButton variant="primary" href={gradebookCsvPath(id)} download>
                  <Download /> {t("gbook.export")}
                </LinkButton>
              </>
            ) : null}
          </>
        }
      />

      <div className="space-y-4">
        <Tabs
          value={tab}
          onChange={openTab}
          label={t("classrooms.tabs")}
          items={[
            {
              value: "evaluations",
              // "Activities": evaluations and projects, each list counting
              // itself under its own heading (#683), so the tab has no number.
              label: t("classroom.tab.activities"),
              icon: ClipboardList,
              coach: "classroom.tab.evaluations",
            },
            ...(hasJournal ? [{ value: "journal" as const, label: t("journal.tab"), icon: BookOpen }] : []),
            // ADR-041 (#317): the students' drill, and its switch.
            { value: "drill", label: t("nav.drill"), icon: Dumbbell },
            // The whole roster, staff seats included: the number on a tab
            // promises the number of rows behind it. Last before Settings:
            // the content tabs come first, the people and the setup after.
            { value: "roster", label: t("roster.title"), count: data.roster.length, icon: Users },
            // ADR-070: who works with whom, beside who is in the classroom.
            { value: "groups", label: t("groups.tab"), icon: UsersRound },
            // F-GBOOK-01: every grade of the classroom, and the mean.
            { value: "grades", label: t("gbook.tab"), icon: GradesIcon },
            { value: "settings", label: t("classroomSettings.tab"), icon: SettingsIcon },
          ]}
        />

        {tab === "roster" ? (
          <section className="space-y-3">
            {/* No heading: the tab above already names and counts it. */}
            <Card>
              {data.roster.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title={t("roster.empty.title")}
                  action={
                    <Button onClick={() => setLayer("import")}>
                      <UserPlus /> {t("roster.add")}
                    </Button>
                  }
                >
                  {t("roster.empty.body")}
                </EmptyState>
              ) : (
                <RosterTable
                  classroomId={id}
                  roster={data.roster}
                  // ADR-054: a link to act as a student takes Super Powers.
                  canImpersonate={me.data?.session?.superPowersUntil != null}
                />
              )}
            </Card>
          </section>
        ) : tab === "evaluations" ? (
          <div className="space-y-8">
            {trainingStatus ? (
              <TrainingCard status={trainingStatus} onStudent={seated ? undefined : revealJoin} navigate={navigate} />
            ) : null}
            {/* WP8: evaluation + dashboard; M3-10: the projects under them; #787: the Scheduled filter. */}
            <ClassroomActivities
              classroomId={id}
              navigate={navigate}
              doors={{
                onNew: () => setLayer("evaluation"),
                newProject: newProjectAction(id, github.isSuccess ? github.data : undefined, navigate, openConnect, t),
                newVariant: cardAccent ? "secondary" : "primary",
              }}
            />
          </div>
        ) : tab === "journal" ? (
          <JournalReader classroomId={id} path={journalPath} navigate={navigate} studentView={false} />
        ) : tab === "groups" ? (
          <GroupSetList
            classroomId={id}
            navigate={navigate}
            onNew={createSet}
            creating={newSet.isPending}
            readOnly={Boolean(data.archivedAt)}
          />
        ) : tab === "grades" ? (
          <StaffGradebook classroomId={id} />
        ) : tab === "drill" ? (
          <ClassroomDrill room={data} onSettings={() => openTab("settings")} />
        ) : (
          <ClassroomSettings
            room={data}
            navigate={navigate}
            connecting={connectParam === "1"}
            onConnecting={(open) => setConnect(open ? "1" : "")}
          />
        )}
      </div>

      {layer === "import" ? <RosterImport classroomId={id} onClose={closeLayer} /> : null}
      {layer === "period" ? <PeriodModal room={data} onClose={closeLayer} /> : null}
      {layer === "evaluation" ? (
        <NewEvaluationModal
          classroomId={id}
          onClose={closeLayer}
          onCreated={(evaluation) => {
            closeLayer();
            navigate({ view: "evaluation", id: evaluation });
          }}
        />
      ) : null}
    </div>
  );
}
