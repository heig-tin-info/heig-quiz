/**
 * The MCP tool catalogue (ADR-022, F-LLM-06).
 *
 * A tool never touches the database. It calls the SAME `/app/api` routes the
 * web app calls, through an in-process `Api` that carries the caller's bearer
 * token — so the access loaders of invariant 6, the contract validation of
 * invariant 7, the audit entries (as `api_key`) and the SSE refresh hints are
 * the routes' own, unchanged. "Everything the UI does, the API does"
 * (docs/08 §8.1): the MCP server is one more client of that surface, not a
 * second implementation of it.
 *
 * Statistics are read through the pool screen's own route: the threshold of
 * ADR-038 §4 is the route's, so a tool cannot see a smaller `n` than the
 * browser does.
 *
 * Deliberately absent: every deletion, and every transition of a live
 * evaluation (start, pause, close, grading, release). A project's criteria
 * may be proposed (`grade_criterion`), never validated nor released; a
 * contestation's answer may be proposed (ADR-139 §14), never applied: the
 * owner confirms it in the web app. A survey may be scheduled (ADR-153
 * §25, amended 2026-12-12), never published, closed nor deleted: its
 * opening an hour ahead at least, the teacher told, who can still change
 * it in the web app. A
 * model may prepare work; a teacher runs it. Removing an item from a quiz's list is an edit of
 * that list, not a deletion (ADR-022, amendment of 2026-10-29): the question
 * stays in its pool.
 */
import { z } from "zod";
import { OAUTH_SCOPE, type TokenScope } from "@quiz/contracts";
import { scopeCovers } from "@quiz/domain";
import { ApiError, ToolRefusal, type Api, type ToolFeature, type Tool, toolOffered, toolScope } from "./tool.js";

import { courseReads, classroomReads, courseWrites } from "./courseTools.js";
import { questionReads, questionWrites } from "./questionTools.js";
import { evaluationTools } from "./evaluationTools.js";
import { projectTools } from "./projectTools.js";
import { contestationTools } from "./contestationTools.js";
import { surveyTools } from "./surveyTools.js";

export { ApiError, WithImages, ToolRefusal, toolOffered, toolScope, type Api, type ToolFeature, type Tool } from "./tool.js";

export const TOOLS: Tool[] = [
  ...courseReads,
  ...questionReads,
  ...classroomReads,
  ...courseWrites,
  ...questionWrites,
  ...evaluationTools,
  ...projectTools,
  ...contestationTools,
  ...surveyTools,
];

export const toolByName = new Map(TOOLS.map((t) => [t.name, t]));

/** A tool's input as JSON Schema, `$schema` dropped: what a model is handed (`tools/list`, the help assistant). */
export function inputJsonSchema(input: z.ZodObject): Record<string, unknown> {
  const schema = z.toJSONSchema(input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

/** Why a tool call gave no result; each caller words it for its own reader. */
export type ToolFailure =
  | { kind: "invalid_arguments"; issues: { path: string; message: string }[] }
  | { kind: "refused"; status: number; body: unknown }
  | { kind: "tool_refusal"; message: string; details: unknown }
  | { kind: "internal"; cause: unknown };
export type ToolOutcome = { ok: true; value: unknown } | { ok: false; error: ToolFailure };

/**
 * One call of a tool: its arguments validated by its schema, then its
 * handler over `api`. A refusal of a route (`ApiError`), of the tool
 * (`ToolRefusal`) or an unexpected error comes back as a `ToolFailure`,
 * never thrown: the MCP server and the help assistant word it each their way.
 */
export async function runTool(api: Api, tool: Tool, raw: unknown): Promise<ToolOutcome> {
  const args = tool.input.safeParse(raw);
  if (!args.success) {
    const issues = args.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return { ok: false, error: { kind: "invalid_arguments", issues } };
  }
  try {
    return { ok: true, value: await tool.run(api, args.data) };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, error: { kind: "refused", status: error.status, body: error.body } };
    if (error instanceof ToolRefusal) {
      return { ok: false, error: { kind: "tool_refusal", message: error.message, details: error.details } };
    }
    return { ok: false, error: { kind: "internal", cause: error } };
  }
}

/**
 * `tools/list`: the catalogue with each input as JSON Schema. Every tool
 * declares the OAuth scheme it needs: ChatGPT reads `securitySchemes` per
 * tool to decide when to run its sign-in (ADR-023); other hosts ignore it.
 * It stays `quiz` whatever the tool's own scope: the consent grants nothing
 * else yet (ADR-113 §3). Only the tools the caller's token scope covers are
 * listed (§4), and those of a feature that is on (`toolOffered`).
 */
export function toolDescriptors(scope: TokenScope, api: Pick<Api, ToolFeature>) {
  return TOOLS.filter((t) => scopeCovers(scope, toolScope(t)) && toolOffered(t, api)).map((t) => {
    const inputSchema = inputJsonSchema(t.input);
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema,
      annotations: t.annotations,
      securitySchemes: [{ type: "oauth2", scopes: [OAUTH_SCOPE] }],
    };
  });
}
