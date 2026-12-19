import { Check, Hourglass, Users } from "lucide-react";
import type { ComponentProps } from "react";

import type { ProjectGradingRepo } from "@quiz/contracts";

import { StepBar } from "../../grading/StepBar";
import { openContestationsWords } from "../../contestation/ContestationLine";
import { useT, type TFunction } from "../../i18n";
import { Badge } from "../../ui";

/**
 * Where a repository stands, in words: its machine correction in progress
 * (#1145, first: a validated repository being regraded gets new rows),
 * validated, not frozen, criteria without points, or how many to validate.
 */
function standingWords(repo: ProjectGradingRepo, t: TFunction): string {
  const { validation } = repo;
  if (repo.inFlight !== null) return t("project.grading.inFlight");
  if (validation.validated) return t("project.grading.validated");
  if (!repo.frozen) return t("project.grading.notFrozen");
  if (validation.missing.length > 0) {
    return validation.missing.length === 1
      ? t("project.grading.withoutPoints.one")
      : t("project.grading.withoutPoints", { n: validation.missing.length });
  }
  return validation.proposed.length === 1
    ? t("project.grading.toValidate.one")
    : t("project.grading.toValidate", { n: validation.proposed.length });
}

/**
 * The standing's badge: the machine at work, coming back on its own (#1145),
 * in the scheduled state's blue (DESIGN.md, Badge); validated green; to
 * validate amber; not frozen zinc.
 */
function standingBadge(repo: ProjectGradingRepo): Pick<ComponentProps<typeof Badge>, "tone" | "icon"> {
  if (repo.inFlight !== null) return { tone: "blue", icon: Hourglass };
  if (repo.validation.validated) return { tone: "green", icon: Check };
  return { tone: repo.frozen ? "amber" : "zinc" };
}

/**
 * Which repository is being graded, and where every one stands (ADR-106
 * §8), on the evaluation grading screen's `StepBar`: a validated
 * repository is "done" unless its machine correction is in progress
 * (#1145); its name after the counter, the count validated and its
 * standing before the last chevron.
 */
export function RepoBar({
  repos,
  index,
  onJump,
  openByRepo = {},
}: {
  repos: ProjectGradingRepo[];
  index: number;
  onJump: (index: number) => void;
  /** ADR-139 §13: the open contestations per repository, flagged on the rail. */
  openByRepo?: Readonly<Record<string, number>>;
}) {
  const t = useT();
  const flagOf = (r: ProjectGradingRepo): string | undefined => {
    const open = openByRepo[r.id] ?? 0;
    const words = [
      // Its machine correction is in progress (#1145): Validate waits for it.
      r.inFlight !== null ? t("project.matrix.repo.inFlight") : null,
      // Its latest pass left earlier rows standing for lack of a result (ADR-132 §5).
      r.pass && r.pass.kept.length > 0 ? t("project.grading.pass.keptFlag") : null,
      open > 0 ? openContestationsWords(open, t) : null,
    ].filter((w) => w !== null);
    return words.length > 0 ? words.join(" · ") : undefined;
  };
  const repo = repos[index];
  if (!repo) return null;
  return (
    <StepBar
      label={t("project.grading.repos")}
      position={t("project.grading.position", { n: index + 1, total: repos.length })}
      prevLabel={t("project.grading.prevRepo")}
      nextLabel={t("project.grading.nextRepo")}
      index={index}
      onJump={onJump}
      steps={repos.map((r) => ({
        id: r.id,
        label: r.label,
        description: standingWords(r, t),
        done: r.validation.validated && r.inFlight === null,
        flag: flagOf(r),
      }))}
      lead={
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-semibold">{repo.label}</span>
          {repo.group ? (
            <Badge tone="zinc" icon={Users}>
              {t("project.grading.group")}
            </Badge>
          ) : null}
        </span>
      }
      status={
        <>
          <span className="text-[13px] text-fg-muted tabular-nums">
            {t("project.grading.progress", { n: repos.filter((r) => r.validation.validated).length, total: repos.length })}
          </span>
          <Badge {...standingBadge(repo)}>{standingWords(repo, t)}</Badge>
        </>
      }
    />
  );
}
