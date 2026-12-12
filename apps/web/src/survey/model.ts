/*
 * The pure half of the staff's survey screens (ADR-153): the badge of a
 * state, the one primary action of the page, the words of a refusal, and the
 * editor's arithmetic on items — new, moved, duplicated, removed — with the
 * stable ids of §6. No component, so every rule is tested on its own.
 */
import type { SurveyActivitySummary, SurveyDetail, SurveyItem, SurveyState } from "@quiz/contracts";
import { SCALE_POINTS, type ScalePreset, type SurveyItemType } from "@quiz/domain";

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
 * scheduled when its opening is a date to come. A scheduled survey has none
 * (Publish now is a secondary button), nor has an open or a closed one.
 */
export function surveyPrimary(s: Pick<SurveyDetail, "state" | "opensAt">, now: number): "publish" | "schedule" | null {
  if (s.state !== "draft") return null;
  return s.opensAt !== null && new Date(s.opensAt).getTime() > now ? "schedule" : "publish";
}

/** The words of each refusal the staff's routes give, by code (`SURVEY_REFUSALS` and the guards'). */
export const SURVEY_REFUSAL: Partial<Record<string, keyof Dict>> = {
  survey_frozen: "survey.refusal.frozen",
  no_items: "survey.refusal.noItems",
  dates_required: "survey.refusal.datesRequired",
  opens_past: "survey.refusal.opensPast",
  closes_before_opens: "survey.refusal.closesBeforeOpens",
  closes_past: "survey.refusal.closesPast",
  classroom_archived: "survey.refusal.classroomArchived",
  wrong_state: "survey.refusal.wrongState",
  owner_required: "survey.refusal.ownerRequired",
};

// --- Items -------------------------------------------------------------------

/** The presets' labels as translation keys (§4): a preset's labels are never stored. */
export const PRESET_LABELS: Record<Exclude<ScalePreset, "custom">, readonly (keyof Dict)[]> = {
  faces: ["survey.preset.faces.1", "survey.preset.faces.2", "survey.preset.faces.3", "survey.preset.faces.4", "survey.preset.faces.5"],
  satisfaction: [
    "survey.preset.satisfaction.1",
    "survey.preset.satisfaction.2",
    "survey.preset.satisfaction.3",
    "survey.preset.satisfaction.4",
    "survey.preset.satisfaction.5",
  ],
  agreement: [
    "survey.preset.agreement.1",
    "survey.preset.agreement.2",
    "survey.preset.agreement.3",
    "survey.preset.agreement.4",
    "survey.preset.agreement.5",
  ],
  pace: ["survey.preset.pace.1", "survey.preset.pace.2", "survey.preset.pace.3", "survey.preset.pace.4", "survey.preset.pace.5"],
};

type ScaleItem = Extract<SurveyItem, { type: "scale" }>;

/** A scale's five labels as the reader reads them: a preset's translated, a custom one's as written. */
export function scaleLabels(item: Pick<ScaleItem, "preset" | "labels">, t: TFunction): string[] {
  if (item.preset === "custom") return item.labels ?? Array.from({ length: SCALE_POINTS }, () => "");
  return PRESET_LABELS[item.preset].map((key) => t(key));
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

/** Whether an item is ready to be stored: its question written, every label named (the contract's rule). */
export function itemComplete(item: SurveyItem): boolean {
  if (item.type === "intro") return item.markdown.trim() !== "";
  if (item.prompt.trim() === "") return false;
  if (item.type === "choice") return item.options.length > 0 && item.options.every((o) => o.label.trim() !== "");
  if (item.type === "scale" && item.preset === "custom") return (item.labels ?? []).every((l) => l.trim() !== "");
  return true;
}

/** "3 of 25", the share of §14 — what the staff read of the answers while open, and once closed. */
export function participationRate(p: { sent: number; seats: number }): number | null {
  return p.seats === 0 ? null : p.sent / p.seats;
}
