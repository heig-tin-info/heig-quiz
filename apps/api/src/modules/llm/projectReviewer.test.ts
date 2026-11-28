import { describe, expect, it } from "vitest";

import type { LlmGateway } from "./gateway.js";
import { reviewThroughGateway } from "./projectReviewer.js";

describe("reviewThroughGateway", () => {
  it("keeps a rationale the database can store: trimmed, a NUL as U+FFFD", async () => {
    const gateway = { complete: async () => ({ value: { "a.b": { points: 1, rationale: "  ok\u0000then  " } }, model: "m" }) } as unknown as LlmGateway;
    const outcome = await reviewThroughGateway(gateway, { context: null, material: "", criteria: [{ id: "a.b", description: "d", prompt: "p", low: 0, high: 1 }] }, null);
    expect(outcome).toEqual({ grades: { "a.b": { points: 1, rationale: "ok�then" } }, model: "m" });
  });
});
