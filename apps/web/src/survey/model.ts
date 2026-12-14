/*
 * The pure half of the staff's survey screens (ADR-153): the badge of a
 * state, the one primary action of the page, the words of a refusal, and the
 * editor's arithmetic on items — new, moved, duplicated, removed — with the
 * stable ids of §6. No component, so every rule is tested on its own.
 */
import { SurveyItem, type SurveyActivitySummary, type SurveyComments, type SurveyDetail, type SurveyErrorCode, type SurveyState } from "@quiz/contracts";
import { SCALE_POINTS, SURVEY_LIMITS, surveyDraftOpensLater, type ScalePreset, type SurveyDatesRefusal, type SurveyItemType } from "@quiz/domain";

import type { Dict, TFunction } from "../i18n";
import type { BadgeStyle } from "../ui";

/**
 * The staff's colour grammar (ADR-104, amendment of 2026-12-12): zinc in
 * preparation, blue scheduled, green open to the students, and zinc again
 * once closed — nothing awaits the staff: the results are read, never
 * released. Never the accent.
 */
const STATE_STYLE: Record<SurveyState, BadgeStyle> = {
  draft: { tone: "zinc" },
  scheduled: { tone: "blue" },
  open: { tone: "green" },
  closed: { tone: "zinc" },
};

export const surveyStateStyle = (state: SurveyState): BadgeStyle => STATE_STYLE[state];
export const surveyStateLabel = (state: SurveyState, t: TFunction): string => t(`survey.state.${state}`);

/** The deadline the badge of a staff table counts down to (ADR-104): an open survey's close. */
export const surveyTimerAt = (s: Pick<SurveyActivitySummary, "state" | "closesAt">): string | null =>
  s.state === "open" ? s.closesAt : null;

/**
 * The page's one primary action (ADR-127 §2): a draft is published now, or
 * scheduled when its opening is a date to come (`surveyDraftOpensLater`). A
 * scheduled survey has none (Publish now is a secondary button), nor has an
 * open or a closed one.
 */
export function surveyPrimary(s: Pick<SurveyDetail, "state" | "opensAt">, now: number): "publish" | "schedule" | null {
  if (s.state !== "draft") return null;
  return surveyDraftOpensLater(s.opensAt === null ? null : new Date(s.opensAt), new Date(now)) ? "schedule" : "publish";
}

/** The words of each refusal the staff's routes give, by code (`SURVEY_REFUSALS` and the guards'). */
export const SURVEY_REFUSAL: Partial<Record<SurveyErrorCode | "owner_required" | "llm_not_configured", keyof Dict>> = {
  survey_frozen: "survey.refusal.frozen",
  no_items: "survey.refusal.noItems",
  dates_required: "survey.refusal.datesRequired",
  opens_past: "survey.refusal.opensPast",
  closes_before_opens: "survey.refusal.closesBeforeOpens",
  closes_past: "survey.refusal.closesPast",
  classroom_archived: "survey.refusal.classroomArchived",
  wrong_state: "survey.refusal.wrongState",
  survey_stale: "survey.refusal.stale",
  comments_never: "survey.refusal.commentsNever",
  analysis_unavailable: "survey.refusal.analysisUnavailable",
  analysis_too_large: "survey.analysis.tooLarge",
  analysis_running: "survey.refusal.analysisRunning",
  synthesis_withdrawn: "survey.refusal.synthesisWithdrawn",
  llm_not_configured: "survey.analysis.failure.llm_not_configured",
  owner_required: "error.ownerRequired",
};

/** The refusals of the dates (`surveyDatesRefusal`): a move refused for one puts the focus on that date, its words in the page's alert. */
export const DATE_REFUSALS: ReadonlySet<string> = new Set<SurveyDatesRefusal>(["dates_required", "opens_past", "closes_before_opens", "closes_past"]);

// --- Items -------------------------------------------------------------------

/** A preset's label of `point` (1 to 5) as its translation key (§4): a preset's labels are never stored. */
export const presetLabelKey = (preset: Exclude<ScalePreset, "custom">, point: 1 | 2 | 3 | 4 | 5) => `survey.preset.${preset}.${point}` as const;

/** The five points, as `presetLabelKey` takes them. */
const POINTS = [1, 2, 3, 4, 5] as const;

type ScaleItem = Extract<SurveyItem, { type: "scale" }>;

/** A scale's five labels as the reader reads them: a preset's translated, a custom one's as written. */
export function scaleLabels(item: Pick<ScaleItem, "preset" | "labels">, t: TFunction): string[] {
  if (item.preset === "custom") return item.labels ?? Array.from({ length: SCALE_POINTS }, () => "");
  const preset = item.preset;
  return POINTS.map((point) => t(presetLabelKey(preset, point)));
}

/** A scale's five labels as a student answers them: an empty custom label is said "Point n". */
export function pointLabels(item: Pick<ScaleItem, "preset" | "labels">, t: TFunction): string[] {
  return scaleLabels(item, t).map((label, i) => label || t("survey.scale.point", { n: i + 1 }));
}

/**
 * A scale moved to another preset. A preset keeps no labels nor reading
 * (`preset_fixed`); a custom scale starts from the labels it is leaving, so
 * the teacher edits words rather than five empty fields.
 */
export function withPreset(item: ScaleItem, preset: ScalePreset, t: TFunction): ScaleItem {
  const { labels: _labels, reading: _reading, ...rest } = item;
  if (preset !== "custom") return { ...rest, preset };
  return { ...rest, preset, labels: scaleLabels(item, t), reading: item.reading ?? "diverging" };
}

/** The default cap of a `text` answer: a few lines (§3). */
export const TEXT_MAX_LENGTH = 1000;

/** A fresh id, not among `taken`: letters and digits, as `SurveyKey` allows. */
export function freshId(taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    const id = random().toString(36).slice(2, 10);
    if (id.length > 0 && !used.has(id)) return id;
  }
}

/** A new item of `type`, its question left to write; a choice starts with two options to name. */
export function newItem(type: SurveyItemType, taken: readonly SurveyItem[], random?: () => number): SurveyItem {
  const id = freshId(taken.map((i) => i.id), random);
  switch (type) {
    case "scale":
      return { id, type, prompt: "", preset: "satisfaction", comment: false, notApplicable: false, required: false };
    case "choice": {
      const first = freshId([], random);
      return {
        id,
        type,
        prompt: "",
        multiple: false,
        options: [
          { id: first, label: "" },
          { id: freshId([first], random), label: "" },
        ],
        other: false,
        required: false,
      };
    }
    case "text":
      return { id, type, prompt: "", maxLength: TEXT_MAX_LENGTH, required: false };
    case "intro":
      return { id, type, markdown: "" };
  }
}

/** `items` with the one at `index` moved by `by` places, unchanged at either end. */
export function moved<T>(items: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (to < 0 || to >= items.length) return [...items];
  const next = [...items];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/**
 * A copy of the item at `index`, inserted after it under a fresh id. A
 * choice's options keep theirs: they are unique within their item only.
 */
export function duplicated(items: readonly SurveyItem[], index: number, random?: () => number): SurveyItem[] {
  const copy = { ...items[index]!, id: freshId(items.map((i) => i.id), random) } as SurveyItem;
  return [...items.slice(0, index + 1), copy, ...items.slice(index + 1)];
}

/** Whether an item is ready to be stored: the contract takes it (its question written, every label named). */
export const itemComplete = (item: SurveyItem): boolean => SurveyItem.safeParse(item).success;

/**
 * Why an item is not stored yet, said under its card, or null once complete.
 * An intro over its limit says the limit and its length: a rich surface has
 * no `maxLength` to stop it.
 */
export function itemGap(item: SurveyItem, t: TFunction): string | null {
  if (itemComplete(item)) return null;
  if (item.type !== "intro") return t("survey.item.incomplete");
  const n = item.markdown.trim().length;
  return n > SURVEY_LIMITS.intro ? t("eval.questions.intro.tooLong", { max: SURVEY_LIMITS.intro, n }) : t("survey.item.incomplete.intro");
}

/** "3 of 25", the share of §14 — what the staff read of the answers while open, and once closed. */
export function participationRate(p: { sent: number; seats: number }): number | null {
  return p.seats === 0 ? null : p.sent / p.seats;
}

/** What the students read of the comments setting (§10, §20), as the staff see it: "Students read: "…"". */
export const commentsNotice = (comments: SurveyComments, t: TFunction): string =>
  t("survey.comments.told", { text: t(`survey.comments.notice.${comments}`) });
