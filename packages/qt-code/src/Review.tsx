/**
 * The feedback view of a `code` answer.
 *
 * Hidden cases are the whole point of this component. Every case is a row,
 * for a student as for a teacher: a student reads each hidden case's name as
 * the server sent it (`#n` unless the feedback policy opens the names), its
 * verdict, its coarse failure category and its points — never its inputs nor
 * its outputs, which stay closed (decision D15, ADR-096 §5). The filtering
 * itself happened server-side in `studentDetails`; this component renders
 * what it was given and never reconstructs a key.
 */
import { useId, useState } from "react";

import { fmt, resolveStrings } from "@quiz/core/client";
import type { ReviewProps } from "@quiz/core/client";

import type {
  CodeAnswer,
  CodeCaseDetail,
  CodeReviewDetails,
  CodeSolution,
  CodeStudent,
  HiddenCaseVerdict,
  ReviewCaseDetail,
} from "./schema.js";
import { CompileFailure, NoBreakdown, ProgramCards, ScoreLine } from "./ProgramReview.js";
import { REVIEW_STRINGS, type CodeReviewStrings } from "./strings.js";
import {
  badge,
  breakdownOf,
  cx,
  HeadRow,
  OutputCells,
  OutputControls,
  OutputHeads,
  ReviewPrompt,
  table,
  Th,
  useOutputMode,
  Verdict,
  verdictTone,
} from "@quiz/ui";
import { caseVerdict, NO_CHECK, runOf } from "./verdict.js";

interface CodeReviewProps
  extends ReviewProps<CodeStudent, CodeAnswer, CodeSolution, CodeReviewDetails> {
  strings?: Partial<CodeReviewStrings> | undefined;
}

/** The case as the teacher wrote it, when the feedback policy sends the key. */
type CaseSpec = NonNullable<CodeSolution["cases"]>[number];

/** The stored case, with its run; `undefined` for a hidden case's verdict alone (ADR-096). */
const ran = (detail: ReviewCaseDetail): CodeCaseDetail | undefined =>
  "exitCode" in detail ? detail : undefined;

/**
 * Which check failed, not merely that one did.
 *
 * `gradings.details` stores the outcome, not the rule that judged it, so the
 * precise sentence is only available when the key travelled with it — the
 * teacher always, a student when the policy opens the solution. Without it the
 * verdict stays the honest, blunt "Failed".
 */
function verdictOf(
  detail: ReviewCaseDetail,
  spec: CaseSpec | undefined,
  compare: CodeSolution["compare"] | undefined,
  s: CodeReviewStrings,
): string {
  // The STORED verdict is the grade's; it is never re-decided here.
  if (detail.ok) return s.passed;
  // A hidden case on a student's path carries its coarse category (ADR-096).
  // A stored case is read by the one rule (audit R-06): an accident first,
  // then, with the key, the check that failed; without it, a spec that
  // checks nothing names only the accidents.
  const stored = ran(detail);
  const failure =
    stored === undefined
      ? (detail as HiddenCaseVerdict).failure
      : caseVerdict(spec ?? NO_CHECK, runOf(stored), compare).failure;
  switch (failure) {
    case "timed_out":
      return s.timedOut;
    case "oom":
      return s.outOfMemory;
    case "crashed":
      return s.crashed;
    case "exit":
      return fmt(s.exitMismatch, { got: String(stored?.exitCode), want: spec!.expectedExitCode! });
    case "output":
      return s.outputMismatch;
    case "not_run":
    case "failed":
      return s.failed;
    default:
      // The grade failed a case whose every other check held, so it is the
      // output that differed — the stored text may be truncated and cannot
      // say so itself. With no output compared (or no key), stay blunt.
      return spec !== undefined && spec.compareStdout ? s.outputMismatch : s.failed;
  }
}

export function CodeReview({
  student,
  answer,
  solution,
  details,
  points,
  maxPoints,
  sections,
  strings,
  renderMarkdown,
}: CodeReviewProps) {
  const s = resolveStrings(REVIEW_STRINGS, strings);
  /** How the cases' outputs are read: side by side or as a diff (#553). */
  const [outputMode, setOutputMode] = useOutputMode();
  const [showWhitespace, setShowWhitespace] = useState(false);
  const controlsName = useId();
  // The grade's comparison options: the key's when it travelled, the student view's otherwise.
  const compare = solution?.compare ?? student.compare;

  /* The statement, so a verdict is never read without the question it judges —
     unless the reader chose to hide it (#109). The cases table stays either
     way: its expected column is what the run was judged against, the
     verdict itself, not the solution. */
  const statement = (
    <ReviewPrompt preWrap prompt={student.prompt} sections={sections} renderMarkdown={renderMarkdown} />
  );

  const breakdown = breakdownOf(details, "cases");
  if (breakdown === null) {
    return (
      <NoBreakdown
        statement={statement}
        student={student}
        answer={answer}
        solution={solution}
        sections={sections}
        graded={points !== null}
        s={s}
      />
    );
  }

  // The key, when it travelled: it is what turns "Failed" into "exit 1 ≠ 0".
  const specs = new Map<string, CaseSpec>((solution?.cases ?? []).map((c) => [c.name, c]));
  // Every case is a row: a student's details are already filtered (ADR-096).
  const { cases } = breakdown;

  return (
    <div className="flex flex-col gap-4">
      {statement}

      <ScoreLine points={points} maxPoints={maxPoints} runner={breakdown.runner} s={s} />

      <CompileFailure compile={breakdown.compile} s={s} />

      {cases.some((c) => ran(c)?.expected !== undefined && ran(c)?.actual !== undefined) ? (
        <div className="flex justify-end">
          <OutputControls
            name={controlsName}
            mode={outputMode}
            onMode={setOutputMode}
            showWhitespace={showWhitespace}
            onShowWhitespace={setShowWhitespace}
            strings={s}
          />
        </div>
      ) : null}

      {cases.length === 0 ? null : (
        <div className="relative overflow-x-auto">
          <table className={table.table}>
            <caption className="sr-only">{s.cases}</caption>
            <HeadRow>
              <Th>{s.caseName}</Th>
              <Th>{s.args}</Th>
              <OutputHeads mode={outputMode} strings={s} />
              <Th>{s.verdict}</Th>
              <Th right>{s.points}</Th>
            </HeadRow>
            <tbody>
              {cases.map((detail, i) => {
                // A hidden case on a student's path is a verdict alone: no
                // run, so no spec to read, no args, no output (ADR-096).
                const run = ran(detail);
                const spec = run === undefined ? undefined : specs.get(detail.name);
                return (
                <tr key={i} className={table.row}>
                  <td className={cx(table.td, "font-medium")}>
                    {detail.name}
                    {detail.visible ? null : (
                      <span className={badge("neutral", "ml-2")}>{s.hiddenCase}</span>
                    )}
                  </td>
                  <td className={cx(table.td, "whitespace-pre-wrap font-mono")}>
                    {spec === undefined || (spec.args ?? []).length === 0
                      ? s.noArgs
                      : spec.args.join(" ")}
                  </td>
                  <OutputCells
                    mode={outputMode}
                    expected={run?.expected ?? null}
                    expectedFallback="—"
                    actual={run?.actual ?? null}
                    ok={detail.ok}
                    compare={compare}
                    showWhitespace={showWhitespace}
                    strings={s}
                    className={cx(table.td, "whitespace-pre-wrap font-mono")}
                  />
                  <td className={table.td}>
                    <Verdict tone={verdictTone(detail.ok)}>
                      {verdictOf(detail, spec, solution?.compare, s)}
                    </Verdict>
                  </td>
                  <td className={cx(table.td, "text-right tabular-nums")}>
                    {detail.ok ? detail.points : 0} / {detail.points}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ProgramCards student={student} answer={answer} solution={solution} sections={sections} s={s} />
    </div>
  );
}

export default CodeReview;
