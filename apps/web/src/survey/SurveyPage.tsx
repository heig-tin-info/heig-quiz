import { AlertTriangle, Braces, CalendarClock, ChevronDown, Download, Eye, Presentation, Rocket, Sheet, Square, Users } from "lucide-react";
import { useRef, useState } from "react";

import type { SurveyDetail, SurveyItem, SurveyPatch } from "@quiz/contracts";

import { isNotFound, refusalCodeOf, wordedRefusal } from "../api";
import { useConfirm } from "../confirm";
import { useClassroomOwner } from "../course/parts";
import { useI18n, useT } from "../i18n";
import { MarkdownView } from "../markdown/MarkdownView";
import { useToast } from "../notify";
import type { Navigate } from "../router";
import { Trail, useClassroomCrumbs } from "../Trail";
import {
  Alert,
  Badge,
  Button,
  Card,
  EditableTitle,
  HeldButton,
  InstantDialog,
  isoDateTime,
  Menu,
  type MenuItem,
  PageError,
  PageHeader,
  PageSkeleton,
  percent,
  QueryError,
  SectionHeading,
  useNow,
} from "../ui";
import { useSurveyActions } from "./actions";
import { surveyExportPath, useSurvey, useSurveyMove, useSurveyPatch, useSurveyResults } from "./api";
import { useSurveyDraft } from "./draft";
import { ItemCard } from "./ItemEditors";
import {
  commentsNotice,
  DATE_REFUSALS,
  participationRate,
  scaleLabels,
  SURVEY_REFUSAL,
  surveyPrimary,
  surveyStateLabel,
  surveyStateStyle,
} from "./model";
import { Face } from "./ScalePicture";
import { resultsView } from "./results";
import { itemHeadings, SurveyEditor } from "./SurveyEditor";
import { SurveyAnalysisSection } from "./SurveyAnalysisSection";
import { SurveyResultsSection } from "./SurveyResultsSection";
import { SurveySynthesisSection } from "./SurveySynthesisSection";
import { SURVEY_DATE_ID, SurveySchedule } from "./SurveySchedule";

/**
 * The staff's survey page (ADR-153), `/surveys/:id`, one face per state,
 * each with at most one primary action (ADR-127):
 *
 * - a DRAFT is its editor — the items, the comments setting, the dates —,
 *   saved as it is typed; its primary is Publish, or Schedule when its
 *   opening is a date to come. A SCHEDULED survey keeps its editor and has
 *   no primary: Publish now is a secondary button. Either move flushes the
 *   editor first, and waits while an item is incomplete: the opening
 *   freezes the items;
 * - an OPEN survey shows its items read-only, the count and the rate of §14
 *   (read when the page is, never pushed per sending), its close date and
 *   the button that moves it; the course owner's Close, in red ink, asks
 *   first and says that the close is final;
 * - a CLOSED survey says how many responded, then its results (§16–§20,
 *   `SurveyResultsSection`), where the staff mark the free texts the class
 *   sees. From the minimum its one primary is Present, the projection of
 *   what the class may see (§21); the export's four files are a secondary
 *   menu. Under the minimum it has neither: there is nothing to show.
 *
 * In every state, Preview is a secondary: the survey as its students
 * answer it (`SurveyPreview`, ADR-153 §8 amended 2026-12-13), opened once
 * the last edits are stored, as Duplicate waits for them.
 *
 * Duplicate (here or into another classroom of the caller's) and the
 * course owner's Delete are in the overflow menu, the same as the
 * classroom's row (`useSurveyActions`). A refused move is said
 * above the editor — a refusal of the dates also puts the focus on the
 * date it names —; a date refused as it is written from the card is said
 * under the card.
 */
export function SurveyPage({ id, navigate }: { id: string; navigate: Navigate }) {
  const t = useT();
  const detail = useSurvey(id);
  if (detail.isLoading) return <PageSkeleton header="title-and-bar" body="summary-and-block" />;
  if (detail.isError) {
    // A survey that does not exist, is not the caller's (invariant 6), or
    // while surveys are off: the same 404.
    if (isNotFound(detail.error)) return <QueryError title={t("survey.notFound")} query={detail} />;
    return <PageError title={t("survey.kind")} query={detail} />;
  }
  return <SurveyScreen survey={detail.data!} navigate={navigate} />;
}

function SurveyScreen({ survey, navigate }: { survey: SurveyDetail; navigate: Navigate }) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const now = useNow();
  const { id, classroomId } = survey;
  const crumbs = useClassroomCrumbs(classroomId);
  const owner = useClassroomOwner(classroomId);
  const [refused, setRefused] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);

  const worded = (error: unknown) => wordedRefusal(error, SURVEY_REFUSAL, t);
  const failed = (error: unknown) => toast(worded(error), "error");
  /** The version this page last wrote or showed (`useSurveyPatch`, `useSurveyDraft`): what Schedule and Publish name. */
  const version = useRef(survey.updatedAt);
  const patch = useSurveyPatch(id, classroomId, version);
  /** The title's and the dates' writes still in flight, each true once stored. */
  const inFlight = useRef(new Set<Promise<boolean>>());
  const write = (body: SurveyPatch, onError: (error: unknown) => void = failed) => {
    const sent = patch.mutateAsync(body).then(
      () => true,
      (error: unknown) => {
        onError(error);
        return false;
      },
    );
    inFlight.current.add(sent);
    void sent.finally(() => inFlight.current.delete(sent));
  };
  const editable = survey.state === "draft" || survey.state === "scheduled";
  const draft = useSurveyDraft(
    survey,
    (body) =>
      patch.mutateAsync(body).catch((error: unknown) => {
        failed(error);
        throw error;
      }),
    editable,
    version,
  );
  /** A move of the life cycle: a date refused also focuses that date; anything refused is said above the editor. */
  const moveOptions = (done: "survey.published" | "survey.scheduledToast" | "survey.closedToast") => ({
    onSuccess: () => {
      setRefused(null);
      toast(t(done), "success");
    },
    onError: (error: unknown) => {
      setRefused(worded(error));
      const code = refusalCodeOf(error);
      if (code !== null && DATE_REFUSALS.has(code)) {
        document.getElementById(code === "opens_past" ? SURVEY_DATE_ID.opensAt : SURVEY_DATE_ID.closesAt)?.focus();
      }
    },
  });
  const publish = useSurveyMove(id, classroomId, "publish");
  const schedule = useSurveyMove(id, classroomId, "schedule");
  const close = useSurveyMove(id, classroomId, "close");
  /**
   * Everything typed is stored: the title's or a date's write still in
   * flight, then the editor's autosave. False when one of them was
   * refused — its refusal is said where it always is, the stored value is
   * back on screen, and what waited on it (a move, a copy) is not done.
   */
  const settled = async (): Promise<boolean> => {
    const writes = await Promise.all([...inFlight.current]);
    return writes.every(Boolean) && (await draft.flush());
  };
  /**
   * Publish or Schedule: the last edits reach the server first, as the
   * opening freezes them, and the move names the version the page shows
   * (refused when the survey changed elsewhere, then shown again).
   */
  const open = async (move: typeof publish, done: "survey.published" | "survey.scheduledToast") => {
    if (await settled()) move.mutate({ updatedAt: version.current }, moveOptions(done));
  };
  const opening = publish.isPending || schedule.isPending;
  /** Preview shows what is stored: the last edits land first, and a refused one keeps the page here. */
  const [toPreview, setToPreview] = useState(false);
  const preview = async () => {
    setToPreview(true);
    try {
      if (await settled()) navigate({ view: "surveyPreview", id });
    } finally {
      setToPreview(false);
    }
  };
  const heldReason = draft.incomplete ? t("survey.publish.incomplete") : null;
  const actions = useSurveyActions(survey, navigate, {
    before: settled,
    onDeleted: () => {
      draft.release();
      navigate({ view: "classroom", id: classroomId });
    },
  });
  const primary = surveyPrimary(survey, now);
  const closed = survey.state === "closed";
  const results = useSurveyResults(id, closed);
  /** From the minimum, with a question: something to project and to export (§16). */
  const presentable = results.data !== undefined && resultsView(survey.items, results.data).kind === "items";

  const onClose = async () => {
    if (
      await confirm({
        title: t("survey.close.confirm.title", { name: survey.title }),
        message: t("survey.close.confirm.body"),
        confirmLabel: t("survey.close"),
        danger: true,
      })
    ) {
      close.mutate(undefined, moveOptions("survey.closedToast"));
    }
  };
  return (
    <div className="space-y-8">
      <PageHeader
        help="survey"
        eyebrow={<Trail navigate={navigate} items={[...crumbs, { label: survey.title }]} />}
        title={
          <span className="flex flex-wrap items-baseline gap-3">
            {editable ? (
              <EditableTitle
                value={survey.title}
                pending={patch.isPending ? patch.variables?.title : undefined}
                onSave={(title) => write({ title })}
                editLabel={t("survey.rename", { name: survey.title })}
                inputLabel={t("survey.title")}
              />
            ) : (
              survey.title
            )}
            <Badge {...surveyStateStyle(survey.state)}>{surveyStateLabel(survey.state, t)}</Badge>
          </span>
        }
        description={<SurveyStatus survey={survey} />}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => void preview()} loading={toPreview}>
              {toPreview ? null : <Eye />} {t("survey.answer.preview.title")}
            </Button>
            {survey.state === "scheduled" ? (
              <HeldButton variant="secondary" disabledReason={heldReason} onClick={() => void open(publish, "survey.published")} loading={opening}>
                {opening ? null : <Rocket />} {t("survey.publishNow")}
              </HeldButton>
            ) : null}
            {survey.state === "open" && owner === true ? (
              <Button variant="danger-quiet" onClick={() => void onClose()} loading={close.isPending}>
                {close.isPending ? null : <Square />} {t("survey.close")}
              </Button>
            ) : null}
            {presentable ? (
              <>
                <SurveyExport id={id} />
                <Button onClick={() => navigate({ view: "surveyPresentation", id })}>
                  <Presentation /> {t("results.present")}
                </Button>
              </>
            ) : null}
            {primary === "publish" ? (
              <HeldButton disabledReason={heldReason} onClick={() => void open(publish, "survey.published")} loading={opening}>
                {opening ? null : <Rocket />} {t("survey.publish")}
              </HeldButton>
            ) : primary === "schedule" ? (
              <HeldButton disabledReason={heldReason} onClick={() => void open(schedule, "survey.scheduledToast")} loading={opening}>
                {opening ? null : <CalendarClock />} {t("survey.schedule")}
              </HeldButton>
            ) : null}
          </span>
        }
        menu={<Menu items={actions.items} />}
      />

      {refused ? (
        <Alert tone="danger" icon={AlertTriangle} title={t("survey.refused")}>
          {refused}
        </Alert>
      ) : null}
      {draft.lostOnOpen && !editable ? (
        <Alert tone="warning" icon={AlertTriangle}>
          {t("survey.openedMeanwhile")}
        </Alert>
      ) : null}

      {editable ? (
        // Nothing is typed while the survey opens: a keystroke then would reach a frozen survey.
        <fieldset disabled={opening} className="min-w-0 space-y-8">
          <SurveySchedule survey={survey} write={write} refusal={worded} />
          <SurveyEditor draft={draft} />
        </fieldset>
      ) : (
        <div className="space-y-8">
          <Participation survey={survey} owner={owner} onMove={() => setMoving(true)} />
          {/* The AI analysis (§22), a secondary act once the results are drawn: above them, as their reading. */}
          {closed && presentable ? (
            <>
              <SurveyAnalysisSection surveyId={id} />
              <SurveySynthesisSection surveyId={id} />
            </>
          ) : null}
          {closed ? <SurveyResultsSection survey={survey} results={results} /> : null}
          {/* Once the results draw the questions, the list of them would say it twice. */}
          {closed && (results.isPending || presentable) ? null : <ReadOnlyItems survey={survey} />}
        </div>
      )}

      {moving && survey.closesAt ? (
        <InstantDialog
          title={t("survey.move.title")}
          submitLabel={t("survey.move")}
          fieldLabel={t("survey.closesAt")}
          description={t("survey.move.current", { date: isoDateTime(survey.closesAt) })}
          initial={survey.closesAt}
          min={new Date(now).toISOString()}
          max={new Date(now + 366 * 86_400_000).toISOString()}
          refusal={(iso) => (new Date(iso).getTime() <= now ? t("survey.refusal.closesPast") : null)}
          pending={patch.isPending}
          error={patch.isError ? worded(patch.error) : null}
          onSubmit={(closesAt) => patch.mutate({ closesAt }, { onSuccess: () => setMoving(false) })}
          onClose={() => {
            patch.reset();
            setMoving(false);
          }}
        />
      ) : null}
      {actions.dialog}
    </div>
  );
}

/**
 * "Export ▾" (§19): the responses and the free texts, each as CSV or JSON,
 * as plain links — the server names the file and audits the download.
 */
function SurveyExport({ id }: { id: string }) {
  const t = useT();
  const items: MenuItem[] = (["responses", "texts"] as const).flatMap((part) =>
    (["csv", "json"] as const).map(
      (format, n): MenuItem => ({
        label: t(`survey.export.${part}.${format}`),
        ...(n === 0 ? { description: t(`survey.export.${part}.desc`) } : {}),
        icon: format === "csv" ? Sheet : Braces,
        href: surveyExportPath(id, part, format),
        separator: part === "texts" && n === 0,
      }),
    ),
  );
  return (
    <Menu
      label={t("export.menu")}
      items={items}
      trigger={
        <Button variant="secondary">
          <Download /> {t("export.menu")} <ChevronDown />
        </Button>
      }
    />
  );
}

/** The line under the title: where the survey stands, in a sentence. */
function SurveyStatus({ survey }: { survey: SurveyDetail }) {
  const t = useT();
  const date = (iso: string | null) => (iso === null ? "" : isoDateTime(iso));
  switch (survey.state) {
    case "draft":
      return <p>{t("survey.status.draft")}</p>;
    case "scheduled":
      return <p>{t("survey.status.scheduled", { opens: date(survey.opensAt), closes: date(survey.closesAt) })}</p>;
    case "open":
      return <p>{t("survey.status.open", { date: date(survey.closesAt) })}</p>;
    case "closed":
      return <p>{t("survey.status.closed", { date: date(survey.closesAt) })}</p>;
  }
}

/**
 * What the staff read of the answers (§14): how many sent, over the
 * classroom's student seats, and the rate. While open, the close date and
 * the button that moves it; an assistant is told that the close is the
 * course owner's. Once closed, how many responded, and nothing else here.
 */
function Participation({ survey, owner, onMove }: { survey: SurveyDetail; owner: boolean | null; onMove: () => void }) {
  const t = useT();
  const { locale } = useI18n();
  const p = survey.participation ?? { sent: 0, seats: 0 };
  const rate = participationRate(p);
  const open = survey.state === "open";
  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <SectionHeading icon={Users} title={t(open ? "survey.answers" : "survey.responses")} />
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-2xl font-semibold tabular-nums">{t("survey.sentOf", { n: p.sent, seats: p.seats })}</span>
        {rate === null ? null : <span className="text-sm text-fg-muted tabular-nums">{percent(rate, locale)}</span>}
      </p>
      {rate === null ? null : (
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
          <div className="h-full rounded-full bg-success" style={{ width: `${Math.round(rate * 100)}%` }} />
        </div>
      )}
      <p className="text-sm text-fg-muted">{t(open ? "survey.answers.desc" : "survey.responses.desc")}</p>
      {open ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4">
          <p className="min-w-0 flex-1 text-sm">
            {t("survey.closesOn", { date: survey.closesAt ? isoDateTime(survey.closesAt) : "" })}
            {owner === false ? <span className="block text-fg-muted">{t("survey.close.ownerOnly")}</span> : null}
          </p>
          <Button variant="secondary" onClick={onMove}>
            <CalendarClock /> {t("survey.move")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

/** What an item asks, read-only: its question and what it offers. */
function ItemSummary({ item }: { item: SurveyItem }) {
  const t = useT();
  if (item.type === "intro") {
    return (
      <div className="text-sm">
        <MarkdownView source={item.markdown} />
      </div>
    );
  }
  const flags = [
    item.required ? t("survey.item.required") : null,
    item.type === "scale" && item.comment ? t("survey.scale.comment") : null,
    item.type === "scale" && item.notApplicable ? t("survey.scale.notApplicable") : null,
    item.type === "choice" ? t(item.multiple ? "survey.choice.several" : "survey.choice.one") : null,
    item.type === "choice" && item.other ? t("survey.choice.other") : null,
  ].filter((f) => f !== null);
  return (
    <div className="space-y-3">
      <p className="whitespace-pre-wrap font-medium">{item.prompt}</p>
      {item.type === "scale" ? (
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
          {scaleLabels(item, t).map((label, i) => (
            <li key={i} className="inline-flex items-center gap-1.5">
              {item.preset === "faces" ? <Face point={i} className="size-4" /> : null}
              {label}
            </li>
          ))}
        </ol>
      ) : item.type === "choice" ? (
        <ul className="list-inside list-disc text-sm text-fg-muted">
          {item.options.map((o) => (
            <li key={o.id}>{o.label}</li>
          ))}
        </ul>
      ) : null}
      {flags.length > 0 ? (
        <p className="flex flex-wrap gap-1.5">
          {flags.map((f) => (
            <Badge key={f} tone="zinc">
              {f}
            </Badge>
          ))}
        </p>
      ) : null}
    </div>
  );
}

/** The items of an open or a closed survey, frozen at the opening (§9), and what the students were told of their comments (§20). */
function ReadOnlyItems({ survey }: { survey: SurveyDetail }) {
  const t = useT();
  const { items } = survey;
  const headings = itemHeadings(items, t);
  return (
    <section className="space-y-4" aria-labelledby="survey-items">
      <div className="space-y-1">
        <SectionHeading title={<span id="survey-items">{t("survey.items")}</span>} count={items.length} description={t("survey.items.frozen")} />
        <p className="text-sm text-fg-muted">{commentsNotice(survey.comments, t)}</p>
      </div>
      {items.map((item, i) => (
        <ItemCard key={item.id} heading={headings[i]!} index={i} count={items.length}>
          <ItemSummary item={item} />
        </ItemCard>
      ))}
    </section>
  );
}
