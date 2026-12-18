/** Container startup and workspace repair on a live session. */
import type { AssignmentRow, SessionRow, UserRow } from "../db/schema.js";
import { redactSecrets, seededRefCount, stagingPaths, type StagingPaths } from "../git/index.js";

import type { ManagerDeps } from "./manager.js";
import { seedStaging } from "./staging.js";
import { findUser, updateSession } from "./store.js";
import {
  completionScript,
  ensureWorkspace,
  identityScript,
  remoteUrl,
  type EnsureWorkspaceResult,
  type GitIdentity,
} from "./workspace.js";

/**
 * **The only** environment variables the portal sets on a student container,
 * in addition to those of the image. Invariant 1: no secret leaves the portal,
 * and this list is what a test asserts.
 *
 * The four `CODESPACE_` ones are read by `heig.codespace-statusbar`, the
 * status-bar extension baked into the image (`images/quiz-base/extension`); a
 * session sets at most three of them, `CODESPACE_SEB` taking the place of
 * `CODESPACE_RETURN_URL` in a SEB session.
 *
 * The four `GIT_` ones are the student's identity (`users.display_name`,
 * `users.email`). Git honours them **without any configuration file at all**,
 * so a `git commit` from the terminal as well as from VS Code's git extension
 * carries the student's name and academic address. They are not secrets: the
 * student already reads both of them on the platform.
 */
export const CONTAINER_ENV_KEYS = [
  "CODESPACE_DEADLINE",
  "CODESPACE_RETURN_URL",
  "CODESPACE_ASSIGNMENT_NAME",
  "CODESPACE_SEB",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
] as const;

/** Base URL made absolute, or `undefined` if it cannot be used. */
function rootUrl(base: string | undefined): string | undefined {
  if (!base || base.trim() === "") return undefined;
  try {
    return new URL("/", base).href;
  } catch {
    return undefined;
  }
}

/**
 * What the container learns about its session, and nothing more.
 *
 *  - `CODESPACE_DEADLINE`: the assignment's deadline (the platform's `deadlineAt`,
 *    stored in `assignments.closesAt`). Absent when the assignment has none:
 *    the extension then shows no countdown;
 *  - `CODESPACE_RETURN_URL`: the platform for a session born from a launch token
 *    (`launchJti`), the portal otherwise. That is where the "Close" button
 *    takes you back. Never in a SEB session: the button opens a new tab,
 *    which inside Safe Exam Browser has no platform session and quits nothing;
 *  - `CODESPACE_SEB`: `1` in a SEB session (`sebVerified`, sticky on the row
 *    once a SEB launch opened it or relaunched its container): the extension
 *    shows SEB's own quit shortcut instead of the "Close" button. A container
 *    still running when a SEB launch resumes it is not restarted, so it keeps
 *    the environment it was started with (and its "Close") until its next
 *    relaunch;
 *  - `CODESPACE_ASSIGNMENT_NAME`: the assignment title, shown in the tooltip.
 *
 * None of these values is a secret, and there is no other one.
 */
export function containerEnvFor(
  session: Pick<SessionRow, "launchJti" | "sebVerified">,
  assignment: Pick<AssignmentRow, "title" | "closesAt">,
  urls: { platformUrl?: string; publicUrl?: string },
  user?: Pick<UserRow, "displayName" | "email" | "login"> | undefined,
): Record<string, string> {
  const env: Record<string, string> = {};
  if (assignment.closesAt) env.CODESPACE_DEADLINE = assignment.closesAt.toISOString();
  if (session.sebVerified) {
    env.CODESPACE_SEB = "1";
  } else {
    // The session comes from the platform if and only if a launch token opened
    // or resumed it: `launchJti` is what says so, not the assignment.
    const back = rootUrl(session.launchJti ? urls.platformUrl : urls.publicUrl);
    if (back) env.CODESPACE_RETURN_URL = back;
  }
  if (assignment.title.trim() !== "") env.CODESPACE_ASSIGNMENT_NAME = assignment.title;
  const identity = user ? gitIdentityOf(user) : null;
  if (identity) {
    env.GIT_AUTHOR_NAME = identity.name;
    env.GIT_AUTHOR_EMAIL = identity.email;
    env.GIT_COMMITTER_NAME = identity.name;
    env.GIT_COMMITTER_EMAIL = identity.email;
  }
  return env;
}

/**
 * A student's git identity, or `null` if they have none that can be used.
 *
 * **All or nothing**: an address without a name, or the other way round, would
 * make git fall back to its automatic detection (`student@<container name>`)
 * for the missing half, which is worse than a plain absence. `display_name` is
 * what the platform's launch token brings; the institutional login takes over
 * when it is empty.
 */
export function gitIdentityOf(
  user: Pick<UserRow, "displayName" | "email" | "login">,
): GitIdentity | null {
  const name = user.displayName.trim() !== "" ? user.displayName.trim() : user.login.trim();
  const email = user.email.trim();
  if (name === "" || email === "") return null;
  return { name, email };
}

function prepareWorkspace(opts: ManagerDeps, paths: StagingPaths, sessionId: string, identity: GitIdentity | null) {
  return ensureWorkspace({
    paths,
    sessionId,
    gitRemoteHost: opts.gitRemoteHost,
    gitRemotePort: opts.gitRemotePort,
    ...(identity ? { identity } : {}),
    log: opts.log,
  });
}

/**
 * Completes the workspace **from inside the container**, as the student,
 * whenever the host did not seed it: a `.git` was already there, which the
 * host never touches (audit L23), or `work/` is no longer the portal's
 * alone (`ensureWorkspace`). The script leaves a repository with a commit
 * alone.
 *
 * No secret gets in: the `fetch` goes to `portal.internal:9418`, which the
 * source IP address authenticates (invariant 1).
 *
 * A failure is logged at `warn` level but **does not close the session**: if
 * the student has already written a file that the repository brings,
 * `checkout` refuses — an incomplete workspace is better than a student
 * deprived of what they wrote.
 */
async function finishWorkspace(
  opts: ManagerDeps,
  session: SessionRow,
  workspace: EnsureWorkspaceResult,
): Promise<void> {
  if (!workspace.needsContainer) return;
  const { engine, log } = opts;
  const name = session.containerName ?? engine.containerName(session.id);
  const origin = remoteUrl(opts.gitRemoteHost, opts.gitRemotePort, session.id);
  try {
    const out = await engine.exec(name, ["sh", "-lc", completionScript(origin, workspace.branch)]);
    log.info(
      { sessionId: session.id, branch: workspace.branch, head: out.trim().split("\n").pop() },
      "workspace completed inside the container",
    );
  } catch (err) {
    log.warn(
      {
        sessionId: session.id,
        branch: workspace.branch,
        err: redactSecrets(String((err as Error).message ?? err)),
      },
      "completing the workspace inside the container impossible",
    );
  }
}

/**
 * Sets the git identity **inside the container**, in a repository the host
 * did not create (same reason as `finishWorkspace`).
 *
 * No secret gets in: a student's name and an academic address. A failure is
 * logged and closes nothing — the `GIT_*` variables set at `podman run` are
 * already enough for `git commit`, this is only the version readable through
 * `git config user.name`.
 */
async function ensureIdentityInContainer(
  opts: ManagerDeps,
  session: SessionRow,
  identity: GitIdentity | null,
): Promise<void> {
  if (!identity) return;
  const { engine, log } = opts;
  const name = session.containerName ?? engine.containerName(session.id);
  try {
    await engine.exec(name, ["sh", "-lc", identityScript(identity)]);
  } catch (err) {
    log.warn(
      { sessionId: session.id, err: redactSecrets(String((err as Error).message ?? err)) },
      "git identity not set in work/.git/config",
    );
  }
}

/** Repair an already running workspace without relaunching its container. */
export async function resumeWorkspace(
  opts: ManagerDeps,
  session: SessionRow,
  assignment: AssignmentRow,
  user: UserRow,
  paths: StagingPaths,
): Promise<void> {
  // A running review keeps its original checkout (ADR-129 §10). Retry a
  // missed seed only when staging has no refs, so existing work is safe.
  const identity = gitIdentityOf(user);
  if ((await seededRefCount(paths.gitDir)) === 0) {
    await seedStaging(opts, session, assignment);
    const workspace = await prepareWorkspace(opts, paths, session.id, identity);
    await finishWorkspace(opts, session, workspace);
  }
  // A live container cannot receive new GIT_* variables.
  await ensureIdentityInContainer(opts, session, identity);
}

/** Launches the container and waits for its `/healthz`. */
export async function launch(
  opts: ManagerDeps,
  session: SessionRow,
  assignment: AssignmentRow,
  image: string,
): Promise<{ session: SessionRow; healthyInMs: number }> {
  const { db, engine } = opts;
  await seedStaging(opts, session, assignment);
  const paths = stagingPaths(opts.volumesRoot, session.student, assignment.id);
  const user = findUser(db, session.userId);
  const identity = user ? gitIdentityOf(user) : null;
  // **Before** the `podman run`: after it, `:U` has given `work/` to the
  // container's UID range and the portal no longer writes there (see
  // workspace.ts).
  const workspace = await prepareWorkspace(opts, paths, session.id, identity);
  const name = engine.containerName(session.id);
  const info = await engine.run({
    sessionId: session.id,
    name,
    workDir: paths.workDir,
    env: containerEnvFor(
      session,
      assignment,
      {
        ...(opts.platformUrl !== undefined ? { platformUrl: opts.platformUrl } : {}),
        ...(opts.publicUrl !== undefined ? { publicUrl: opts.publicUrl } : {}),
      },
      user,
    ),
    image,
  });
  // What this container runs, until its next start (ADR-146 §6): a Refresh never moves it.
  updateSession(db, session.id, { image });
  opts.images.markUsed(image);
  if (!info.ip) {
    await engine.rm(name);
    updateSession(db, session.id, { state: "failed" });
    throw new Error(`container ${name} without an address on the codespace network`);
  }
  const healthyInMs = await engine.waitHealthy(info.ip, opts.healthTimeoutMs);
  const updated = updateSession(db, session.id, {
    containerId: info.id,
    containerName: info.name,
    containerIp: info.ip,
    state: "running",
    lastSeen: new Date(),
  });
  // A workspace the host did not seed: completed now, the container having
  // just been born, then its identity (the completion may have created the
  // repository the identity goes into).
  await finishWorkspace(opts, updated, workspace);
  if (workspace.needsIdentity) await ensureIdentityInContainer(opts, updated, identity);
  return { session: updated, healthyInMs };
}
