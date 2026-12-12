/**
 * The student's face of `/surveys/:id` (ADR-153 §4–§10, F-SURV-15): one
 * survey of their classroom, read from the ONE exit, the student view of
 * the `survey` module (invariant 4). Its one primary action is Send.
 *
 * - Scheduled: when it opens and closes, never its items.
 * - Open: the notice (§10) before the first item, then every item on one
 *   page. Each change is saved as it is made (`PUT …/answers`, the
 *   editor's autosave: one write in flight, the latest value, a failure
 *   kept dirty), and a refused save is said where it happened: at the
 *   items a required answer left, or above Send. Send first checks the
 *   required items here — a missing one takes the reader to the first of
 *   them and says how many —, then flushes the autosave and sends what
 *   the screen shows. Sent, the set stays sent and every change is saved
 *   into it until the close, which the screen states.
 * - Closed (or closed meanwhile, the server's 410): read-only, whether the
 *   student sent, nothing of results.
 *
 * Who reads (`reader`, §8): the student answers; a staff member's preview
 * (a teacher in the student view) may click through and nothing is saved,
 * Send held with its reason; an impersonation session sees the survey's
 * state, its items and whether the student sent (the badge, the closed
 * sentence), never whether they saved nor what they answered, every
 * control off. What the payload does not tell is null and shows nothing.
 */
import { CalendarClock, CheckCircle2, ClipboardList, Eye, Lock, MessageSquareHeart, ShieldCheck } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";

import type { StudentSurvey, SurveyAnswerSet, SurveyErrorCode } from "@quiz/contracts";
import { answerableItems, missingRequiredItems, type SurveyItemAnswer } from "@quiz/domain";

import { ApiError, isNotFound, refusalCodeOf, wordedRefusal } from "../api";
import { useT } from "../i18n";
import type { Dict } from "../i18n/en";
import { useAutosave } from "../question/autosave";
import { useServerNow } from "../realtime/useServerClock";
import type { Navigate } from "../router";
import { leftLine, StatusBadge } from "../student/ActivityRow";
import { surveyStatus } from "../student/SurveyRow";
import { Trail, useRootCrumb } from "../Trail";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorText,
  HeldButton,
  isoDateTime,
  MetaItem,
  MetaLine,
  PageError,
  PageHeader,
  PageSkeleton,
  SyncBadge,
} from "../ui";
import { AnswerItem } from "./AnswerItems";
import { answeredCount, itemDomId, withAnswer } from "./answering";
import { useStudentSurvey, useStudentSurveyWrite } from "./api";

export function StudentSurveyPage({ id, navigate }: { id: string; navigate: Navigate }) {
  const t = useT();
  const survey = useStudentSurvey(id);
  if (isNotFound(survey.error)) {
    return (
      <EmptyState
        icon={MessageSquareHeart}
        titleAs="h1"
        title={t("survey.notFound")}
        action={
          <Button variant="secondary" onClick={() => navigate({ view: "home" })}>
            {t("survey.answer.toHome")}
          </Button>
        }
      />
    );
  }
  if (survey.isError) return <PageError title={t("survey.kind")} query={survey} />;
  if (!survey.data) return <PageSkeleton body="summary-and-block" />;
  // A new mount per survey and per state: an open survey's answers are taken once, from the server.
  return <SurveyBody key={`${survey.data.id}:${survey.data.state}`} survey={survey.data} navigate={navigate} />;
}

/** The refusals a write words here; any other is the server's message. */
const REFUSALS: Partial<Record<SurveyErrorCode, keyof Dict>> = {
  classroom_archived: "survey.answer.refused.archived",
  answers_invalid: "survey.answer.refused.invalid",
  survey_closed: "survey.answer.closedNow",
  preview_only: "survey.answer.preview.held",
};

/** The required items a refusal names (`422 missing_required`, `{ items }`), or none. */
function refusedItems(error: unknown): string[] {
  if (!(error instanceof ApiError) || refusalCodeOf(error) !== "missing_required") return [];
  const items = (error.body as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? items.filter((i): i is string => typeof i === "string") : [];
}

/** Takes the reader to an item: scrolled to, its first control focused. */
function goToItem(itemId: string) {
  const card = document.getElementById(itemDomId(itemId));
  card?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  card?.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled])")?.focus({ preventScroll: true });
}

function SurveyBody({ survey, navigate }: { survey: StudentSurvey; navigate: Navigate }) {
  const t = useT();
  const now = useServerNow(undefined);
  const coursesRoot = useRootCrumb("studentCourses");
  const save = useStudentSurveyWrite(survey.id, survey.classroomId, false);
  const send = useStudentSurveyWrite(survey.id, survey.classroomId, true);

  const [answers, setAnswers] = useState<SurveyAnswerSet>(() => survey.answers ?? {});
  /** The required items the last send (or a refused save) found missing, in the survey's order. */
  const [missing, setMissing] = useState<string[]>([]);
  /** Whether a send found them: it says how many above Send; a refused save says its own words. */
  const [missingOnSend, setMissingOnSend] = useState(false);
  /** The last save's refusal, said above Send; null once a save goes through. */
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  /** The server said 410 meanwhile: the screen turns read-only. */
  const [closedNow, setClosedNow] = useState(false);
  /**
   * Send is on its way, from the flush of the autosave to the server's word:
   * a second click sends nothing. A ref decides (two clicks may share a
   * render), the state shows it on the button.
   */
  const inSend = useRef(false);
  const [sending, setSending] = useState(false);

  const student = survey.reader === "student";
  const answering = student && survey.canAnswer && !closedNow;
  const previewing = survey.reader === "preview" && survey.state === "open";

  const onRefused = useCallback(
    (error: unknown, onSend: boolean) => {
      if (refusalCodeOf(error) === "survey_closed") setClosedNow(true);
      const items = refusedItems(error);
      if (items.length > 0) {
        setMissing(items);
        setMissingOnSend(onSend);
        return t("survey.answer.refused.missing");
      }
      return wordedRefusal(error, REFUSALS, t);
    },
    [t],
  );

  const autosave = useAutosave({
    value: answers,
    enabled: answering,
    save: (value: SurveyAnswerSet) =>
      save.mutateAsync(value).then(
        () => setSaveError(null),
        (error: unknown) => {
          setSaveError(onRefused(error, false));
          throw error;
        },
      ),
  });

  const change = (itemId: string, next: SurveyItemAnswer) => {
    setAnswers((set) => withAnswer(set, itemId, next));
    setSendError(null);
    // An item answered leaves the list a send left; the others stay said.
    setMissing((ids) => ids.filter((i) => i !== itemId));
  };

  const items = survey.items ?? [];
  const progress = useMemo(() => answeredCount(items, answers), [items, answers]);
  const numbers = useMemo(() => {
    const out = new Map<string, number>();
    answerableItems(items).forEach((item, n) => out.set(item.id, n + 1));
    return out;
  }, [items]);

  const onSend = async () => {
    if (inSend.current) return;
    setSendError(null);
    const left = missingRequiredItems(items, answers);
    if (left.length > 0) {
      setMissing(left);
      setMissingOnSend(true);
      goToItem(left[0]!);
      return;
    }
    inSend.current = true;
    setSending(true);
    try {
      // What the delay still holds, and a write in flight, land before the send;
      // a save that failed has said why above Send, and nothing is sent.
      if (!(await autosave.flush())) return;
      await send.mutateAsync(answers);
      setMissing([]);
      setSaveError(null);
    } catch (error) {
      const message = onRefused(error, true);
      const items = refusedItems(error);
      if (items.length > 0) goToItem(items[0]!);
      else setSendError(message);
    } finally {
      inSend.current = false;
      setSending(false);
    }
  };

  const closesAt = survey.closesAt;
  // The card's badge, in the same words; none to a reader not told whether it was sent (`sent` null).
  const status = surveyStatus(survey, t);
  const header = (
    <PageHeader
      eyebrow={
        <Trail
          navigate={navigate}
          items={[
            coursesRoot,
            { label: survey.classroomName, route: { view: "classroom", id: survey.classroomId } },
            { label: survey.title },
          ]}
        />
      }
      title={survey.title}
      description={
        <MetaLine>
          {status ? <StatusBadge status={status} /> : null}
          {survey.state === "open" && closesAt ? <MetaItem icon={CalendarClock}>{leftLine(closesAt, now, t)}</MetaItem> : null}
          {answering ? <SyncBadge state={autosave.state} /> : null}
        </MetaLine>
      }
    />
  );

  if (survey.state === "scheduled") {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          icon={CalendarClock}
          title={t("survey.answer.scheduled.title", { date: survey.opensAt ? isoDateTime(survey.opensAt) : "" })}
        >
          {t("survey.answer.scheduled.desc", { date: closesAt ? isoDateTime(closesAt) : "" })}
        </EmptyState>
      </div>
    );
  }
  if (survey.state === "closed") {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState icon={Lock} title={t("survey.answer.closed.title")}>
          {survey.sent === null ? null : t(survey.sent ? "survey.answer.closed.sent" : "survey.answer.closed.notSent")}
        </EmptyState>
      </div>
    );
  }

  const heldReason =
    survey.reader === "preview"
      ? t("survey.answer.preview.held")
      : survey.reader === "impersonation"
        ? t("survey.answer.impersonation.held")
        : closedNow
          ? t("survey.answer.closedNow")
          : !survey.canAnswer
            ? // Open, yet past its close date's grace before the ticker closes it, or its classroom archived.
              t("survey.answer.noLongerTaken")
            : null;
  const missingLine =
    missing.length === 0 || !missingOnSend
      ? null
      : missing.length === 1
        ? t("survey.answer.missing.one")
        : t("survey.answer.missing.many", { n: missing.length });

  return (
    <div className="space-y-6">
      {header}
      {survey.reader === "preview" ? (
        <Alert icon={Eye} title={t("survey.answer.preview.title")}>
          {t("survey.answer.preview")}
        </Alert>
      ) : null}
      {survey.reader === "impersonation" ? (
        <Alert icon={Eye} title={t("survey.answer.impersonation.title")}>
          {t("survey.answer.impersonation")}
        </Alert>
      ) : null}
      {closedNow ? (
        <Alert tone="warning" icon={Lock} title={t("survey.answer.closed.title")}>
          {t("survey.answer.closedNow")}
        </Alert>
      ) : null}

      <Notice survey={survey} />

      <ol className="space-y-4" aria-label={t("survey.items")}>
        {items.map((item) => (
          <li key={item.id}>
            <AnswerItem
              item={item}
              number={numbers.get(item.id) ?? 0}
              answer={answers[item.id]}
              onChange={(next) => change(item.id, next)}
              disabled={!(answering || previewing)}
              missing={missing.includes(item.id)}
            />
          </li>
        ))}
      </ol>

      <Card className="space-y-3 p-4 sm:p-5">
        {/* The student's own (both told): "each change is saved" is untrue to a read-only reader. */}
        {survey.sent && survey.started !== null && !closedNow ? (
          <Alert tone="success" icon={CheckCircle2} title={t("survey.answer.sent.title")}>
            {t("survey.answer.sent.desc")}
          </Alert>
        ) : null}
        {missingLine ? <ErrorText role="alert">{missingLine}</ErrorText> : null}
        {saveError && !closedNow ? <ErrorText role="alert">{saveError}</ErrorText> : null}
        {sendError && !closedNow ? <ErrorText role="alert">{sendError}</ErrorText> : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-fg-muted tabular-nums">
            <ClipboardList className="mr-1.5 inline size-4 align-[-3px] text-fg-faint" aria-hidden />
            {t("survey.answer.progress", { n: progress.answered, total: progress.of })}
          </p>
          {survey.sent && answering ? null : (
            <HeldButton
              disabledReason={heldReason}
              loading={sending}
              onClick={() => void onSend()}
              className="w-full sm:w-auto"
            >
              {t("survey.answer.send")}
            </HeldButton>
          )}
        </div>
      </Card>
    </div>
  );
}

/**
 * The notice of §10, read before the first item: who sees what, the
 * comments' fate as the survey's setting says, the AI, the one row per
 * respondent, and what the close does.
 */
function Notice({ survey }: { survey: StudentSurvey }) {
  const t = useT();
  return (
    <Card className="space-y-2 p-4 text-sm leading-relaxed sm:p-5">
      <p className="flex items-center gap-2 font-semibold">
        <ShieldCheck className="size-4 shrink-0 text-fg-muted" aria-hidden />
        {t("survey.answer.notice.title")}
      </p>
      <p>
        {t("survey.answer.notice.anonymous")} {t(`survey.comments.notice.${survey.comments}`)}
      </p>
      <p>{t("survey.answer.notice.together")}</p>
      <p>{t("survey.answer.notice.close", { date: survey.closesAt ? isoDateTime(survey.closesAt) : "" })}</p>
    </Card>
  );
}
