import { z } from "zod";
import { type FigureImage, type TokenScope } from "@quiz/contracts";

/** A refusal of the route a tool forwarded to, with its status and body. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`HTTP ${status}: ${JSON.stringify(body)}`);
  }
}

/**
 * A tool's answer that carries images beside its JSON (ADR-156 §4): MCP
 * image contents after the text, which stays the primary channel.
 */
export class WithImages {
  constructor(
    readonly value: unknown,
    readonly images: readonly FigureImage[],
  ) {}
}

/** A refusal the tool itself decided, before calling anything. */
export class ToolRefusal extends Error {
  constructor(
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export interface Api {
  get(path: string, query?: Record<string, string | number | undefined>): Promise<any>;
  post(path: string, body?: unknown): Promise<any>;
  put(path: string, body: unknown): Promise<any>;
  patch(path: string, body: unknown): Promise<any>;
  /** Reaches only the closed list of `DELETABLE_PATHS` (`service.ts`); any other path is refused unsent. */
  delete(path: string): Promise<any>;
  /** POSTs an SVG as the one file of a `multipart/form-data` request, as the web app's image upload does (ADR-134). */
  upload(path: string, bytes: Buffer): Promise<any>;
  /** The web app's URL of a screen, for the model to hand the teacher. */
  link(path: string): string;
  /** Whether Quiz's GitHub App is configured, so the project routes exist; absent: off. */
  github?: boolean;
  /** Whether surveys are on (`SURVEYS`), so their routes exist and their tools are listed; absent: off. */
  surveys?: boolean;
}

/**
 * A platform feature a tool needs: off, the tool is neither listed nor run
 * (`toolOffered`) — GitHub projects without Quiz's App, surveys without
 * `SURVEYS`, whose routes do not exist then.
 */
export type ToolFeature = "github" | "surveys";

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface Tool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: S;
  annotations: ToolAnnotations;
  /**
   * The scope it needs, when its `readOnlyHint` does not say it: a reading
   * tool that sends students' answers and words out needs `quiz` (ADR-139
   * §14, amending ADR-113 §4).
   */
  scope?: TokenScope;
  /** The feature whose routes it reaches, when one may be off: then it is not offered at all. */
  feature?: ToolFeature;
  run(api: Api, args: z.output<S>): Promise<unknown>;
}

/** Whether `api`'s platform offers `t`: its feature on, or none needed. */
export const toolOffered = (t: Tool, api: Pick<Api, ToolFeature>): boolean => t.feature === undefined || api[t.feature] === true;

/**
 * The token scope a tool needs (ADR-113 §4): its `readOnlyHint`, declared
 * server-side, read as `quiz:read`; any other tool needs `quiz` — and a
 * tool that names its scope needs that one (ADR-139 §14). What
 * `tools/list` filters on and `tools/call` refuses early; the guarantee is
 * the auth hook's, which refuses a `quiz:read` token's writes whatever the
 * tool, and the GET of a route that names `quiz` (`tokenScope`).
 */
export const toolScope = (t: Tool): TokenScope => t.scope ?? (t.annotations.readOnlyHint ? "quiz:read" : "quiz");

export const tool = <S extends z.ZodObject>(t: Tool<S>): Tool => t as unknown as Tool;

export const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
export const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export const Id = z.uuid();
