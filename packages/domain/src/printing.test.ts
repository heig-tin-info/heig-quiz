import { describe, expect, it, vi } from "vitest";
import { paperEntryRefusal, printRefusalFor, supportsPrint } from "./printing.js";

describe("evaluation documents (ADR-125)", () => {
  it("distinguishes a statement, a blank handout and an answered copy", () => {
    const statement = { statementDoc: () => [] };
    expect(supportsPrint({}, "document")).toBe(false);
    expect(supportsPrint(statement, "document")).toBe(true);
    expect(supportsPrint(statement, "handout")).toBe(false);
    expect(supportsPrint({ ...statement, answerZone: () => [] }, "handout")).toBe(true);
    expect(supportsPrint({ ...statement, answerZone: () => [] }, "copy")).toBe(false);
    expect(supportsPrint({ ...statement, studentAnswerDoc: () => [] }, "copy")).toBe(true);
  });

  it("refuses polls before type lookup and lists missing types in first-use order", () => {
    const supports = vi.fn((type: string) => type === "logic");
    expect(printRefusalFor("poll", ["logic"], supports)).toEqual({ reason: "poll", types: [] });
    expect(supports).not.toHaveBeenCalled();
    expect(printRefusalFor("exercise", ["logic"], supports)).toBeNull();
    expect(printRefusalFor("exam", ["codeimage", "logic", "categorize", "codeimage"], supports))
      .toEqual({ reason: "type", types: ["codeimage", "categorize"] });
  });

  it("preserves paper-entry refusal priority and includes the handout refusal", () => {
    const handout = vi.fn(() => ({ reason: "type" as const, types: ["brainstorm"] }));
    const exam = { mode: "exam", state: "released", startedAt: null };
    expect(paperEntryRefusal({ ...exam, mode: "exercise" }, handout)?.code).toBe("paper_mode");
    expect(paperEntryRefusal(exam, handout)?.code).toBe("paper_released");
    expect(paperEntryRefusal({ ...exam, state: "draft" }, handout)?.code).toBe("paper_not_started");
    expect(handout).not.toHaveBeenCalled();
    const running = { ...exam, state: "running", startedAt: new Date(0) };
    expect(paperEntryRefusal(running, handout)).toEqual({ code: "not_printable", print: handout() });
    expect(paperEntryRefusal(running, () => null)).toBeNull();
  });
});
