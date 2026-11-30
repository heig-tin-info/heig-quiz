import { describe, expect, it } from "vitest";

import {
  audienceAllowedFor,
  audienceEditing,
  audienceRefusal,
  admits,
  makeupCandidate,
  makeupPreselected,
  makeupStateWarns,
  requestedAudience,
  sameAudience,
} from "./audience.js";

const exam = (state: Parameters<typeof audienceRefusal>[0]["state"], before: readonly string[] | null, after: readonly string[] | null) =>
  audienceRefusal({ mode: "exam", state, before, after });

describe("a requested audience", () => {
  it("is the whole classroom when empty, and each line once", () => {
    expect(requestedAudience([])).toBeNull();
    expect(requestedAudience(["a", "b", "a"])).toEqual(["a", "b"]);
  });
});

describe("who takes a partial audience (ADR-152 §1)", () => {
  it("is an exam only", () => {
    expect(audienceAllowedFor("exam")).toBe(true);
    expect(audienceAllowedFor("exercise")).toBe(false);
    expect(audienceAllowedFor("poll")).toBe(false);
    expect(audienceRefusal({ mode: "exercise", state: "draft", before: null, after: ["a"] })).toBe("audience_exam_only");
    expect(audienceRefusal({ mode: "poll", state: "running", before: null, after: null })).toBeNull();
  });

  it("keeps a partial evaluation an exam across a change of mode, even unchanged", () => {
    expect(audienceRefusal({ mode: "exercise", state: "draft", before: ["a"], after: ["a"] })).toBe("audience_exam_only");
  });
});

describe("an audience change by state (ADR-152 §6)", () => {
  it("is one rule by state: free, growing only, frozen", () => {
    expect(audienceEditing("draft")).toBe("free");
    expect(audienceEditing("scheduled")).toBe("free");
    for (const state of ["lobby", "running", "paused"] as const) expect(audienceEditing(state)).toBe("grow");
    for (const state of ["closed", "grading", "released"] as const) expect(audienceEditing(state)).toBe("frozen");
  });

  it("is free in draft and scheduled", () => {
    expect(exam("draft", ["a", "b"], ["c"])).toBeNull();
    expect(exam("scheduled", null, ["c"])).toBeNull();
    expect(exam("scheduled", ["c"], null)).toBeNull();
  });

  it("only widens while students may be in the room", () => {
    for (const state of ["lobby", "running", "paused"] as const) {
      expect(exam(state, ["a"], ["a", "b"])).toBeNull();
      expect(exam(state, ["a"], null)).toBeNull();
      expect(exam(state, ["a", "b"], ["b"])).toBe("audience_narrowed");
      expect(exam(state, null, ["a"])).toBe("audience_narrowed");
    }
  });

  it("is frozen from the close on", () => {
    for (const state of ["closed", "grading", "released"] as const) {
      expect(exam(state, ["a"], ["a", "b"])).toBe("audience_frozen");
    }
  });

  it("compares audiences whatever the order of their lines", () => {
    expect(sameAudience(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameAudience(["a"], ["a", "b"])).toBe(false);
    expect(sameAudience(null, null)).toBe(true);
    expect(sameAudience(null, [])).toBe(false);
  });

  it("never refuses the audience it already has", () => {
    expect(exam("released", ["a", "b"], ["b", "a"])).toBeNull();
    expect(exam("closed", null, null)).toBeNull();
    expect(exam("closed", ["a"], null)).toBe("audience_frozen");
  });
});

describe("make-up candidates (ADR-152 §3)", () => {
  it("are the excused, ticked, and those who did not hand in", () => {
    expect(makeupCandidate({ handedIn: true, mark: "excused" })).toBe("excused");
    expect(makeupCandidate({ handedIn: false, mark: "excused" })).toBe("excused");
    expect(makeupCandidate({ handedIn: false, mark: null })).toBe("not_taken");
    expect(makeupCandidate({ handedIn: false, mark: "absent" })).toBe("absent");
    expect(makeupCandidate({ handedIn: false, mark: "score" })).toBe("score");
    expect(makeupPreselected("excused")).toBe(true);
    expect(makeupPreselected("not_taken")).toBe(false);
  });

  it("leave out whoever handed it in, unless excused", () => {
    expect(makeupCandidate({ handedIn: true, mark: null })).toBeNull();
    expect(makeupCandidate({ handedIn: true, mark: "score" })).toBeNull();
    expect(makeupCandidate({ handedIn: true, mark: "absent" })).toBeNull();
  });

  it("warn when a mark already stands in the source cell", () => {
    expect(makeupStateWarns("absent")).toBe(true);
    expect(makeupStateWarns("score")).toBe(true);
    expect(makeupStateWarns("excused")).toBe(false);
    expect(makeupStateWarns("not_taken")).toBe(false);
  });
});

describe("the seat rule (ADR-152, invariant 6)", () => {
  it("admits a staff seat always, a student in the audience or of a whole classroom", () => {
    const audience = new Set(["a"]);
    expect(admits(audience, { enrollmentId: "a", staff: false })).toBe(true);
    expect(admits(audience, { enrollmentId: "b", staff: false })).toBe(false);
    expect(admits(audience, { enrollmentId: "b", staff: true })).toBe(true);
    expect(admits(null, { enrollmentId: "b", staff: false })).toBe(true);
    expect(admits(new Set(), { enrollmentId: "b", staff: false })).toBe(false);
  });
});
