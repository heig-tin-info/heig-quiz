import { describe, expect, it } from "vitest";

import type { SurveyItem } from "@quiz/contracts";
import { SCALE_PRESET_LABELS } from "@quiz/domain";

import type { TFunction } from "../i18n";
import { survey as en } from "../i18n/en/survey";
import { duplicated, freshId, itemComplete, moved, newItem, pointLabels, surveyPrimary, withPreset } from "./model";

/** A `t` that names its key, so a test reads which words were chosen. */
const t = ((key: string) => key) as TFunction;
const NOW = Date.parse("2026-12-12T10:00:00Z");
/** A deterministic `random`: 0.1, 0.2, … */
const counter = () => {
  let n = 0;
  return () => (n = (n + 1) % 10) / 10 + 0.01;
};

describe("the page's primary action (ADR-127 §2)", () => {
  it("publishes a draft without an opening, or one whose opening has passed", () => {
    expect(surveyPrimary({ state: "draft", opensAt: null }, NOW)).toBe("publish");
    expect(surveyPrimary({ state: "draft", opensAt: "2026-12-11T10:00:00Z" }, NOW)).toBe("publish");
  });
  it("schedules a draft whose opening is to come", () => {
    expect(surveyPrimary({ state: "draft", opensAt: "2026-12-13T10:00:00Z" }, NOW)).toBe("schedule");
  });
  it("has none past the draft", () => {
    for (const state of ["scheduled", "open", "closed"] as const) {
      expect(surveyPrimary({ state, opensAt: "2026-12-13T10:00:00Z" }, NOW)).toBeNull();
    }
  });
});

describe("the items", () => {
  it("starts each type empty, under an id not taken", () => {
    const taken: SurveyItem[] = [{ id: "a", type: "intro", markdown: "x" }];
    for (const type of ["scale", "choice", "text", "intro"] as const) {
      const item = newItem(type, taken);
      expect(item.type).toBe(type);
      expect(item.id).not.toBe("a");
      expect(itemComplete(item)).toBe(false);
    }
    const choice = newItem("choice", taken, counter());
    if (choice.type !== "choice") throw new Error(choice.type);
    expect(new Set(choice.options.map((o) => o.id)).size).toBe(2);
  });

  it("draws a fresh id until it is free", () => {
    const values = [0.5, 0.5, 0.25];
    const id = freshId([(0.5).toString(36).slice(2, 10)], () => values.shift()!);
    expect(id).toBe((0.25).toString(36).slice(2, 10));
  });

  it("moves an item, unchanged at either end", () => {
    expect(moved(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moved(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(moved(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });

  it("duplicates after the original under a new id, the options' ids kept", () => {
    const items: SurveyItem[] = [
      { id: "q1", type: "choice", prompt: "P", multiple: false, options: [{ id: "o1", label: "A" }], other: false, required: true },
      { id: "q2", type: "text", prompt: "T", maxLength: 1000, required: false },
    ];
    const next = duplicated(items, 0, counter());
    expect(next.map((i) => i.type)).toEqual(["choice", "choice", "text"]);
    expect(next[1]!.id).not.toBe("q1");
    expect(next[1]).toMatchObject({ prompt: "P", options: [{ id: "o1", label: "A" }] });
  });

  it("is complete once its question and every label are written", () => {
    const scale: SurveyItem = { id: "s", type: "scale", prompt: "Q", preset: "custom", labels: ["1", "2", "", "4", "5"], comment: false, notApplicable: false, required: false };
    expect(itemComplete(scale)).toBe(false);
    expect(itemComplete({ ...scale, labels: ["1", "2", "3", "4", "5"] })).toBe(true);
    expect(itemComplete({ id: "c", type: "choice", prompt: "Q", multiple: true, options: [{ id: "o", label: " " }], other: false, required: false })).toBe(false);
    expect(itemComplete({ id: "t", type: "text", prompt: "  ", maxLength: 10, required: false })).toBe(false);
  });
});

describe("a scale's preset (§4)", () => {
  const scale: Extract<SurveyItem, { type: "scale" }> = { id: "s", type: "scale", prompt: "Q", preset: "agreement", comment: true, notApplicable: false, required: false };

  it("turns custom from the labels it leaves, read as ordered", () => {
    expect(withPreset(scale, "custom", t)).toEqual({
      ...scale,
      preset: "custom",
      labels: ["survey.preset.agreement.1", "survey.preset.agreement.2", "survey.preset.agreement.3", "survey.preset.agreement.4", "survey.preset.agreement.5"],
      reading: "diverging",
    });
  });

  it("names an empty custom label by its point for the student, a preset's by its words", () => {
    expect(pointLabels({ preset: "custom", labels: ["low", "", "mid", "", "high"] }, t)).toEqual(["low", "survey.scale.point", "mid", "survey.scale.point", "high"]);
    expect(pointLabels({ preset: "pace" }, t)[0]).toBe("survey.preset.pace.1");
  });

  it("keeps neither labels nor reading on a preset", () => {
    const custom = { ...scale, preset: "custom" as const, labels: ["a", "b", "c", "d", "e"], reading: "centered" as const };
    expect(withPreset(custom, "pace", t)).toEqual({ ...scale, preset: "pace" });
  });
});

describe("the presets' English labels", () => {
  it("are the domain's, the words the AI analysis reads (ADR-153 §22)", () => {
    for (const [preset, labels] of Object.entries(SCALE_PRESET_LABELS)) {
      const shown = labels.map((_, n) => en[`survey.preset.${preset}.${n + 1}` as keyof typeof en]);
      expect(shown).toEqual([...labels]);
    }
  });
});
