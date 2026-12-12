/**
 * The type-specific half of the leak test (PLAN-MVP §2.5, docs/05 §5.7,
 * N-SEC-04). The generic half — the full fixture of `./testing.ts` through
 * `toStudent`, shuffle on and off, searched for every forbidden key and every
 * secret value — is the registry's contract test, for every type at once.
 */
import { describe, expect, it } from "vitest";
import { findStudentLeaks } from "@quiz/core/testing";
import { mcqLeakFixture, multipleConfig, SECRET_CONFIG } from "./test/fixtures.js";
import { McqConfigSchema } from "./schema.js";
import { choiceOrder, mcqServer } from "./server.js";

/** Shuffle on and off, the preview's seed and a spread of attempts'. */
const VIEWS = [0, 1, 7, 42, 99, 2024].flatMap((seed) =>
  [true, false].map((shuffle) => ({ seed, itemId: "item-1", shuffle })),
);

describe("toStudent", () => {
  it("keeps exactly the fields the player needs", () => {
    const student = mcqServer.toStudent(SECRET_CONFIG, { seed: 7, itemId: "i", shuffle: true });
    expect(Object.keys(student).sort()).toEqual(["choices", "mode", "prompt"]);
  });

  it("carries maxSelections when the teacher set one", () => {
    const config = McqConfigSchema.parse({
      ...SECRET_CONFIG,
      mode: "multiple",
      maxSelections: 2,
    });
    const student = mcqServer.toStudent(config, { seed: 1, itemId: "i", shuffle: false });
    expect(student.maxSelections).toBe(2);
  });

  /*
   * ADR-097 (audit H2): a choice's id is its displayed position. A canonical
   * id named the key whenever the teacher typed it first — the editor's
   * default — whatever the shuffle drew. Asserted for every view, the
   * identity permutation included: "the ids are not the canonical order"
   * would fail whenever the shuffle draws the identity, and prove nothing.
   */
  it.each(VIEWS)("names each choice by its displayed position (seed $seed, shuffle $shuffle)", (view) => {
    const student = mcqServer.toStudent(SECRET_CONFIG, view);
    const order = choiceOrder(SECRET_CONFIG, view);
    expect(student.choices.map((choice) => choice.id)).toEqual(order.map((_, position) => position));
    expect(student.choices.map((choice) => choice.text)).toEqual(
      order.map((canonical) => SECRET_CONFIG.choices[canonical]!.text),
    );
  });

  it("gives the teacher preview (seed 0) a stable order", () => {
    const preview = { seed: 0, itemId: "item-1", shuffle: true };
    expect(mcqServer.toStudent(SECRET_CONFIG, preview)).toEqual(
      mcqServer.toStudent(SECRET_CONFIG, preview),
    );
  });

  /*
   * ADR-026: under the evaluation's negative marking the student is told that
   * wrong answers cost points — one flag, and nothing else of the scoring.
   */
  it("says negative marking is on, and still leaks neither key nor policy", () => {
    const view = {
      seed: 7,
      itemId: "i",
      shuffle: true,
      defaults: { mcq: { policy: "discordance", negativeMarking: true } },
    };
    const student = mcqServer.toStudent(SECRET_CONFIG, view);
    expect(student.negativeMarking).toBe(true);
    expect(Object.keys(student).sort()).toEqual(["choices", "mode", "negativeMarking", "prompt"]);
    expect(mcqServer.studentSchema.safeParse(student).success).toBe(true);
    // The flag itself is `true` here, so that one secret of the fixture is
    // out of this search; `"correct"` (the common floor) still covers the key.
    const leaks = findStudentLeaks(student, {
      forbiddenKeys: mcqLeakFixture.forbiddenKeys,
      secrets: mcqLeakFixture.secrets.filter((secret) => secret !== "true"),
    });
    expect(leaks).toEqual([]);
  });

  it("says nothing when negative marking is off or unreadable", () => {
    for (const defaults of [
      { mcq: { policy: "symmetric", negativeMarking: false } },
      { mcq: { policy: "symmetric" } },
      { mcq: "negative" },
    ]) {
      const student = mcqServer.toStudent(SECRET_CONFIG, { seed: 7, itemId: "i", shuffle: false, defaults });
      expect(student.negativeMarking).toBeUndefined();
    }
  });
});

/*
 * ADR-154: under the proportional policy (`symmetric`) the student is told
 * that a wrong tick takes away part of the question's points — one flag,
 * computed from the RESOLVED policy only, never from the key.
 */
describe("toStudent — the proportional policy's line", () => {
  const evaluation = (policy: string, extra: Record<string, unknown> = {}) => ({
    seed: 7,
    itemId: "i",
    shuffle: true,
    defaults: { mcq: { policy, negativeMarking: false, scored: true, ...extra } },
  });
  /** Searched for in every view that carries the flag: the key's marker and every policy's name. */
  const secrets = ["symmetric", "all_or_nothing", "discordance", "true_false", "ripkey", "inherit"];
  const leaksOf = (student: unknown) =>
    findStudentLeaks(student, { forbiddenKeys: [...mcqLeakFixture.forbiddenKeys, "correct", "scored"], secrets });

  it("tells a multiple-answer question that inherits a proportional evaluation, and nothing else", () => {
    const student = mcqServer.toStudent(multipleConfig(), evaluation("symmetric"));
    expect(student.wrongTickCosts).toBe(true);
    expect(Object.keys(student).sort()).toEqual(["choices", "mode", "prompt", "wrongTickCosts"]);
    expect(mcqServer.studentSchema.safeParse(student).success).toBe(true);
    expect(leaksOf(student)).toEqual([]);
  });

  it("follows the question's own policy over the evaluation's", () => {
    const own = mcqServer.toStudent(multipleConfig({ policy: "symmetric" }), evaluation("all_or_nothing"));
    expect(own.wrongTickCosts).toBe(true);
    expect(leaksOf(own)).toEqual([]);
    const exact = mcqServer.toStudent(multipleConfig({ policy: "all_or_nothing" }), evaluation("symmetric"));
    expect(exact.wrongTickCosts).toBeUndefined();
  });

  it.each(["all_or_nothing", "true_false", "discordance", "ripkey"])("says nothing under %s", (policy) => {
    const student = mcqServer.toStudent(multipleConfig(), evaluation(policy));
    expect(student.wrongTickCosts).toBeUndefined();
    expect(Object.keys(student).sort()).toEqual(["choices", "mode", "prompt"]);
  });

  it("never on a single-answer question, which is all or nothing", () => {
    const single = McqConfigSchema.parse({ ...SECRET_CONFIG, policy: "symmetric" });
    expect(mcqServer.toStudent(single, evaluation("symmetric")).wrongTickCosts).toBeUndefined();
  });

  it("gives way to negative marking, which has its own line", () => {
    const student = mcqServer.toStudent(multipleConfig(), evaluation("symmetric", { negativeMarking: true }));
    expect(student.negativeMarking).toBe(true);
    expect(student.wrongTickCosts).toBeUndefined();
  });

  it("never on a poll, nor in a view built for no evaluation", () => {
    const poll = mcqServer.toStudent(multipleConfig(), evaluation("symmetric", { scored: false }));
    expect(poll.wrongTickCosts).toBeUndefined();
    const none = mcqServer.toStudent(multipleConfig(), { seed: 7, itemId: "i", shuffle: true });
    expect(none.wrongTickCosts).toBeUndefined();
  });

  /*
   * The flag must not depend on the key: hiding it when there is no
   * distractor (W = 0) would tell the student that every choice is right.
   * Two questions of the same resolved policy and different keys — two keys
   * of four, three, and all four — serialize the same flag.
   */
  it("serializes the same flag whatever the key", () => {
    const texts = ["`int a[] = {1,2,3};`", "`int a[3] = {};`", "`int a[] ;`", "`int a[-1];`"];
    const keyed = (correct: boolean[]) =>
      multipleConfig({ choices: texts.map((text, index) => ({ text, correct: correct[index]! })) });
    const flags = [
      [true, true, false, false],
      [true, true, true, false],
      [true, true, true, true],
    ].map((key) => {
      const student = mcqServer.toStudent(keyed(key), evaluation("symmetric"));
      expect(leaksOf(student)).toEqual([]);
      return JSON.stringify({ wrongTickCosts: student.wrongTickCosts, keys: Object.keys(student).sort() });
    });
    expect(new Set(flags).size).toBe(1);
    expect(flags[0]).toContain('"wrongTickCosts":true');
  });
});

/*
 * ADR-097: the student exchanges positions, the server stores canonical
 * indices, ascending and unique. The round trip over every view is the
 * registry's contract test.
 */
describe("the answer in view coordinates", () => {
  const multiple = McqConfigSchema.parse({
    ...SECRET_CONFIG,
    choices: ["a", "b", "c", "d", "e"].map((text, index) => ({ text, correct: index % 2 === 0 })),
    mode: "multiple",
  });

  it.each(VIEWS)("decodes the position the student ticked to the choice shown there (seed $seed)", (view) => {
    const student = mcqServer.toStudent(multiple, view);
    for (const [position, choice] of student.choices.entries()) {
      const stored = mcqServer.fromStudentAnswer!(multiple, view, { selected: [position] });
      expect(multiple.choices[stored!.selected[0]!]!.text).toBe(choice.text);
    }
  });

  it("refuses a position the view does not have, never drops it", () => {
    const view = { seed: 7, itemId: "i", shuffle: true };
    expect(mcqServer.fromStudentAnswer!(multiple, view, { selected: [5] })).toBeNull();
    expect(mcqServer.fromStudentAnswer!(multiple, view, { selected: [0, 9] })).toBeNull();
  });

  it("names the key in the same coordinates as the choices", () => {
    for (const view of VIEWS) {
      const student = mcqServer.toStudent(multiple, view);
      const { correct } = mcqServer.toSolution(multiple, view);
      const keyTexts = multiple.choices.filter((choice) => choice.correct).map((choice) => choice.text);
      expect(correct.map((position) => student.choices[position]!.text).sort()).toEqual(keyTexts.sort());
    }
  });
});
