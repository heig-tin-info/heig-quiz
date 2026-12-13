/**
 * The masking of a project's repositories (ADR-106 §4): the classroom's
 * roster, as written on it and as its accounts say (names, e-mail, GitHub
 * login), each repository's own student (a staff seat's test repository
 * included), the accounts ever let into it, and the repository's owner and
 * name — its organization's login and its own (ADR-119 §7): `repoMasks`.
 * The model's material masks with it (`masker`).
 *
 * What an MCP client reads of a project — its open contestations (ADR-139
 * §14) and its grading (ADR-022 §C, addendum of 2026-11-29) — masks with
 * `assistantMasks`: the same, after the git authors its stored evidence
 * holds (`authorMasks`), since the identity criterion's rationale quotes
 * each commit's author as the student set it. Never the model's material:
 * an author named like a word of the sources would blank it there.
 *
 * The roster is read ONCE per project, the owners, the grants and the
 * evidence's commits once for all the repositories: the cost does not grow
 * with them. The commits go with the evidence's retention (N-DATA-03): a
 * rationale kept after their purge is masked by the roster alone.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { maskNames, projectMaskTerms, type ProjectPerson } from "@quiz/domain";

import type { Db } from "../../db/client.js";
import { enrollments, githubAccounts, projectEvidence, projectRepoAccess, users } from "../../db/schema.js";
import type { RepoRow } from "./repos.js";
import type { ProjectRow } from "./views.js";

/** A text with the roster's and the repository's identities replaced by `[student]`. */
export type Mask = (text: string) => string;

/** A text left as it is: the mask of no repository. */
const NOTHING: Mask = (text) => text;

/** The mask of each of `repos` (of `project`), by repository: one read of the roster, one of the owners, one of the grants; none without a repository. */
export async function repoMasks(db: Db, project: Pick<ProjectRow, "classroomId">, repos: readonly RepoRow[]): Promise<(repo: RepoRow) => Mask> {
  if (repos.length === 0) return () => NOTHING;
  const ownerIds = [...new Set(repos.map((r) => r.userId))];
  const repoIds = repos.map((r) => r.id);
  const [roster, owners, granted] = await Promise.all([
    db
      .select({
        prenom: enrollments.prenom,
        nom: enrollments.nom,
        email: enrollments.email,
        account: { givenName: users.givenName, familyName: users.familyName, email: users.email },
        login: githubAccounts.login,
      })
      .from(enrollments)
      .leftJoin(users, eq(users.id, enrollments.userId))
      .leftJoin(githubAccounts, eq(githubAccounts.userId, enrollments.userId))
      .where(eq(enrollments.classroomId, project.classroomId)),
    db
      .select({ id: users.id, givenName: users.givenName, familyName: users.familyName, email: users.email, login: githubAccounts.login })
      .from(users)
      .leftJoin(githubAccounts, eq(githubAccounts.userId, users.id))
      .where(inArray(users.id, ownerIds)),
    db.select({ repoId: projectRepoAccess.repoId, login: projectRepoAccess.githubLogin }).from(projectRepoAccess).where(inArray(projectRepoAccess.repoId, repoIds)),
  ]);
  const classroom: ProjectPerson[] = roster.flatMap((r) => [
    { givenName: r.prenom, familyName: r.nom, email: r.email, login: r.login },
    ...(r.account ? [r.account] : []),
  ]);
  return (repo) => {
    const people: ProjectPerson[] = [
      ...classroom,
      ...owners.filter((o) => o.id === repo.userId),
      ...granted.filter((g) => g.repoId === repo.id).map((g) => ({ givenName: "", familyName: "", email: "", login: g.login })),
    ];
    const terms = projectMaskTerms(people, repo.fullName?.split("/") ?? []);
    return (text) => maskNames(text, terms.people, { handles: terms.handles });
  };
}

/** One repository's mask: {@link repoMasks} of it alone. */
export async function masker(db: Db, repo: RepoRow, project: Pick<ProjectRow, "classroomId">): Promise<Mask> {
  return (await repoMasks(db, project, [repo]))(repo);
}

/**
 * The git authors of each of `repos`, by repository, matched whole: every
 * name (as written, and as the identity rationale cuts it, 80 characters)
 * and address its stored evidence's commits hold, in one read.
 */
async function authorMasks(db: Db, repos: readonly RepoRow[]): Promise<(repo: RepoRow) => Mask> {
  if (repos.length === 0) return () => NOTHING;
  const evidence = await db
    .select({ repoId: projectEvidence.repoId, commits: projectEvidence.commits })
    .from(projectEvidence)
    .where(and(inArray(projectEvidence.repoId, repos.map((r) => r.id)), isNotNull(projectEvidence.commits)));
  const authors = new Map<string, Set<string>>();
  for (const { repoId, commits } of evidence) {
    const terms = authors.get(repoId) ?? new Set<string>();
    for (const c of commits ?? []) for (const term of [c.name.trim(), c.name.trim().slice(0, 80), c.email.trim()]) if (term !== "") terms.add(term);
    authors.set(repoId, terms);
  }
  return (repo) => {
    const terms = [...(authors.get(repo.id) ?? [])];
    return terms.length === 0 ? NOTHING : (text) => maskNames(text, [], { handles: terms });
  };
}

/** What an MCP client reads of `repos`' texts: their git authors masked, then {@link repoMasks}. */
export async function assistantMasks(db: Db, project: Pick<ProjectRow, "classroomId">, repos: readonly RepoRow[]): Promise<(repo: RepoRow) => Mask> {
  const [roster, authors] = await Promise.all([repoMasks(db, project, repos), authorMasks(db, repos)]);
  return (repo) => {
    const [byRoster, byAuthor] = [roster(repo), authors(repo)];
    return (text) => byRoster(byAuthor(text));
  };
}
