/** A session's staging repository, seeded before launch and refreshed on opening or sync. */
import type { AssignmentRow, SessionRow } from "../db/schema.js";
import type { BootstrapCause } from "../web/i18n.js";
import {
  ForgeUnconfiguredError,
  GitError,
  credentialRefused,
  ensureStagingRepo,
  fetchProjectUpdate,
  redactSecrets,
  refreshStagingRepo,
  seededRefCount,
  stagingPaths,
  type ForgeOwner,
  type RepoRef,
  type SessionUpdate,
  type StagingResult,
  type StagingSource,
} from "../git/index.js";

import type { ManagerDeps } from "./manager.js";
import { isReview, targetRepoOfSession } from "./store.js";

/**
 * THE rule of the update a session may fetch and announce (ADR-132 §11):
 * the assignment's head for the session's branch — the one its `work/`
 * tracks, {@link defaultBranchOf} — with the message, for a student's `lab`
 * session only (an exam's staging is the template's, invariant 11; a review
 * never pushes). Undefined otherwise.
 */
export function sessionUpdateOf(
  session: Pick<SessionRow, "targetRepo">,
  assignment: Pick<AssignmentRow, "mode" | "sourceRepo" | "workspaceUpdate" | "reviewOf">,
): SessionUpdate | undefined {
  if (assignment.mode !== "lab" || isReview(assignment) || !assignment.workspaceUpdate) return undefined;
  const branch = defaultBranchOf(session, assignment);
  const head = assignment.workspaceUpdate.heads.find((h) => h.branch === branch);
  return head ? { branch, sha: head.sha, message: assignment.workspaceUpdate.message } : undefined;
}

/**
 * Portal invariant 11. The assignment's mode alone decides the source, and exam mode
 * has only one possible branch.
 */
export function stagingSourceFor(
  assignment: AssignmentRow,
  targetRepoUrl: string | undefined,
): StagingSource {
  if (assignment.mode === "exam") {
    if (!assignment.templateRepo) {
      throw new Error(
        `assignment ${assignment.id} in exam mode without a template repository: refusing to seed otherwise`,
      );
    }
    return { mode: "exam", templateFrom: assignment.templateRepo };
  }
  const from = targetRepoUrl ?? assignment.templateRepo;
  return from ? { mode: "lab", mirrorFrom: from } : { mode: "empty" };
}

/**
 * The session's workspace could not be prepared. **The session does not
 * start**: no container is launched and the student gets a page that names the
 * cause. Opening an editor on an empty directory, as the portal did up to
 * 2026-09-17, is the worst possible behaviour — nothing signals that the
 * repository is missing and the student works beside their submission.
 *
 * `shortCause` is what the student is told, as a message key and the
 * repository it names (`web/i18n.ts` renders it in the reader's language);
 * `message` carries the detail (already stripped of any token) for the `warn`
 * log.
 */
export class WorkspaceBootstrapError extends Error {
  constructor(
    readonly shortCause: BootstrapCause,
    message: string,
  ) {
    super(message);
    this.name = "WorkspaceBootstrapError";
  }
}

/**
 * Default branch of the student's repository, as the platform announces it in the
 * launch token. It decides two things: the `HEAD` of the staging repository,
 * hence what `git clone` would check out, and the local branch of `work/` with
 * its tracking.
 *
 * It is **not** `main` by convention. Measured in production: the repository
 * `heig-test-classroom2/labo-02-quadratic-yves-chevallier` is on `master`,
 * and it also carries a `grading` branch written by classroom's CI.
 * Without this value, `pickHead` did not find `main` and fell back on the
 * first branch that came — `grading`, that is to say the grading report rather
 * than the work.
 */
export function defaultBranchOf(
  session: Pick<SessionRow, "targetRepo">,
  assignment: Pick<AssignmentRow, "mode" | "sourceRepo">,
): string {
  // Portal invariant 11: in exam mode the source is the teacher's template, hence
  // their own branch, not that of the student's repository.
  if (assignment.mode === "exam") return assignment.sourceRepo?.defaultBranch ?? "main";
  return session.targetRepo?.defaultBranch ?? assignment.sourceRepo?.defaultBranch ?? "main";
}

/** `https://github.com/org/depot.git` → `{ owner: "org", name: "depot" }`. */
export function repoRefFromUrl(url: string): RepoRef | undefined {
  const m = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url);
  const owner = m?.[1];
  const name = m?.[2];
  return owner && name ? { owner, name } : undefined;
}

/**
 * What the student reads on the refusal page: short, free of git jargon, and
 * translated at rendering time (`causeText` of `web/i18n.ts`).
 */
export function shortCauseOf(err: unknown, repo: RepoRef | undefined): BootstrapCause {
  const where = repo ? `${repo.owner}/${repo.name}` : null;
  if (err instanceof ForgeUnconfiguredError) return { key: "causeNoAccess", repo: where };
  const text = String((err as Error | undefined)?.message ?? err);
  // `n'existe pas`: git's own message under a French locale on the host.
  if (/not found|n'existe pas|does not exist|\b404\b/i.test(text)) {
    return { key: "causeNotFound", repo: where };
  }
  if (/authentication|denied|forbidden|unauthorized|\b401\b|\b403\b/i.test(text)) {
    return { key: "causeDenied", repo: where };
  }
  return { key: "causeFetchFailed", repo: where };
}

/**
 * Whose workspace the forge serves: for a review, the reviewed project and
 * repository travel with it, so that EVERY token request of the session
 * carries `reviewRepoId` (ADR-129 §7, §10).
 */
export function forgeOwnerOf(
  session: Pick<SessionRow, "student">,
  assignment: Pick<AssignmentRow, "id" | "reviewOf">,
): ForgeOwner {
  return {
    assignment: assignment.id,
    student: session.student,
    ...(assignment.reviewOf ? { review: { ...assignment.reviewOf } } : {}),
  };
}

/**
 * Seeds the staging repository. **Loud failure**: no more silent fallback on
 * an empty repository. An unreachable mirror, a repository that does not
 * exist or a forge without credentials all cause the session to be refused,
 * with a named cause.
 *
 * Two subtleties, both documented in classroom's `docs/deploy.md` § 5:
 *
 *  - a **target repository with no branch at all** in lab mode is legitimate
 *    (classroom has just created it): the `fetch` succeeds, reports zero
 *    refs, the workspace opens empty and the log says so at `info` level. In
 *    exam mode it is on the contrary an error: the student would not have the
 *    assignment statement;
 *  - the lab-mode mirror is fetched **only at the first seeding**, as long as
 *    the staging repository has no ref. Redoing it at every opening would
 *    bring the forge's refs back on top of those the student has pushed but
 *    that the relay has not yet passed on. In exam mode it always is: that is
 *    how a fix to the statement propagates (portal invariant 11). An assignment
 *    whose students may also push from their own machines
 *    (`refreshOnOpen`, ADR-149 §7) is then brought up to the forge,
 *    fast-forward only and only when nothing waits for the relay
 *    (`refreshFromForge`).
 */
export async function seedStaging(
  opts: ManagerDeps,
  session: SessionRow,
  assignment: AssignmentRow,
): Promise<StagingResult> {
  const paths = stagingPaths(opts.volumesRoot, session.student, assignment.id);
  const repo = targetRepoOfSession(session);
  const targetUrl = repo && opts.forgeUrlOf ? opts.forgeUrlOf(repo) : undefined;
  const wanted = stagingSourceFor(assignment, targetUrl);

  const source: StagingSource =
    wanted.mode === "lab" && (await seededRefCount(paths.gitDir)) > 0 ? { mode: "empty" } : wanted;
  const from =
    source.mode === "lab" ? source.mirrorFrom : source.mode === "exam" ? source.templateFrom : null;
  const sourceRepo = from ? repoRefFromUrl(from) : undefined;

  // The forge may have no credentials at all: the fetch is then attempted
  // anonymously (a public repository works), and the cause is kept at hand.
  let authorization: string | undefined;
  let authError: unknown;
  if (sourceRepo && from && opts.forgeAuthorization) {
    try {
      authorization = await opts.forgeAuthorization(sourceRepo, forgeOwnerOf(session, assignment), from);
    } catch (err) {
      authError = err;
    }
  }

  try {
    const result = await ensureStagingRepo({
      volumesRoot: opts.volumesRoot,
      student: session.student,
      assignment: assignment.id,
      source,
      readOnly: isReview(assignment),
      defaultBranch: defaultBranchOf(session, assignment),
      ...(authorization ? { authorization } : {}),
    }).finally(() => {
      if (authorization) opts.forgeSettle?.(authorization);
    });
    if (result.refs === 0 && wanted.mode === "exam") {
      throw new WorkspaceBootstrapError(
        { key: "causeEmptyTemplate", repo: null },
        `template ${from ?? "?"} without a ref: the exam has no statement to hand out`,
      );
    }
    if (result.refs === 0 && wanted.mode === "lab") {
      opts.log.info(
        { sessionId: session.id, repo: sourceRepo ?? null },
        "target repository with no branch at all: empty workspace, which is normal in lab mode",
      );
    }
    // Seeded before: the forge's branches may be ahead, pushed from the student's machine (ADR-149 §7).
    if (wanted.mode === "lab" && source.mode === "empty") await refreshFromForge(opts, session, assignment);
    return result;
  } catch (err) {
    if (err instanceof WorkspaceBootstrapError) {
      opts.log.warn({ sessionId: session.id, err: err.message }, "staging repository seeding refused");
      throw err;
    }
    const detail = redactSecrets(String((err as Error).message ?? err));
    const cause = shortCauseOf(authError ?? err, sourceRepo ?? repo);
    opts.log.warn(
      {
        sessionId: session.id,
        student: session.student,
        assignment: assignment.id,
        repo: sourceRepo ?? repo ?? null,
        mode: wanted.mode,
        forge: authError ? redactSecrets(String((authError as Error).message ?? authError)) : null,
        err: detail,
      },
      "staging repository seeding impossible: the session does not start",
    );
    throw new WorkspaceBootstrapError(cause, detail);
  }
}

/**
 * Only an unconfigured forge may fall back to an anonymous refresh.
 * A refusal from a configured forge must stop the refresh.
 */
function anonymousIfUnconfigured(err: unknown): undefined {
  if (err instanceof ForgeUnconfiguredError && err.constructor === ForgeUnconfiguredError) return undefined;
  throw err;
}

/**
 * The session's branch's update into its staging repository (ADR-132
 * §11), with the grant the relay and the seeding use. A forge with no
 * credentials at all fetches anonymously, as the seeding; Quiz's refusal
 * or a forge refusing the origin fetches nothing; a credential GitHub
 * refused is forgotten. **Never throws, and no start awaits it.**
 */
export async function refreshUpdate(opts: ManagerDeps, session: SessionRow, assignment: AssignmentRow): Promise<void> {
  const head = sessionUpdateOf(session, assignment);
  const repo = targetRepoOfSession(session);
  const url = repo && opts.forgeUrlOf ? opts.forgeUrlOf(repo) : undefined;
  if (!head || !repo || !url) return;
  const owner = forgeOwnerOf(session, assignment);
  const authorize = opts.forgeAuthorization;
  try {
    const outcome = await fetchProjectUpdate({
      gitDir: stagingPaths(opts.volumesRoot, session.student, assignment.id).gitDir,
      url,
      head,
      ...(authorize ? { authorize: () => authorize(repo, owner, url).catch(anonymousIfUnconfigured) } : {}),
      ...(opts.forgeSettle ? { settle: opts.forgeSettle } : {}),
    });
    if (outcome !== "current") opts.log.info({ sessionId: session.id, assignment: assignment.id, outcome }, "teacher's update set in the staging repository");
  } catch (err) {
    if (err instanceof GitError && credentialRefused(err.message)) opts.forgeInvalidate?.(repo, owner);
    opts.log.warn(
      { sessionId: session.id, assignment: assignment.id, err: redactSecrets(String((err as Error).message ?? err)) },
      "teacher's update not fetched: tried again at the next opening or sync",
    );
  }
}

/**
 * A seeded `lab` staging repository brought up to the student's forge
 * repository when its students may also push from their own machines
 * (`assignment.refreshOnOpen`, ADR-149 §7) and nothing of the workspace
 * waits for the relay — a pending push is the student's newest work, and
 * the forge would be behind it. Fast-forward only (`refreshStagingRepo`):
 * a branch that diverged stays as it is, and the relay's rejection path
 * (ADR-078 §6) handles it at the next push. With the grant the seeding
 * uses; a forge with no credentials at all fetches anonymously. Nothing is
 * relayed. **Never throws**: a refresh that fails leaves the workspace as
 * it was, and the next opening tries again.
 */
export async function refreshFromForge(opts: ManagerDeps, session: SessionRow, assignment: AssignmentRow): Promise<void> {
  if (assignment.mode !== "lab" || !assignment.refreshOnOpen || isReview(assignment) || !opts.pendingRelay) return;
  const repo = targetRepoOfSession(session);
  const url = repo && opts.forgeUrlOf ? opts.forgeUrlOf(repo) : undefined;
  if (!repo || !url) return;
  const owner = forgeOwnerOf(session, assignment);
  let authorization: string | undefined;
  try {
    if (await opts.pendingRelay(session.student, assignment.id)) return;
    authorization = await opts.forgeAuthorization?.(repo, owner, url).catch(anonymousIfUnconfigured);
    const gitDir = stagingPaths(opts.volumesRoot, session.student, assignment.id).gitDir;
    const done = await refreshStagingRepo(gitDir, url, authorization);
    if (done.created.length + done.advanced.length + done.diverged.length > 0) {
      opts.log.info({ sessionId: session.id, assignment: assignment.id, ...done }, "staging repository brought up to the forge");
    }
  } catch (err) {
    if (err instanceof GitError && credentialRefused(err.message)) opts.forgeInvalidate?.(repo, owner);
    opts.log.warn(
      { sessionId: session.id, assignment: assignment.id, err: redactSecrets(String((err as Error).message ?? err)) },
      "staging repository not refreshed from the forge: tried again at the next opening",
    );
  } finally {
    if (authorization) opts.forgeSettle?.(authorization);
  }
}
