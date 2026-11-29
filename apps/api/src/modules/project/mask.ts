/**
 * The masking of a project's repositories (ADR-106 §4): the classroom's
 * roster, as written on it and as its accounts say (names, e-mail, GitHub
 * login), each repository's own student (a staff seat's test repository
 * included), the accounts ever let into it, and the repository's owner and
 * name — its organization's login and its own (ADR-119 §7). The model's
 * material masks with it, and so does what an MCP client reads of a
 * project: its open contestations (ADR-139 §14) and its grading (ADR-022
 * §C, addendum of 2026-11-29).
 *
 * The roster is read ONCE per project, the owners and the grants once for
 * all the repositories: the cost does not grow with them.
 */
import { eq, inArray } from "drizzle-orm";

import { maskNames, projectMaskTerms, type ProjectPerson } from "@quiz/domain";

import type { Db } from "../../db/client.js";
import { enrollments, githubAccounts, projectRepoAccess, users } from "../../db/schema.js";
import type { RepoRow } from "./repos.js";
import type { ProjectRow } from "./views.js";

/** A text with the roster's and the repository's identities replaced by `[student]`. */
export type Mask = (text: string) => string;

/** The mask of each of `repos` (of `project`), by repository: one read of the roster, one of the owners, one of the grants. */
export async function repoMasks(db: Db, project: Pick<ProjectRow, "classroomId">, repos: readonly RepoRow[]): Promise<(repo: RepoRow) => Mask> {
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
    ownerIds.length === 0
      ? []
      : db
          .select({ id: users.id, givenName: users.givenName, familyName: users.familyName, email: users.email, login: githubAccounts.login })
          .from(users)
          .leftJoin(githubAccounts, eq(githubAccounts.userId, users.id))
          .where(inArray(users.id, ownerIds)),
    repoIds.length === 0
      ? []
      : db.select({ repoId: projectRepoAccess.repoId, login: projectRepoAccess.githubLogin }).from(projectRepoAccess).where(inArray(projectRepoAccess.repoId, repoIds)),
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
    return (text) => maskNames(text, terms.people, terms.handles);
  };
}

/** One repository's mask: {@link repoMasks} of it alone. */
export async function masker(db: Db, repo: RepoRow, project: Pick<ProjectRow, "classroomId">): Promise<Mask> {
  return (await repoMasks(db, project, [repo]))(repo);
}
