import type { TryResult } from "@quiz/contracts";
import type { RunnerOutcome } from "@quiz/core/server";
import type { CircuitConfig, CircuitDetails, CircuitEditorProps } from "@quiz/qt-circuit/client";
import {
  referenceRegions,
  type CodeConfig,
  type CodeDetails,
  type CodeEditorProps,
  type CodeImageConfig,
  type CodeImageDetails,
  type CodeImageEditorProps,
} from "@quiz/qt-code/client";

import { api, refusedWith } from "../api";
import { BrowserRunnerUnavailable, runnerFor } from "../runner";
import { imageReferenceRunRequest, referenceRunRequest } from "../runner/codeRun";

/**
 * What the host may answer a type's "try it yourself" button with.
 *
 * Read off each editor's own prop rather than restated here: the browser
 * runner returns a raw `RunnerOutcome`, `POST /questions/:id/try` returns a
 * grading, the `circuit` editor wants that grading's own breakdown — and
 * which shapes exist is the question type's business, never the host's. The
 * union widens by one member per type that gains a try button.
 */
export type TryOutcome =
  | Awaited<ReturnType<NonNullable<CodeEditorProps["onTry"]>>>
  | Awaited<ReturnType<NonNullable<CircuitEditorProps["onTry"]>>>
  | Awaited<ReturnType<NonNullable<CodeImageEditorProps["onTry"]>>>;

/** What a "try" adapter needs from the editor screen that mounts it. */
export interface TryContext {
  /** The question whose DRAFT `POST /questions/:id/try` grades. */
  id: string;
  /**
   * Saves the local draft now: the try route grades what the server HOLDS.
   * `false` when the save failed, and then the server holds an older draft.
   */
  flush: () => Promise<boolean>;
}

/**
 * The draft goes first, and the request waits for it: a `POST /try` that
 * overtakes its `PUT /draft` grades the draft of a moment ago — the one
 * without the component just drawn, or without the reference at all.
 */
async function saved(flush: TryContext["flush"]): Promise<void> {
  if (!(await flush())) throw new Error("the draft could not be saved");
}

/**
 * The stored draft, graded with `answer` by `POST /questions/:id/try` once
 * the local one is saved. `"invalid"` when the stored draft does not
 * validate (an empty statement, an unnamed case): nothing ran, the issues
 * are already on the page, and the teacher must read this as their draft —
 * never as the compiler's or the simulator's verdict.
 */
async function tryStoredDraft(
  { id, flush }: TryContext,
  answer: unknown,
): Promise<TryResult | "invalid"> {
  await saved(flush);
  try {
    return await api<TryResult>(`/app/api/questions/${id}/try`, {
      method: "POST",
      body: JSON.stringify({ source: "draft", answer }),
    });
  } catch (error) {
    if (refusedWith(error, "config_invalid")) return "invalid";
    throw error;
  }
}

type TryAdapter = (config: unknown) => Promise<TryOutcome>;

/**
 * "Try the reference solution" (`CodeEditor`): the SERVER first, because it
 * is the grader and the reference is checked against the grade.
 *
 * The reference solution is read as one piece per editable region
 * (`referenceRegions`, `@@next` between them). The editor refuses a
 * mismatch before it ever calls this, which is why `null` below is a bug
 * and not a state: it throws rather than inventing a verdict.
 *
 *  - `POST /questions/:id/try` grades the reference solution as an ANSWER.
 *    It returns a grading, not a run (`TryResult` carries no per-case
 *    runner outcome), so what comes back is the server's own verdict —
 *    `{ graded }`, with each case's pass/fail — and the editor shows it
 *    instead of re-deciding it. On a `runno` question the editor then runs
 *    the same program in the browser (`tryReferenceInBrowser`) and warns
 *    when the two disagree.
 *  - the server has no runner (`RUNNER_MODE=stub`, decision D14) and the
 *    question runs in the browser: the browser answers alone, a raw
 *    `RunnerOutcome` the editor judges itself — the engine the students'
 *    trials will meet, which is better than nothing.
 */
function tryReference(context: TryContext): TryAdapter {
  return async (raw) => {
    const config = raw as CodeConfig;
    const regions = referenceRegions(config);
    if (regions === null) throw new Error("reference solution does not fit the template");

    const result = await tryStoredDraft(context, { regions });
    if (result === "invalid") return "invalid";
    const details = result.status === "graded" ? (result.details as CodeDetails) : null;
    if (details === null || details.runner !== "ok") {
      if (config.runtime !== "runno") return "unavailable";
      return tryReferenceInBrowser(config);
    }
    return {
      graded: {
        // `null` is a language with no compile step, not a failure.
        compileOk: details.compile?.ok ?? true,
        passed: details.cases.filter((c) => c.ok).length,
        total: details.cases.length,
        cases: details.cases.map((c) => c.ok),
      },
    };
  };
}

/**
 * The reference, run by the BROWSER runner (`CodeEditor.onTryInBrowser`):
 * the program assembled here from the draft's template and the reference's
 * regions, with the teacher's compiler flags and the real content of the
 * extra files — the editor holds the whole config, so nothing has to be
 * withheld the way `toStudent` withholds it from a student. `"unavailable"`
 * when this browser cannot run the language or its runtime will not load.
 */
export async function tryReferenceInBrowser(
  config: CodeConfig,
): Promise<RunnerOutcome | "unavailable"> {
  const regions = referenceRegions(config);
  if (regions === null) return "unavailable";
  const browser = await runnerFor("runno", config.language);
  if (browser === null) return "unavailable";
  try {
    return await browser.run(referenceRunRequest(config, regions));
  } catch (error) {
    if (!(error instanceof BrowserRunnerUnavailable)) throw error;
    return "unavailable";
  }
}

/**
 * "Simulate the reference" (`CircuitEditor`).
 *
 * There is no browser half and there never will be: a SPICE netlist is
 * assembled SERVER-SIDE from the stored schematic and the stimulus
 * (invariant 14), so the teacher's own circuit is posted as an ANSWER to
 * `POST /questions/:id/try` and what comes back is this type's own
 * breakdown — the waveforms already decimated and already paired with the
 * stimulus that produced them.
 *
 * `runner_unavailable` is the default deployment (decision D14), not a
 * failure: the editor says so in one line and publication is unaffected.
 */
function trySimulateReference(context: TryContext): TryAdapter {
  return async (raw) => {
    const config = raw as CircuitConfig;
    const result = await tryStoredDraft(context, { schematic: config.reference });
    if (result === "invalid") return "invalid";
    if (result.status !== "graded") return "unavailable";
    return { details: result.details as CircuitDetails };
  };
}

/**
 * "Try the reference solution" (`CodeImageEditor`): the same two runners as
 * `code`'s, and the answer is the PICTURE the reference draws, which the
 * editor offers to "Use as target".
 *
 *  - `runtime: "runno"`: the browser runs the program assembled from the
 *    draft's template and the reference's regions, one run with an empty
 *    stdin, and the editor parses its stdout with the grader's own rule.
 *  - otherwise `POST /questions/:id/try` grades the reference as an answer:
 *    the grading's `details.image` IS the picture, already parsed on the
 *    server — the same field a student's review reads.
 */
function tryDrawReference(context: TryContext): TryAdapter {
  return async (raw) => {
    const config = raw as CodeImageConfig;
    const regions = referenceRegions(config);
    if (regions === null) throw new Error("reference solution does not fit the template");

    const browser = await runnerFor(config.runtime, config.language);
    if (browser !== null) {
      try {
        return await browser.run(imageReferenceRunRequest(config, regions));
      } catch (error) {
        if (!(error instanceof BrowserRunnerUnavailable)) throw error;
      }
    }

    const result = await tryStoredDraft(context, { regions });
    if (result === "invalid") return "invalid";
    if (result.status !== "graded") return "unavailable";
    return { details: result.details as CodeImageDetails };
  };
}

/**
 * The editor's "try it yourself" for a type, or `undefined` for a type that
 * has no such button. One adapter per type that gains one, keyed here so the
 * editor screen never branches on a type id.
 *
 * (The student player's `simulateCircuit` is not one of these: it posts to
 * `POST /attempts/:id/simulate`, answers an `InteractiveOutcome` and maps the
 * attempt's 429 budget — a different route with a different contract.)
 */
export function tryAdapterFor(type: string, context: TryContext): TryAdapter | undefined {
  if (type === "code") return tryReference(context);
  if (type === "circuit") return trySimulateReference(context);
  if (type === "codeimage") return tryDrawReference(context);
  return undefined;
}
