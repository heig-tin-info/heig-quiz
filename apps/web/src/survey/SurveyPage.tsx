import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, Copy, Rocket, Square, Trash2, Users } from "lucide-react";
import { useState } from "react";

import type { SurveyDetail, SurveyItem, SurveyPatch } from "@quiz/contracts";

import { api, isNotFound, refusalCodeOf, wordedRefusal } from "../api";
import { useConfirm } from "../confirm";
import { useClassroomOwner, useCourses } from "../course/parts";
import { useI18n, useT } from "../i18n";
import { Markdown } from "../markdown";
import { useToast } from "../notify";
import { activitiesKey, classroomSurveysKey } from "../queryKeys";
import type { Navigate } from "../router";
import { Trail, useClassroomCrumbs } from "../Trail";
import {
  Alert,
  Badge,
  Button,
  Card,
  EditableTitle,
  FormDialog,
  InstantDialog,
  isoDateTime,
  Menu,
  PageError,
  PageHeader,
  PageSkeleton,
  percent,
  QueryError,
  SectionHeading,
  Select,
  useNow,
  type MenuItem,
} from "../ui";
import { useDuplicateSurvey, useSurvey, useSurveyMove, useSurveyPatch } from "./api";
import { ItemCard } from "./ItemEditors";
import { participationRate, scaleLabels, SURVEY_REFUSAL, surveyPrimary, surveyStateLabel, surveyStateStyle } from "./model";
import { Face } from "./ScalePicture";
import { itemHeadings, SurveyEditor } from "./SurveyEditor";
import { SURVEY_DATE_ID, SurveySchedule } from "./SurveySchedule";

/** The refusals said under the Schedule card rather than above the page: the dates'. */
const DATE_REFUSALS = new Set(["dates_required", "opens_past", "closes_before_opens", "closes_past"]);

/**
 * The staff's survey page (ADR-153), `/surveys/:id`, one face per state,
 * each with at most one primary action (ADR-127):
 *
 * - a DRAFT is its editor — the items, the comments setting, the dates —,
 *   saved as it is typed; its primary is Publish, or Schedule when its
 *   opening is a date to come. A SCHEDULED survey keeps its editor and has
 *   no primary: Publish now is a secondary button;
 * - an OPEN survey shows its items read-only, the count and the rate of §14
 *   (read when the page is, never pushed per sending), its close date and
 *   the button that moves it; the course owner's Close, in red ink, asks
 *   first and says that the close is final;
 * - a CLOSED survey says how many responded.
 *
 * Duplicate (here or into another classroom of the caller's) and the
 * course owner's Delete are in the overflow menu. A refusal of the life
 * cycle is said above the editor, one of the dates under the Schedule card.
 */
export function SurveyPage({ id, navigate }: { id: string; navigate: Navigate }) {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const now = useNow();
  const detail = useSurvey(id);
  const classroomId = detail.data?.classroomId ?? null;
  const crumbs = useClassroomCrumbs(classroomId);
  const owner = useClassroomOwner(classroomId);
  const [refused, setRefused] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [duplicating, setDuplicating] = useState(false);

  const worded = (error: unknown) => wordedRefusal(error, SURVEY_REFUSAL, t);
  const failed = (error: unknown) => toast(worded(error), "error");
  const patch = useSurveyPatch(id, classroomId);
  const write = (body: SurveyPatch, onError: (error: unknown) => void = failed) => patch.mutate(body, { onError });
  /** A move of the life cycle: a date refused said under the Schedule card, anything else above the editor. */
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
  const duplicate = useDuplicateSurvey(id);
  const remove = useMutation({
    mutationFn: () => api<void>(`/app/api/surveys/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await Promise.all([
        classroomId ? qc.invalidateQueries({ queryKey: classroomSurveysKey(classroomId) }) : null,
        qc.invalidateQueries({ queryKey: activitiesKey }),
      ]);
      toast(t("survey.deleted"), "success");
      navigate(classroomId ? { view: "classroom", id: classroomId } : { view: "activities" });
    },
    onError: failed,
  });

  if (detail.isLoading) return <PageSkeleton header="title-and-bar" body="summary-and-block" />;
  if (detail.isError) {
    // A survey that does not exist, is not the caller's (invariant 6), or
    // while surveys are off: the same 404.
    if (isNotFound(detail.error)) return <QueryError title={t("survey.notFound")} query={detail} />;
    return <PageError title={t("survey.page")} query={detail} />;
  }
  const survey = detail.data!;
  const editable = survey.state === "draft" || survey.state === "scheduled";
  const primary = surveyPrimary(survey, now);

  const onDuplicate = (target: string) =>
    duplicate.mutate(target === survey.classroomId ? {} : { classroomId: target }, {
      onSuccess: (copy) => {
        setDuplicating(false);
        toast(t("survey.duplicated"), "success");
        navigate({ view: "survey", id: copy.id });
      },
      onError: failed,
    });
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
  const onDelete = async () => {
    if (
      await confirm({
        title: t("survey.delete.confirm.title", { name: survey.title }),
        message: t(survey.participation === null ? "survey.delete.confirm.body" : "survey.delete.confirm.answers"),
        confirmLabel: t("common.delete"),
        danger: true,
      })
    ) {
      remove.mutate();
    }
  };
  const menuItems: MenuItem[] = [
    { label: t("survey.duplicate"), icon: Copy, onSelect: () => setDuplicating(true) },
    ...(owner === true
      ? [{ label: t("survey.delete"), icon: Trash2, danger: true, separator: true, onSelect: () => void onDelete() }]
      : []),
  ];

  return (
    <div className="space-y-8">
      <PageHeader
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
            {survey.state === "scheduled" ? (
              <Button variant="secondary" onClick={() => publish.mutate(undefined, moveOptions("survey.published"))} loading={publish.isPending}>
                {publish.isPending ? null : <Rocket />} {t("survey.publishNow")}
              </Button>
            ) : null}
            {survey.state === "open" && owner === true ? (
              <Button variant="danger-quiet" onClick={() => void onClose()} loading={close.isPending}>
                {close.isPending ? null : <Square />} {t("survey.close")}
              </Button>
            ) : null}
            {primary === "publish" ? (
              <Button onClick={() => publish.mutate(undefined, moveOptions("survey.published"))} loading={publish.isPending}>
                {publish.isPending ? null : <Rocket />} {t("survey.publish")}
              </Button>
            ) : primary === "schedule" ? (
              <Button onClick={() => schedule.mutate(undefined, moveOptions("survey.scheduledToast"))} loading={schedule.isPending}>
                {schedule.isPending ? null : <CalendarClock />} {t("survey.schedule")}
              </Button>
            ) : null}
          </span>
        }
        menu={<Menu items={menuItems} />}
      />

      {refused ? (
        <Alert tone="danger" icon={AlertTriangle} title={t("survey.refused")}>
          {refused}
        </Alert>
      ) : null}

      {editable ? (
        <div className="space-y-8">
          <SurveySchedule survey={survey} write={write} refusal={worded} />
          <SurveyEditor
            survey={survey}
            write={(body) =>
              patch.mutateAsync(body).catch((error: unknown) => {
                failed(error);
                throw error;
              })
            }
          />
        </div>
      ) : (
        <div className="space-y-8">
          <Participation survey={survey} owner={owner} onMove={() => setMoving(true)} />
          <ReadOnlyItems items={survey.items} />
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
      {duplicating ? (
        <DuplicateDialog
          classroomId={survey.classroomId}
          pending={duplicate.isPending}
          onDuplicate={onDuplicate}
          onClose={() => setDuplicating(false)}
        />
      ) : null}
    </div>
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
      <div className="space-y-2 text-sm">
        <Markdown source={item.markdown} />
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

/** The items of an open or a closed survey: frozen at the opening (§9). */
function ReadOnlyItems({ items }: { items: SurveyItem[] }) {
  const t = useT();
  const headings = itemHeadings(items, t);
  return (
    <section className="space-y-4" aria-labelledby="survey-items">
      <SectionHeading title={<span id="survey-items">{t("survey.items")}</span>} count={items.length} description={t("survey.items.frozen")} />
      {items.map((item, i) => (
        <ItemCard key={item.id} heading={headings[i]!} index={i} count={items.length}>
          <ItemSummary item={item} />
        </ItemCard>
      ))}
    </section>
  );
}

/**
 * Duplicate (§6), into this classroom — the one it opens on — or another
 * the caller holds a staff seat in (the course list's classrooms, archived
 * ones left out). The copy is a draft, its items' ids kept, no dates.
 */
function DuplicateDialog({
  classroomId,
  pending,
  onDuplicate,
  onClose,
}: {
  classroomId: string;
  pending: boolean;
  onDuplicate: (target: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const courses = useCourses();
  const rooms = (courses.data ?? []).flatMap((c) => c.classrooms.map((r) => ({ id: r.id, label: `${c.code} · ${r.name}` })));
  const [target, setTarget] = useState(classroomId);
  return (
    <FormDialog
      title={t("survey.duplicate.title")}
      submitLabel={t("survey.duplicate")}
      submitting={pending}
      canSubmit={rooms.some((r) => r.id === target)}
      onSubmit={() => onDuplicate(target)}
      onClose={onClose}
    >
      <Select label={t("survey.duplicate.classroom")} value={target} onChange={(e) => setTarget(e.target.value)} disabled={!courses.data}>
        {rooms.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </Select>
      <p className="mt-2 text-sm text-fg-muted">{t("survey.duplicate.desc")}</p>
    </FormDialog>
  );
}
