/**
 * A grading service for the tests that touch one of its methods: every
 * method not given rejects with "not under test", `ready` answers true.
 */
import type { GradingLlm } from "../modules/llm/service.js";

const notUnderTest = () => Promise.reject(new Error("not under test"));

export function fakeLlm(overrides: Partial<GradingLlm> = {}): GradingLlm {
  return {
    ready: () => Promise.resolve(true),
    grade: notUnderTest,
    reviewProject: notUnderTest,
    analyseContestation: notUnderTest,
    analyseSurvey: notUnderTest,
    ...overrides,
  };
}
