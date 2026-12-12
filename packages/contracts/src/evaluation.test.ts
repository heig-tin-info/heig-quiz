import { describe, expect, it } from "vitest";

import {
  DEFAULT_MCQ_POLICY,
  EVALUATION_DURATION_MAX_MINUTES,
  EvaluationCreate,
  EvaluationMakeup,
  EvaluationPatch,
  MakeupCandidates,
  McqPolicy,
  TemplateNew,
  EvaluationSettings,
  EvaluationSettingsPatch,
  RetakeSettings,
  TemplatePatch,
  categorizePolicyOf,
  conditionsOf,
  negativeMarkingOf,
  retakesOf,
  FeedbackPolicy,
  GradingScale,
  defaultFeedbackPolicy,
  defaultGradingScale,
  defaultSettings,
} from "./evaluation.js";
import { evaluationConditionsOf } from "./live.js";

describe("defaultSettings", () => {
  it("is what a freshly created evaluation gets", () => {
    expect(defaultSettings()).toEqual({
      navigation: "free",
      lobby: "manual",
      shuffleItems: false,
      shuffleChoices: true,
      timing: "duration",
      logVisibility: true,
      requireFullscreen: false,
    });
  });

  it("drops the withdrawn presentation and progress-bar keys of a stored row (F-EVAL-08)", () => {
    const stored = { navigation: "free", presentation: "continuous", showProgressBar: false };
    expect(EvaluationSettings.parse(stored)).toEqual(defaultSettings());
    expect(EvaluationSettingsPatch.parse({ presentation: "zen", showProgressBar: true })).toEqual({});
  });

  it("declares no poll block until an evaluation is one", () => {
    expect(defaultSettings().poll).toBeUndefined();
  });

  it("returns a fresh object every time, so two evaluations never share one", () => {
    expect(defaultSettings()).not.toBe(defaultSettings());
  });

  it("round-trips through its own schema", () => {
    expect(EvaluationSettings.parse(defaultSettings())).toEqual(defaultSettings());
  });
});

describe("defaultGradingScale", () => {
  it("is linear, rounded to the nearest", () => {
    expect(defaultGradingScale()).toEqual({ kind: "linear", rounding: "nearest" });
  });

  it("round-trips through its own schema", () => {
    expect(GradingScale.parse(defaultGradingScale())).toEqual(defaultGradingScale());
  });
});

describe("defaultFeedbackPolicy", () => {
  it("shows the answer on release and never the key", () => {
    expect(defaultFeedbackPolicy()).toEqual({
      when: "on_release",
      showAnswer: true,
      showKey: false,
      showExplanation: false,
      showHiddenCaseNames: true,
      showTeacherComment: true,
    });
  });

  it("round-trips through its own schema", () => {
    expect(FeedbackPolicy.parse(defaultFeedbackPolicy())).toEqual(defaultFeedbackPolicy());
  });
});

describe("DEFAULT_MCQ_POLICY", () => {
  it("is a member of the wire enum", () => {
    expect(() => EvaluationSettings.parse({})).not.toThrow();
    expect(McqPolicy.options).toContain(DEFAULT_MCQ_POLICY);
  });

  // ADR-154: proportional by default, for a teacher without a preference.
  it("is the proportional policy", () => {
    expect(DEFAULT_MCQ_POLICY).toBe("symmetric");
  });
});

/*
 * #71: a patch carries what the caller sent and nothing else. Under zod 4 a
 * `.partial()` of a defaulted schema re-applies every default, and the
 * service's merge then reset the timing and the waiting room of a take-home
 * exercise the moment a teacher ticked "shuffle the questions".
 */
describe("EvaluationPatch", () => {
  it("keeps a settings patch to the fields it names", () => {
    expect(EvaluationPatch.parse({ settings: { shuffleItems: true } })).toEqual({
      settings: { shuffleItems: true },
    });
  });

  it("keeps a feedback patch to the fields it names", () => {
    expect(EvaluationPatch.parse({ feedbackPolicy: { showKey: true } })).toEqual({
      feedbackPolicy: { showKey: true },
    });
  });

  it("still validates each field it carries", () => {
    expect(EvaluationPatch.safeParse({ settings: { timing: "whenever" } }).success).toBe(false);
    expect(EvaluationPatch.safeParse({ feedbackPolicy: { when: "later" } }).success).toBe(false);
  });

  it("caps the time limit at 8 hours (product owner, 2026-10-09)", () => {
    expect(EVALUATION_DURATION_MAX_MINUTES).toBe(480);
    expect(EvaluationPatch.safeParse({ durationS: 8 * 3600 }).success).toBe(true);
    expect(EvaluationPatch.safeParse({ durationS: 8 * 3600 + 1 }).success).toBe(false);
    expect(TemplatePatch.safeParse({ durationS: 8 * 3600 + 1 }).success).toBe(false);
    expect(EvaluationPatch.safeParse({ durationS: 30 }).success).toBe(true);
    expect(EvaluationPatch.safeParse({ durationS: 29 }).success).toBe(false);
  });
});

describe("retake settings (F-EVAL-15)", () => {
  it("reads a stored evaluation without the field as one attempt", () => {
    expect(EvaluationSettings.parse({}).retakes).toBeUndefined();
    expect(retakesOf(EvaluationSettings.parse({}))).toEqual({
      enabled: false,
      keep: "best",
      maxAttempts: null,
    });
  });

  it("fills the omitted fields of the object and bounds the maximum", () => {
    expect(RetakeSettings.parse({ enabled: true })).toEqual({
      enabled: true,
      keep: "best",
      maxAttempts: null,
    });
    expect(RetakeSettings.safeParse({ enabled: true, maxAttempts: 1 }).success).toBe(false);
    expect(RetakeSettings.safeParse({ enabled: true, keep: "worst" }).success).toBe(false);
  });

  it("travels whole in a settings patch, and is absent when not sent", () => {
    expect(EvaluationSettingsPatch.parse({ shuffleItems: true })).not.toHaveProperty("retakes");
    expect(
      EvaluationSettingsPatch.parse({ retakes: { enabled: true, keep: "last", maxAttempts: 3 } }).retakes,
    ).toEqual({ enabled: true, keep: "last", maxAttempts: 3 });
  });
});

describe("negative marking (ADR-026)", () => {
  it("is absent, and off, on a stored evaluation that never set it", () => {
    const settings = EvaluationSettings.parse({});
    expect(settings).not.toHaveProperty("negativeMarking");
    expect(negativeMarkingOf(settings)).toBe(false);
  });

  it("travels in a settings patch, alone", () => {
    expect(EvaluationSettingsPatch.parse({ negativeMarking: true })).toEqual({ negativeMarking: true });
    expect(negativeMarkingOf(EvaluationSettings.parse({ negativeMarking: true }))).toBe(true);
  });
});

describe("the categorize policy (ADR-036)", () => {
  it("is absent on a stored evaluation, and reads as per_item", () => {
    const settings = EvaluationSettings.parse({});
    expect(settings).not.toHaveProperty("categorizePolicy");
    expect(categorizePolicyOf(settings)).toBe("per_item");
  });

  it("travels in a settings patch, alone, and refuses an unknown policy", () => {
    expect(EvaluationSettingsPatch.parse({ categorizePolicy: "all_or_nothing" })).toEqual({
      categorizePolicy: "all_or_nothing",
    });
    expect(EvaluationSettingsPatch.safeParse({ categorizePolicy: "symmetric" }).success).toBe(false);
    expect(categorizePolicyOf(EvaluationSettings.parse({ categorizePolicy: "all_or_nothing" }))).toBe(
      "all_or_nothing",
    );
  });
});

describe("conditions (ADR-079)", () => {
  it("are absent, and none, on a stored evaluation that never set them", () => {
    const settings = EvaluationSettings.parse({});
    expect(settings).not.toHaveProperty("conditions");
    expect(conditionsOf(settings)).toEqual([]);
  });

  it("travel whole in a settings patch, trimmed, within their limits", () => {
    expect(EvaluationSettingsPatch.parse({ conditions: [{ kind: "allowed", text: "  Notes " }] })).toEqual({
      conditions: [{ kind: "allowed", text: "Notes" }],
    });
    const bad = [
      [{ kind: "allowed", text: "  " }],
      [{ kind: "allowed", text: "x".repeat(201) }],
      [{ kind: "maybe", text: "Notes" }],
      [{ kind: "info", text: "Notes", catalogId: "not-a-uuid" }],
      Array.from({ length: 21 }, () => ({ kind: "info", text: "Line" })),
    ];
    for (const conditions of bad) expect(EvaluationSettingsPatch.safeParse({ conditions }).success).toBe(false);
  });
});

describe("evaluationConditionsOf (ADR-079)", () => {
  const settings = EvaluationSettings.parse({
    logVisibility: false,
    conditions: [{ kind: "provided", text: "A formula sheet", catalogId: "5b0c3f2e-8a7d-4c1b-9e6f-2d3a4b5c6d7e" }],
  });
  const input = { settings, durationS: null, closesAt: null, timeBonusPercent: 0, documentCount: 0 };

  it("strips the catalog reference of the announced ones", () => {
    expect(evaluationConditionsOf({ ...input, mode: "exam" }).announced).toEqual([
      { kind: "provided", text: "A formula sheet" },
    ]);
  });

  it("gives a poll none, whatever its row says", () => {
    expect(evaluationConditionsOf({ ...input, mode: "poll" })).toEqual({ announced: [], imposed: [] });
  });
});

describe("the partial audience (ADR-152)", () => {
  const LINE = "22222222-2222-4222-8222-222222222222";

  it("takes an audience at creation and in a patch, never in a template's", () => {
    expect(EvaluationCreate.parse({ title: "TE1-2", audience: [LINE] }).audience).toEqual([LINE]);
    expect(EvaluationPatch.parse({ audience: [] }).audience).toEqual([]);
    expect(TemplatePatch.safeParse({ audience: [LINE] }).success).toBe(false);
    expect(TemplateNew.parse({ title: "T", audience: [LINE] })).not.toHaveProperty("audience");
  });

  it("organises a make-up for at least one roster line", () => {
    expect(EvaluationMakeup.safeParse({ title: "TE1-2", audience: [] }).success).toBe(false);
    expect(EvaluationMakeup.safeParse({ title: "TE1-2", audience: ["not-a-uuid"] }).success).toBe(false);
    expect(EvaluationMakeup.parse({ title: " TE1-2 ", audience: [LINE] }).title).toBe("TE1-2");
  });

  it("lists the dialog's candidates with their source state", () => {
    const candidate = { enrollmentId: LINE, nom: "Doe", prenom: "Ada", email: "ada@heig.test", claimed: false, state: "excused" };
    expect(MakeupCandidates.parse({ candidates: [candidate] }).candidates).toHaveLength(1);
    expect(MakeupCandidates.safeParse({ candidates: [{ ...candidate, state: "graded" }] }).success).toBe(false);
  });
});
