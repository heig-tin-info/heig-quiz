/*
 * The partial audience of an exam (ADR-152, F-EVAL-38), on the staff's
 * screens: the person icon of a list row, the checklist of students the
 * make-up dialog and the audience editor share, the "Students concerned"
 * row of the advanced options, and the warning of an open make-up. A
 * student never reads any of it: the server lists a partial exam to its
 * audience only, with no badge.
 *
 * What may change in which state is the domain's rule (`audienceRefusal`,
 * `@quiz/domain`): the editor asks it of each box rather than restating it,
 * so a box the server would refuse is disabled, never sent.
 */
import { TriangleAlert, UsersRound } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import type { EvaluationDetail, EvaluationPatch, RosterEntry } from "@quiz/contracts";
import { audienceRefusal, displayName, isEvaluationOver, type Audience } from "@quiz/domain";

import { useClassroom } from "../course/parts";
import { useT, type TFunction } from "../i18n";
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
 * ADR-152 §4: a make-up still to be sat shares this exam's questions, so
 * showing them (the key at the release, the blank practice of ADR-142) shows
 * them to students who may still sit it. A warning beside the switch, never
 * a lock. Nothing while no make-up is open.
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
  /** Under the name, while ticked: why this tick deserves a second look. */
  warning?: string | null;
  /** The box cannot move, by the state's rule. */
  locked?: boolean;
}

/** From how many rows the search field earns its place. */
const SEARCH_FROM = 8;

/**
 * A searchable list of students, each a box (a classroom of about a hundred
 * at most): the make-up's candidates and the audience editor's roster. The
 * count of what is ticked heads it; the list scrolls inside its own frame,
 * so the dialog or the card around it keeps its size.
 */
export function StudentChecklist({
  legend,
  rows,
  checked,
  onToggle,
  disabled = false,
}: {
  legend: string;
  rows: readonly ChecklistRow[];
  checked: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [typed, setTyped] = useState("");
  const q = typed.trim().toLowerCase();
  const shown = useMemo(
    () => (q === "" ? rows : rows.filter((r) => `${r.name} ${r.email}`.toLowerCase().includes(q))),
    [rows, q],
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {rows.length >= SEARCH_FROM ? (
          <SearchInput
            size="sm"
            className="w-full sm:w-56"
            aria-label={t("eval.makeup.search")}
            placeholder={t("eval.makeup.search")}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        ) : null}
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
            return (
              <div key={row.id} className="px-3 py-2">
                <div className="flex items-center gap-3">
                  <Checkbox
                    className="min-w-0 flex-1"
                    checked={on}
                    disabled={disabled || row.locked}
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
                {on && row.warning ? (
                  <p className="mt-1 flex items-start gap-1.5 pl-[26px] text-xs text-fg-muted">
                    <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-warning" />
                    {row.warning}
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

/** A roster line as a checklist row, by last then first name like the candidates. */
const rosterRow = (line: RosterEntry): ChecklistRow => ({
  id: line.id,
  name: displayName({ givenName: line.prenom, familyName: line.nom, email: line.email }),
  email: line.email,
  claimed: line.status === "claimed",
});
const byName = (a: RosterEntry, b: RosterEntry) =>
  `${a.nom} ${a.prenom}`.localeCompare(`${b.nom} ${b.prenom}`) || a.email.localeCompare(b.email);

type Choice = "whole" | "some";

/** A line id for asking the rule about a narrowing as such (`audienceRefusal` reads no roster). */
const ANY_LINE = "any";

/**
 * "Students concerned" (ADR-152 §6), an exam's row of the advanced
 * options: the whole classroom by default, or some students ticked on the
 * roster's checklist, unclaimed lines included and the staff's never (a
 * staff seat is always in). Its own write, the audience alone in the
 * evaluation's `PATCH`, outside the configuration's lock: free in draft and
 * scheduled, only growing once the room may hold students, frozen from the
 * close. Each box asks `audienceRefusal` whether its move would be refused.
 *
 * "Some students" with none ticked yet is the screen's own state: the wire
 * says the whole classroom with an empty list, so nothing is sent until the
 * first tick, and the row says so.
 */
export function AudienceSetting({ detail, patch }: { detail: EvaluationDetail; patch: ConfigWriter<EvaluationPatch> }) {
  const t = useT();
  const { mode, state, classroomId } = detail.evaluation;
  const stored: Audience = detail.audience;
  const [choice, setChoice] = useState<Choice>(stored === null ? "whole" : "some");
  // A write from elsewhere (a make-up created partial, another tab) shows here.
  useEffect(() => {
    if (stored !== null) setChoice("some");
  }, [stored]);
  const classroom = useClassroom(classroomId);
  // Who was in when the row opened leads the list, so a make-up's few
  // students show without scrolling a class of a hundred; a tick made
  // since does not move its row.
  const [first] = useState(() => new Set(stored ?? []));
  const lines = useMemo(
    () =>
      (classroom.data?.roster ?? [])
        .filter((line) => !line.staff)
        .sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)) || byName(a, b)),
    [classroom.data, first],
  );

  const ticked = new Set(stored ?? []);
  const refused = (after: Audience) => audienceRefusal({ mode, state, before: stored, after }) !== null;
  const write = (after: readonly string[]) => patch.mutate({ audience: [...after] });
  const over = isEvaluationOver(state);
  // Whole → some is a narrowing once students may be in the room, whichever
  // line it names: the rule is asked with a stand-in, the roster not needed.
  const someLocked = stored === null && refused([ANY_LINE]);
  const wholeLocked = stored !== null && refused(null);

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

  const desc = over
    ? stored === null
      ? undefined
      : t("eval.audience.desc.frozen")
    : stored !== null && state !== "draft" && state !== "scheduled"
      ? t("eval.audience.desc.open")
      : choice === "some" && stored !== null
        ? t("eval.audience.desc.some", { n: ticked.size, total: lines.length })
        : choice === "some"
          ? t("eval.audience.pickFirst")
          : undefined;

  return (
    <SettingRow title={t("eval.audience")} desc={desc} stacked={choice === "some"}>
      <Segmented
        name="audience"
        label={t("eval.audience")}
        value={choice}
        disabled={patch.isPending || over}
        onChange={pick}
        options={[
          { value: "whole", label: t("eval.audience.whole"), disabled: wholeLocked },
          { value: "some", label: t("eval.audience.some"), disabled: someLocked },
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
            rows={lines.map((line) => {
              const row = rosterRow(line);
              const after = ticked.has(line.id) ? [...ticked].filter((id) => id !== line.id) : [...ticked, line.id];
              // Judged as the list it leaves, empty included: unticking the
              // last one of an open exam is a narrowing (it would send the
              // whole classroom, which only "Whole classroom" may choose).
              return { ...row, locked: refused(after) };
            })}
            checked={ticked}
            onToggle={toggle}
            disabled={patch.isPending}
          />
        )
      ) : null}
    </SettingRow>
  );
}
