/*
 * The partial audience of an exam (ADR-152, F-EVAL-38), on the staff's
 * screens: the person icon of a list row, the checklist of students the
 * make-up dialog and the audience editor share, the "Students concerned"
 * row of the advanced options, and the warning of an open make-up. A
 * student never reads any of it: the server lists a partial exam to its
 * audience only, with no badge.
 *
 * What may change in which state is the domain's rule (`audienceEditing`,
 * `@quiz/domain`, which `audienceRefusal` reads too): the editor locks the
 * boxes it forbids, so a move the server would refuse is never sent.
 */
import { TriangleAlert, UsersRound } from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";

import type { EvaluationDetail, EvaluationPatch, RosterEntry } from "@quiz/contracts";
import { audienceEditing, displayName, type AudienceEditing } from "@quiz/domain";

import { useClassroom } from "../course/parts";
import { useT, type Dict, type TFunction } from "../i18n";
import { Checkbox, cx, QueryError, SearchInput, Segmented, SettingRow, Skeleton, Tip } from "../ui";
import type { ConfigWriter } from "./usePatch";

/**
 * A partial audience's count beside a title (classroom list, Activities):
 * a person icon and the figure, the sentence in the tooltip and for a
 * screen reader. Nothing for a whole-classroom evaluation (`null`).
 */
export function AudienceCount({ count }: { count: number | null }) {
  const t = useT();
  if (count === null) return null;
  const label = t(count === 1 ? "eval.audience.count.one" : "eval.audience.count", { n: count });
  return (
    <Tip label={label}>
      <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums text-fg-muted">
        <UsersRound aria-hidden className="size-3.5 text-fg-faint" />
        <span aria-hidden>{count}</span>
        <span className="sr-only">{label}</span>
      </span>
    </Tip>
  );
}

/** The titles of the open make-ups, quoted and joined: « TE1-2 », « TE1-3 ». */
const quotedTitles = (makeups: readonly { title: string }[], t: TFunction) =>
  makeups.map((m) => t("eval.makeup.quoted", { title: m.title })).join(", ");

/**
 * ADR-152 §4: a make-up still to be sat (from its creation until it is
 * over) shares this exam's questions, so showing them (the key at the
 * release, the blank practice of ADR-142) shows them to students who may
 * still sit it. A warning beside the switch, never a lock. Nothing while no
 * make-up is listed.
 */
export function MakeupLeakNote({ makeups, className }: { makeups: readonly { title: string }[]; className?: string }) {
  const t = useT();
  if (makeups.length === 0) return null;
  return (
    <span className={cx("flex items-start gap-1.5 text-[13px] text-fg-muted", className)}>
      <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
      <span>{t(makeups.length === 1 ? "eval.makeup.open.one" : "eval.makeup.open", { titles: quotedTitles(makeups, t) })}</span>
    </span>
  );
}

/** One student of a checklist: a roster line, named, with what the screen adds beside it. */
export interface ChecklistRow {
  id: string;
  name: string;
  /** The address, under the name; also searched. */
  email: string;
  /** The line has an account: an unclaimed one is ticked all the same (ADR-152 §7). */
  claimed: boolean;
  /** Beside the name: the make-up's state on the source exam. */
  aside?: ReactNode;
  /** Under the name, while ticked: why this tick deserves a second look, read with the box. */
  warning?: string | null;
  /** The box cannot move, by the state's rule. */
  locked?: boolean;
}

/**
 * A searchable list of students, each a box (a classroom of about a hundred
 * at most): the make-up's candidates and the audience editor's roster. The
 * count of what is ticked heads it; the list scrolls inside its own frame,
 * so the dialog or the card around it keeps its size. `emptyLabel` says why
 * there is nobody to tick.
 */
export function StudentChecklist({
  legend,
  rows,
  checked,
  onToggle,
  emptyLabel,
  disabled = false,
}: {
  legend: string;
  rows: readonly ChecklistRow[];
  checked: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  emptyLabel: string;
  disabled?: boolean;
}) {
  const t = useT();
  const id = useId();
  const [typed, setTyped] = useState("");
  const q = typed.trim().toLowerCase();
  const shown = useMemo(
    () => (q === "" ? rows : rows.filter((r) => `${r.name} ${r.email}`.toLowerCase().includes(q))),
    [rows, q],
  );
  if (rows.length === 0) return <p className="text-sm text-fg-muted">{emptyLabel}</p>;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SearchInput
          size="sm"
          className="w-full sm:w-56"
          aria-label={t("eval.makeup.search")}
          placeholder={t("eval.makeup.search")}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <span role="status" className="ml-auto text-[13px] tabular-nums text-fg-muted">
          {t("eval.makeup.picked", { n: rows.filter((r) => checked.has(r.id)).length, total: rows.length })}
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-fg-muted">{t("eval.makeup.noMatch", { q: typed.trim() })}</p>
      ) : (
        <fieldset className="max-h-72 min-w-0 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          <legend className="sr-only">{legend}</legend>
          {shown.map((row) => {
            const on = checked.has(row.id);
            const warning = on && row.warning ? row.warning : null;
            const warningId = `${id}-${row.id}-warning`;
            return (
              <div key={row.id} className="px-3 py-2">
                <div className="flex items-center gap-3">
                  <Checkbox
                    className="min-w-0 flex-1"
                    checked={on}
                    disabled={disabled || row.locked}
                    aria-describedby={warning ? warningId : undefined}
                    onChange={(e) => onToggle(row.id, e.target.checked)}
                    label={
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{row.name}</span>
                        <span className="block truncate text-xs text-fg-muted">
                          {row.email}
                          {row.claimed ? null : <> · {t("groups.unclaimed")}</>}
                        </span>
                      </span>
                    }
                  />
                  {row.aside}
                </div>
                {warning ? (
                  <p id={warningId} className="mt-1 flex items-start gap-1.5 pl-[26px] text-xs text-fg-muted">
                    <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-warning" />
                    {warning}
                  </p>
                ) : null}
              </div>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}

const rosterRow = (line: RosterEntry): ChecklistRow => ({
  id: line.id,
  name: displayName({ givenName: line.prenom, familyName: line.nom, email: line.email }),
  email: line.email,
  claimed: line.status === "claimed",
});

type Choice = "whole" | "some";

/** What the row says of a partial audience the state no longer frees; null while free. */
const PHASE_HINT: Record<AudienceEditing, keyof Dict | null> = {
  free: null,
  grow: "eval.audience.desc.open",
  frozen: "eval.audience.desc.frozen",
};

/**
 * "Students concerned" (ADR-152 §6), an exam's first row of the advanced
 * options: the whole classroom by default, or some students ticked on the
 * roster's checklist, unclaimed lines included and the staff's never (a
 * staff seat is always in). Its own write, the audience alone in the
 * evaluation's `PATCH`, outside the configuration's lock, by the domain's
 * rule (`audienceEditing`): free in draft and scheduled; while the exam is
 * open a ticked box is locked and the whole classroom stays out of reach of
 * "Some students"; nothing moves once it is over.
 *
 * "Some students" with none ticked yet is the screen's own state: the wire
 * says the whole classroom with an empty list, so nothing is sent until the
 * first tick, and the row says so.
 */
export function AudienceSetting({ detail, patch }: { detail: EvaluationDetail; patch: ConfigWriter<EvaluationPatch> }) {
  const t = useT();
  const { state, classroomId } = detail.evaluation;
  const stored = detail.audience;
  const editing = audienceEditing(state);
  const [choice, setChoice] = useState<Choice>(stored === null ? "whole" : "some");
  // A write from elsewhere (a make-up created partial, another tab) shows here.
  useEffect(() => {
    if (stored !== null) setChoice("some");
  }, [stored]);
  const classroom = useClassroom(classroomId);
  // Who was in when the row opened leads the list (a make-up's three among a
  // hundred, seen without scrolling); a tick made since does not move its row.
  const [first] = useState(() => new Set(stored ?? []));
  const lines = useMemo(
    () =>
      (classroom.data?.roster ?? [])
        .filter((line) => !line.staff)
        .sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id))),
    [classroom.data, first],
  );

  const ticked = new Set(stored ?? []);
  const write = (after: readonly string[]) => patch.mutate({ audience: [...after] });
  const pick = (next: Choice) => {
    setChoice(next);
    if (next === "whole" && stored !== null) write([]);
  };
  const toggle = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id);
    else next.delete(id);
    write([...next]);
  };

  const hint = PHASE_HINT[editing];
  const desc =
    choice === "whole"
      ? undefined
      : hint
        ? t(hint)
        : stored === null
          ? t("eval.audience.pickFirst")
          : t("eval.audience.desc.some", { n: ticked.size, total: lines.length });

  return (
    <SettingRow title={t("eval.audience")} desc={desc} stacked={choice === "some"}>
      <Segmented
        name="audience"
        label={t("eval.audience")}
        value={choice}
        disabled={patch.isPending || editing === "frozen"}
        onChange={pick}
        options={[
          { value: "whole", label: t("eval.audience.whole") },
          // Whole → some is a narrowing once students may be in the room.
          { value: "some", label: t("eval.audience.some"), disabled: editing === "grow" && stored === null },
        ]}
      />
      {choice === "some" ? (
        classroom.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : classroom.isError ? (
          <QueryError title={t("eval.makeup.loadFailed")} query={classroom} />
        ) : (
          <StudentChecklist
            legend={t("eval.audience")}
            rows={lines.map((line) => ({
              ...rosterRow(line),
              // Growing only: a ticked student stays (the last one too, which would send the whole classroom).
              locked: editing === "frozen" || (editing === "grow" && ticked.has(line.id)),
            }))}
            checked={ticked}
            onToggle={toggle}
            emptyLabel={t("eval.audience.noStudent")}
            disabled={patch.isPending}
          />
        )
      ) : null}
    </SettingRow>
  );
}
