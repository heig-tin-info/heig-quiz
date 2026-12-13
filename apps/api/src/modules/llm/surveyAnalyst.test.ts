import { describe, expect, it } from "vitest";

import { SurveyAnalysisReply, SurveyClassReply } from "./surveyAnalyst.js";

/** One theme whose paragraph is `paragraph`, under a plain heading. */
const reply = (paragraph: string, heading = "Le rythme") => ({ themes: [{ heading, paragraph }] });

describe("the class synthesis's reply (ADR-153 §22)", () => {
  it("refuses a theme that echoes a mask, whatever its case and spacing, in its heading or its paragraph", () => {
    for (const echoed of ["[student] trouve le rythme rapide.", "[Student] trouve le rythme rapide.", "Selon [ staff ], le rythme va.", "[STAFF]"]) {
      expect(SurveyClassReply.safeParse(reply(echoed)).success, echoed).toBe(false);
      expect(SurveyClassReply.safeParse(reply("Le rythme convient.", echoed)).success, echoed).toBe(false);
    }
  });

  it("keeps a reply that mentions nobody, and the staff's analysis keeps the masks", () => {
    expect(SurveyClassReply.safeParse(reply("Le rythme convient [à la plupart].")).success).toBe(true);
    expect(SurveyAnalysisReply.safeParse(reply("[student] trouve le rythme rapide.")).success).toBe(true);
  });
});
