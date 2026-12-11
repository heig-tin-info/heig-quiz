import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, FlaskConical, Lock, Sparkles, UserRound } from "lucide-react";
import { useState } from "react";

import { CRITERION_RATIONALE_MAX, CriterionCiLog, type CriteriaTableRow, type CriterionGradeWrite, type CriterionReason, type ProjectStaffContestation } from "@quiz/contracts";
import { formatPoints } from "@quiz/domain";

import { api } from "../../api";
import { ContestationMark } from "../../grading/Contestation";
import { useHold } from "../../build";
import { useT, type Dict } from "../../i18n";
import { projectCiLogKey } from "../../queryKeys";
import { Badge, Button, cx, PointsInput, pointsBounds, pointsSuffix, QueryError, Skeleton, T, TableHead, Textarea, Tip, type Column } from "../../ui";
import { RationaleFold, RationaleText } from "./RationaleFold";

type Source = NonNullable<CriteriaTableRow["source"]>;

const SOURCE_ICON = { auto: FlaskConical, llm: Sparkles, manual: UserRound } as const;
const SOURCE_KEY: Record<Source, keyof Dict> = {
  auto: "project.grading.source.auto",
  llm: "project.grading.source.llm",
  manual: "project.grading.source.manual",
};
const SOURCE_HELP: Record<Source, keyof Dict> = {
  auto: "project.grading.source.help.auto",
  llm: "project.grading.source.help.llm",
  manual: "project.grading.source.help.manual",
};
/** Why a criterion's row is a 0-point proposal, or an analysis failed, as the staff read it. */
export const REASON_KEY: Record<CriterionReason, keyof Dict> = {
  no_commit: "project.grading.reason.no_commit",
  archive_too_large: "project.grading.reason.archive_too_large",
  repo_missing: "project.grading.reason.repo_missing",
  github_unavailable: "project.grading.reason.github_unavailable",
  runner_unavailable: "project.grading.reason.runner_unavailable",
  refused: "project.grading.reason.refused",
  timed_out: "project.grading.reason.timed_out",
  ci_tampered: "project.grading.reason.ci_tampered",
  no_result: "project.grading.reason.no_result",
  ci_unavailable: "project.grading.reason.ci_unavailable",
  llm_budget: "project.grading.reason.llm_budget",
  llm_not_configured: "project.grading.reason.llm_not_configured",
  grader_error: "project.grading.reason.grader_error",
};

/** What a teacher writes for one criterion: its points, and a rationale when they edit it. */
export type GradeWrite = (criterionId: string, body: CriterionGradeWrite) => void;

/**
 * One repository's criteria (ADR-106 §8), four columns: the criterion (its
 * description, its id, its section, a bonus or a penalty, the rationale
 * folded under it), the points — one pill, the points awarded over the
 * maximum (`PointsInput`, F-PROJ-25 as amended), bounded to the criterion's
 * range and written when the teacher leaves it —, the source as an icon
 * (CI, AI, teacher) and the state, with the reason of a failed or missing
 * pass. A rationale is plain text: rendered
 * as a text node, never as markup (N-SEC-14). Under a 28 rem container the
 * rows turn into cards (`T.stack`): the criterion and its input on the
 * first line, the rest under them. A contested criterion (ADR-139 §13)
 * carries the contestation's mark after its id; the record and the answer
 * are under the table.
 */
export function CriteriaTable({
  rows,
  label,
  writable,
  onGrade,
  repoPath,
  contestations = [],
}: {
  rows: CriteriaTableRow[];
  label: string;
  /** Frozen for good: the points can be written (the server refuses them before). */
  writable: boolean;
  onGrade: GradeWrite;
  /** The repository's API path (`/app/api/projects/:id/repos/:rid`): where a criterion's CI log is read. */
  repoPath: string;
  /** The repository's contestations, marked on their criteria. */
  contestations?: readonly ProjectStaffContestation[];
}) {
  const t = useT();
  const columns: Column<string>[] = [
    { key: "criterion", label: t("project.grading.col.criterion"), stack: "main" },
    { key: "points", label: t("project.grading.col.points"), right: true, className: "@md:w-px whitespace-nowrap", stack: "end" },
    { key: "source", label: t("project.grading.col.source"), className: "@md:w-px whitespace-nowrap", stack: "sub" },
    { key: "state", label: t("project.grading.col.state"), className: "@md:w-px whitespace-nowrap", stack: "sub" },
  ];
  return (
    <div className={`${T.container} overflow-x-auto`}>
      <table role="table" className={cx(T.table, T.stack.table)} aria-label={label}>
        <TableHead columns={columns} />
        <tbody role="rowgroup">
          {rows.map((row) => (
            <CriterionRow
              key={row.criterionId}
              row={row}
              writable={writable}
              onGrade={onGrade}
              repoPath={repoPath}
              contestation={contestations.find((c) => c.criterionId === row.criterionId) ?? null}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CriterionRow({
  row,
  writable,
  onGrade,
  repoPath,
  contestation,
}: {
  row: CriteriaTableRow;
  writable: boolean;
  onGrade: GradeWrite;
  repoPath: string;
  contestation: ProjectStaffContestation | null;
}) {
  const t = useT();
  return (
    <tr role="row" className={cx(T.row, T.stack.row, "align-top")}>
      <td role="cell" className={cx(T.td, T.stack.main, "@max-md:whitespace-normal")}>
        <span className="flex flex-col gap-0.5">
          <span className="font-semibold text-fg">{row.description}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-faint">
            <span className="font-mono">{row.criterionId}</span>
            {row.bonus !== undefined ? <Badge tone="green">{t("project.grading.bonus", { n: row.bonus })}</Badge> : null}
            {row.max < 0 ? <Badge tone="amber">{t("project.grading.penalty")}</Badge> : null}
            <ContestationMark contestation={contestation} />
          </span>
          {row.rationale !== undefined || (writable && row.points !== null) ? (
            <RationaleFold>
              <Rationale row={row} writable={writable && row.points !== null} onGrade={onGrade} />
            </RationaleFold>
          ) : null}
          {row.ciLog ? (
            <RationaleFold label={t("project.grading.ciLog")}>
              <CiLog path={`${repoPath}/criteria/${encodeURIComponent(row.criterionId)}/ci-log`} />
            </RationaleFold>
          ) : null}
        </span>
      </td>
      <td role="cell" className={cx(T.td, T.stack.end, "text-right")}>
        <AwardedPoints key={`${row.criterionId}:${row.points}`} row={row} writable={writable} onGrade={onGrade} />
      </td>
      <td role="cell" className={cx(T.td, T.stack.sub)}>
        <SourceTag source={row.source} />
      </td>
      <td role="cell" className={cx(T.td, T.stack.sub)}>
        <span className="flex flex-wrap items-center gap-1">
          <StateBadge row={row} />
          {row.reason !== undefined ? (
            <Badge tone="zinc" icon={AlertTriangle}>
              {t(REASON_KEY[row.reason])}
            </Badge>
          ) : null}
        </span>
      </td>
    </tr>
  );
}

/**
 * The points awarded over the maximum: the pill, written when the teacher
 * leaves it, or the same figures as text before the row can be written.
 */
function AwardedPoints({ row, writable, onGrade }: { row: CriteriaTableRow; writable: boolean; onGrade: GradeWrite }) {
  const bounds = pointsBounds(row);
  if (!writable) {
    return (
      <span className="whitespace-nowrap tabular-nums">
        {row.points === null ? "—" : formatPoints(row.points)} <span className="text-fg-muted">{pointsSuffix(bounds)}</span>
      </span>
    );
  }
  return <PointsInput bounds={bounds} value={row.points} label={row.description} onCommit={(points) => onGrade(row.criterionId, { points })} />;
}

function SourceTag({ source }: { source: CriteriaTableRow["source"] }) {
  const t = useT();
  if (!source) return <span className="text-fg-faint">—</span>;
  const Icon = SOURCE_ICON[source];
  return (
    <Tip label={t(SOURCE_HELP[source])}>
      <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
        <Icon aria-hidden className="size-3.5" />
        {t(SOURCE_KEY[source])}
      </span>
    </Tip>
  );
}

/** The row's state, a milestone's lock (ADR-106 §5) inside the badge, after its word. */
function StateBadge({ row }: { row: CriteriaTableRow }) {
  const t = useT();
  const lock = row.locked ? (
    <Tip label={t("project.grading.locked")}>
      <Lock aria-label={t("project.grading.locked")} role="img" className="size-3" />
    </Tip>
  ) : null;
  if (row.state === "validated") {
    return (
      <Badge tone="green" icon={Check}>
        {t("project.grading.state.validated")}
        {lock}
      </Badge>
    );
  }
  if (row.state === "proposed") {
    return (
      <Badge tone="amber">
        {t("project.grading.state.proposed")}
        {lock}
      </Badge>
    );
  }
  return <Badge tone="zinc">{t("project.grading.state.empty")}</Badge>;
}

/**
 * An automatic criterion's CI log (ADR-119 §8), read when its fold opens:
 * its tail as the run wrote it, plain text (a text node, never markup),
 * monospace, scrolled within its box. Staff only: the student's row has
 * no log.
 */
function CiLog({ path }: { path: string }) {
  const t = useT();
  const log = useQuery({ queryKey: projectCiLogKey(path), queryFn: async () => CriterionCiLog.parse(await api(path)) });
  if (log.isLoading) return <Skeleton className="h-16 w-full" />;
  if (log.isError) return <QueryError title={t("project.grading.ciLog.failed")} query={log} />;
  const text = log.data!.log;
  if (text === null) return <RationaleText>{t("project.grading.ciLog.none")}</RationaleText>;
  return (
    <pre className="max-h-72 w-full overflow-auto whitespace-pre-wrap wrap-break-word rounded-md border border-line bg-surface-2 p-2.5 font-mono text-[12px] leading-relaxed text-fg-muted">
      {text}
    </pre>
  );
}

/**
 * The rationale, folded under its criterion: the text as it is (a text
 * node, line breaks kept), and, for a criterion with points, an edit that
 * writes it with the same points (a teacher's row).
 */
function Rationale({ row, writable, onGrade }: { row: CriteriaTableRow; writable: boolean; onGrade: GradeWrite }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.rationale ?? "");
  useHold(editing && text !== (row.rationale ?? ""));
  if (editing) {
    return (
      <>
        <Textarea
          aria-label={t("project.grading.rationale")}
          value={text}
          maxLength={CRITERION_RATIONALE_MAX}
          onChange={(e) => setText(e.target.value)}
          className="min-h-20 text-[13px]"
        />
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            onGrade(row.criterionId, { points: row.points!, rationale: text });
            setEditing(false);
          }}
        >
          {t("project.grading.rationale.save")}
        </Button>
      </>
    );
  }
  return (
    <>
      <RationaleText>{row.rationale ?? t("project.grading.rationale.none")}</RationaleText>
      {writable ? (
        <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
          {t("project.grading.rationale.edit")}
        </Button>
      ) : null}
    </>
  );
}
