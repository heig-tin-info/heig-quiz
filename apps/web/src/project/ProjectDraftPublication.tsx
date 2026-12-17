import { useState } from "react";

import type { ProjectDetail } from "@quiz/contracts";

import { refusalCodeOf, refusedWith } from "../api";
import { useT, type TFunction } from "../i18n";
import { Card, useNumberDraft } from "../ui";
import { applyChange, datesShown, deadlineProblem, draftPatch, draftView, validDays, type DraftChange } from "./draftPatch";
import { FIELD_ID } from "./newProject";
import type { WriteProject } from "./projectPage";
import { DeadlineKindRow, DurationDaysField, FieldRow, ProjectDates, PublishModeRow } from "./ProjectSettingRows";

type Place = "start" | "deadline";

/** A refusal said under the field it concerns: where, and the words. */
export interface PlacedRefusal {
  place: Place;
  message: string;
}

/**
 * Where a refusal of the publication block is said, or null for one the page
 * says: `start_past` under the start, `deadline_past` and a deadline that
 * does not come after the start under the deadline. A patch of the block
 * earns them, and so do Schedule and Publish in the header (ADR-127).
 */
export function publicationRefusal(error: unknown, t: TFunction): PlacedRefusal | null {
  const code = refusalCodeOf(error);
  if (code === "start_past") return { place: "start", message: t("project.refusal.startPast") };
  if (code === "deadline_past") return { place: "deadline", message: t("project.refusal.deadlinePast") };
  // The one 400 this block can earn: a deadline that does not come after the start.
  if (refusedWith(error, "validation")) return { place: "deadline", message: t("project.missing.deadlineOrder") };
  return null;
}

/** The days of a duration, written when the teacher leaves the field: at the right of its row. */
function DaysRow({
  days,
  disabled,
  message,
  onCommit,
}: {
  days: number | null;
  disabled: boolean;
  message: string | undefined;
  onCommit: (days: number | null) => void;
}) {
  const t = useT();
  const input = useNumberDraft(days, onCommit);
  return (
    <FieldRow id={FIELD_ID.duration} title={t("project.duration")} message={message}>
      <DurationDaysField size="sm" labelHidden disabled={disabled} message={message} {...input} />
    </FieldRow>
  );
}

/**
 * The publication and the deadline of a draft (F-PROJ-03, docs/spec/08 §8.2):
 * the three things a novice reads. A manual publication is a button the
 * teacher presses, its deadline a date or a number of days counted from it; a
 * scheduled one has a start and a deadline, written TOGETHER as one patch
 * once both are filled and in order (`draftPatch`). The dates are picked on
 * the inline calendar of an evaluation's Schedule card (ADR-086, amendment
 * 2026-12-17): the pair as a period (`PeriodField`), a manual deadline as one
 * instant (`InstantField`); every click is written at once, as there, and a
 * deadline already past, or not after the start, is said, never sent
 * (`deadlineProblem`); a past start is the server's to judge (ADR-127 §10).
 *
 * Nothing is written by the switch of a mode or a kind alone. A refused
 * write puts the block back to what the server stores and says why under
 * the field it concerns (as #254 for an evaluation), or leaves it to the
 * page when that field is no longer shown; what is stored then is read at
 * that moment, a write answered meanwhile included. The block follows the
 * stored values itself rather than being remounted on them: the calendar
 * keeps the end it sets and the month it shows from one written click to
 * the next.
 *
 * The start choice (now / a date, ADR-127) says what the header's one button
 * will do; a scheduled project keeps its form, the choice held on "a date"
 * (Publish now is the header's way back to now). `refused` is what the
 * header's Schedule or Publish earned, said under its field until the block
 * says something else.
 */
export function ProjectDraftPublication({
  project,
  pending,
  write,
  refused = null,
}: {
  project: ProjectDetail;
  pending: boolean;
  write: WriteProject;
  refused?: PlacedRefusal | null;
}) {
  const t = useT();
  const [view, setView] = useState(() => draftView(project));
  const [said, setSaid] = useState<PlacedRefusal | null>(null);
  // A write from elsewhere, or the answer to ours, replaces what the block
  // shows, and an old refusal with it. `null`: our write was refused, show
  // what is stored now (a write answered meanwhile included), its refusal kept.
  const stored = publicationKey(project);
  const [shownKey, setShownKey] = useState<string | null>(stored);
  if (shownKey !== stored) {
    if (shownKey !== null) setSaid(null);
    setShownKey(stored);
    setView(draftView(project));
  }
  /** What the block said itself, else the header's refusal (cleared by the page on the next successful patch). */
  const shown = said ?? refused;
  const isScheduled = project.state === "scheduled";
  const can = (field: "publishMode" | "startAt" | "deadlineAt" | "durationMinutes") => project.editable.includes(field);
  const archived = project.archivedAt !== null;
  const held = pending || archived;
  const scheduled = view.publishMode === "scheduled";

  const change = (c: DraftChange) => {
    setSaid(null);
    // Back to the mode the server stores: nothing to write, and what was picked meanwhile is dropped.
    if (c.type === "mode" && c.mode === project.publishMode) {
      setView(draftView(project));
      return;
    }
    const body = draftPatch(view, c);
    setView(applyChange(view, c));
    if (!body) return;
    write(body, (error) => {
      setShownKey(null);
      // Said under its field when the stored block shows that field; else the page says it.
      const placed = publicationRefusal(error, t);
      if (!placed || !datesShown(draftView(project)).includes(placed.place)) return false;
      setSaid(placed);
      return true;
    });
  };
  /** Under its end: the refusal it earned, else why the deadline on screen is not sent. */
  const problem = deadlineProblem(view);
  const message = (place: Place) =>
    shown?.place === place ? shown.message : place === "deadline" && problem ? t(problem) : undefined;
  // The calendars write at once, as the Schedule card's: not held while a write is under way.
  const datesHeld = archived || !can("deadlineAt") || (scheduled && !can("startAt"));

  return (
    <Card className="divide-y divide-line px-4">
      <PublishModeRow
        value={view.publishMode}
        desc={isScheduled ? undefined : t(view.publishMode === "scheduled" ? "project.startChoice.desc.date" : "project.startChoice.desc.now")}
        disabled={held || !can("publishMode")}
        onChange={(mode) => change({ type: "mode", mode })}
      />

      {scheduled ? null : (
        <DeadlineKindRow
          value={view.kind}
          disabled={held || !can("durationMinutes")}
          onChange={(kind) => change({ type: "kind", kind })}
        />
      )}

      {view.kind === "duration" && !scheduled ? (
        <DaysRow
          // Shows the days the block holds: typed, or the stored ones put back.
          key={view.days ?? ""}
          days={view.days}
          disabled={held || !can("durationMinutes")}
          message={view.days !== null && !validDays(view.days) ? t("project.missing.duration") : undefined}
          onCommit={(days) => change({ type: "days", days })}
        />
      ) : (
        <div className="py-4">
          <ProjectDates
            scheduled={scheduled}
            startAt={view.startAt}
            deadlineAt={view.deadlineAt}
            message={message}
            disabled={datesHeld}
            onPeriod={(startAt, deadlineAt) => change({ type: "period", startAt, deadlineAt })}
            onDeadline={(at) => change({ type: "deadline", at })}
          />
        </div>
      )}
    </Card>
  );
}

/** The stored values the block shows: when they change, it shows them again. */
const publicationKey = (p: Pick<ProjectDetail, "publishMode" | "startAt" | "deadlineAt" | "durationMinutes">): string =>
  [p.publishMode, p.startAt, p.deadlineAt, p.durationMinutes].join("|");
