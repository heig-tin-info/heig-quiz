/**
 * The Drizzle schema, split by module and re-exported here (CLAUDE.md,
 * Conventions): `db/<module>.ts` owns its tables, `db/schema.ts` is the one
 * import every query and `drizzle-kit generate` read.
 *
 * See docs/spec/05-architecture.md §5.3 and PLAN-MVP §3. UTC everywhere
 * (timestamptz), uuid primary keys generated application-side, UNIQUE
 * constraints as the idempotency mechanism.
 */
export * from "./auth.js";
export * from "./org.js";
export * from "./pool.js";
export * from "./evaluation.js";
export * from "./live.js";
export * from "./paper.js";
export * from "./library.js";
export * from "./poll.js";
export * from "./grading.js";
export * from "./notifications.js";
export * from "./drill.js";
export * from "./journal.js";
export * from "./github.js";
export * from "./group.js";
export * from "./gradebook.js";
export * from "./project.js";
export * from "./codespace.js";
export * from "./system.js";
export * from "./kiosk.js";
export * from "./llm.js";
export * from "./assist.js";
export * from "./review.js";
export * from "./concept.js";
export * from "./changelog.js";
export * from "./presence.js";
export * from "./insights.js";
export * from "./survey.js";
