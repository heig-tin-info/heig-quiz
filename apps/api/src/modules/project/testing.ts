/**
 * The organizations' repositories for the project tests: local BARE
 * repositories under one directory, `<dir>/<org>/<repo>.git`, which git
 * clones and pushes to for real once `setRemoteBaseForTests` points the
 * remotes there, and a route of the fake GitHub (`github/testing.ts`) that
 * answers the REST calls about them from what is on disk: create (422 on a
 * name taken), a repository, its first commit (409 when empty), its
 * branches and matching refs, an organization's listing, a tree. A
 * repository may refuse pushes (a `pre-receive` hook), to stand for GitHub
 * failing a build halfway. In memory beside them (M3-03): the default branch
 * a `PATCH` sets, the rulesets (or the free plan's 403), the collaborators
 * invited and their permission. From M3-04, the Git Data API a restore
 * calls (a file's contents, blobs, trees, commits, a ref moved fast-forward
 * only), a compare, and `commit` for a push made outside the App. From
 * M3-05a, a ruleset deleted and a repository archived (read-only until
 * un-archived). From M3-15b, a collaborator removed and the pending
 * invitations listed and cancelled (a revocation), or refused (`unrevokable`),
 * and a repository by its id; the collaborators and the invitations listed
 * with their accounts' ids (`accountIdOf`), an invitation GitHub reports
 * expired (`expiredInvitations`; F-PROJ-07). From M3-07, a compare by refs with its
 * counts, and the pull requests (opened, listed by head, read, commented).
 * From L-02b, a commit's tarball: the API's redirect to `codeload`, whose
 * URL carries a `token=`, and the gzipped `git archive` it serves (past
 * the cap for a repository in `oversized`). For the identity criterion, a
 * commit listing from a sha (`?sha=`), and a commit by a given author.
 * From #917, every `POST /git/commits` body recorded (`apiCommits`) and its
 * commit made as GitHub makes a signed one (App author, GitHub committer),
 * and a ref created or deleted (a build's or a sync's temporary ref); an
 * organization's ruleset refusing a forced update (`linearOrgs`).
 * Test support only; nothing in the application imports it.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

import { CODELOAD_HOST, json, type Route } from "../../github/testing.js";
import { dispatch, type Endpoint } from "../../test/endpoints.js";

/** The `token=` of the fake `codeload` URLs: a test asserts it is nowhere it should not be. */
export const CODELOAD_TOKEN = "CODELOADSECRET0123456789";

const sh = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString();
/** `git` with an environment (a temporary index, an author) and a standard input. */
const shWith = (env: Record<string, string>, input: string | Buffer | undefined, ...args: string[]) =>
  execFileSync("git", args, { stdio: "pipe", input, env: { ...process.env, ...env } }).toString().trim();
const AUTHOR = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@x",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@x",
};

/** The App's id in the private address GitHub gives the commits it signs for it. */
const APP_ID = 4242;
/** The committer GitHub sets on a commit it creates and signs, and on one made on its web interface: the account `web-flow`. */
export const GITHUB_COMMITTER = { name: "GitHub", email: "noreply@github.com" };

/** A commit's git author. */
export interface CommitAuthor {
  name: string;
  email: string;
}

/** A pull request of the fake GitHub, as its REST answers describe one. */
export interface FakePull {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  merged: boolean;
  head: { ref: string };
  base: { ref: string };
  user: { login: string };
}

export interface RepoWorld {
  /** The directory `setRemoteBaseForTests` is given (as `file://<dir>`). */
  dir: string;
  /** GitHub's id of each organization, by login. */
  orgIds: Record<string, number>;
  /** GitHub's id of each repository, by `org/name`. */
  ids: Map<string, number>;
  /** Owners GitHub reports for a repository other than its organization: a transferred one. */
  foreignOwner: Set<string>;
  /** Repositories GitHub reports public. */
  publicRepos: Set<string>;
  /** While true, a repository the App creates refuses every push. */
  refusePushes: boolean;
  /** While true, a push to a repository the App creates waits for {@link release}. */
  stallPushes: boolean;
  /** Ends the stalled pushes: accepted (`ok`), or refused. */
  release: (ok: boolean) => void;
  /** While true, GitHub serves no ruleset: the free plan's 403 "Upgrade to GitHub Pro". */
  freePlan: boolean;
  /** Organizations whose ruleset refuses every non-fast-forward update of a branch, forced or not (Info1-MI-2026). */
  linearOrgs: Set<string>;
  /** The rulesets of each repository, by `org/name`. */
  rulesets: Map<string, { id: number; name: string }[]>;
  /** The archived repositories (M3-05a): read-only until a `PATCH` un-archives them. */
  archived: Set<string>;
  /** The collaborators of each repository, by `org/name`: login → permission. */
  collaborators: Map<string, Map<string, string>>;
  /** Logins GitHub refuses to invite (an account renamed away): the 403 of the collaborators endpoint. */
  uninvitable: Set<string>;
  /** The pending invitations of each repository, by `org/name`: invitation id → login. Accepted once removed from here. */
  invitations: Map<string, Map<number, string>>;
  /** Invitation ids GitHub still lists but reports `expired` (no longer acceptable). */
  expiredInvitations: Set<number>;
  /** The immutable id GitHub gives the account `login` in its listings (the test world's accounts); 0 for one it does not know. */
  accountIdOf: (login: string) => number;
  /** Repositories, by `org/name`, that refuse every collaborator removal (a 403). */
  unrevokable: Set<string>;
  /** The pull requests of each repository, by `org/name` (M3-07); a test merges or closes one by mutating it. */
  pulls: Map<string, FakePull[]>;
  /** The comments on each repository's pull requests, by `org/name` then number. */
  comments: Map<string, Map<number, string[]>>;
  /** The App's login, author of the pull requests it opens and of the commits the API creates for it. */
  botLogin: string;
  /** Every `POST /git/commits` body, in order, with its repository (`org/name`): a test asserts no identity is ever given (#917). */
  apiCommits: { repo: string; body: Record<string, unknown> }[];
  /**
   * Repositories, by `org/name`, whose tarball `codeload` serves past the
   * runner's archive cap (ADR-106 §3): `extra` bytes of gzip padding.
   */
  oversized: Map<string, number>;
  /** A repository with commits on `branches` (`file` → content), as a teacher pushed it. */
  source: (org: string, name: string, branches: Record<string, Record<string, string>>, commits?: number) => void;
  /** The empty repository `org/name`, as a failed build leaves it. */
  empty: (org: string, name: string) => void;
  /** Lets every repository refused or stalled so far take pushes again. */
  allowPushes: () => void;
  exists: (fullName: string) => boolean;
  /** `git` on a bare repository of the world. */
  git: (fullName: string, ...args: string[]) => string;
  /**
   * A commit on `branch` of `fullName` changing `files` (content, or null
   * to delete), as a student or a workflow pushes it; its sha. By `t <t@x>`,
   * message `work`, unless `as` says otherwise.
   */
  commit: (
    fullName: string,
    branch: string,
    files: Record<string, string | null>,
    as?: { author?: CommitAuthor; committer?: CommitAuthor; message?: string },
  ) => string;
  /** The content of `path` at `ref`, or null when there is none. */
  read: (fullName: string, ref: string, path: string) => string | null;
  remove: () => void;
  route: Route;
}

/** GitHub Free's answer to a ruleset on a private repository. */
const planRefusal = () => json({ message: "Upgrade to GitHub Pro or make this repository public to enable this feature." }, 403);

type Req = Parameters<Route>[1];
/** A request to the fake API. */
interface Call {
  url: URL;
  req: Req;
}
/** A request to the API of an existing repository. */
interface RepoCall extends Call {
  org: string;
  name: string;
  fullName: string;
}

export function repoWorld(): RepoWorld {
  const dir = mkdtempSync(join(tmpdir(), "quiz-remotes-"));
  const pathOf = (fullName: string) => join(dir, `${fullName}.git`);
  const refusing: string[] = [];
  let nextId = 70_000;

  const init = (fullName: string) => {
    mkdirSync(dirname(pathOf(fullName)), { recursive: true });
    sh("init", "-q", "--bare", "-b", "main", pathOf(fullName));
    world.ids.set(fullName, nextId++);
  };
  const branchesOf = (fullName: string) =>
    sh("--git-dir", pathOf(fullName), "for-each-ref", "--format=%(refname:short)", "refs/heads")
      .split("\n")
      .filter(Boolean);
  /** HEAD's branch when it exists (a `PATCH` moves it), else `main`, else the first. */
  const defaultOf = (fullName: string) => {
    const branches = branchesOf(fullName);
    const head = sh("--git-dir", pathOf(fullName), "symbolic-ref", "--short", "HEAD").trim();
    if (branches.includes(head)) return head;
    return branches.includes("main") ? "main" : (branches[0] ?? "main");
  };
  let nextIndex = 0;
  /** A tree: `base`'s (none: empty) with `entries` set (a blob's sha) or removed (null). */
  const buildTree = (fullName: string, base: string | null, entries: { path: string; sha: string | null }[]) => {
    const env = { GIT_INDEX_FILE: join(dir, `index-${nextIndex++}`) };
    const git = (...args: string[]) => shWith(env, undefined, "--git-dir", pathOf(fullName), ...args);
    try {
      if (base) git("read-tree", base);
      else git("read-tree", "--empty");
      // Mode 0 removes a path: `--index-info` needs no work tree.
      const info = entries.map((e) => (e.sha ? `100644 ${e.sha}\t${e.path}` : `0 ${"0".repeat(40)}\t${e.path}`));
      if (info.length > 0) shWith(env, `${info.join("\n")}\n`, "--git-dir", pathOf(fullName), "update-index", "--index-info");
      return git("write-tree");
    } finally {
      rmSync(env.GIT_INDEX_FILE, { force: true });
    }
  };
  const writeBlob = (fullName: string, bytes: Buffer) =>
    shWith({}, bytes, "--git-dir", pathOf(fullName), "hash-object", "-w", "--stdin");
  const commitTree = (fullName: string, tree: string, parents: string[], message: string, author?: CommitAuthor, committer?: CommitAuthor) =>
    shWith(
      {
        ...AUTHOR,
        ...(author && { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email }),
        ...(committer && { GIT_COMMITTER_NAME: committer.name, GIT_COMMITTER_EMAIL: committer.email }),
      },
      message,
      "--git-dir",
      pathOf(fullName),
      "commit-tree",
      tree,
      ...parents.flatMap((p) => ["-p", p]),
    );
  /**
   * GitHub's commit listing from `sha`, newest first: the git author, the
   * message, and the account GitHub matched — by its private address
   * (`123+login@users.noreply.github.com`) only.
   */
  const commitsOf = (fullName: string, sha: string, perPage: number, path: string | null = null) =>
    world
      .git(fullName, "log", `--max-count=${perPage}`, "--format=%H%x1f%an%x1f%ae%x1f%B%x1e", sha, ...(path === null ? [] : ["--", path]))
      .split("\x1e")
      .map((record) => record.trim())
      .filter(Boolean)
      .map((record) => {
        const [hash, name, email, message] = record.split("\x1f");
        const login = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/.exec(email!)?.[1];
        return { sha: hash, commit: { author: { name, email }, message: message!.trim() }, author: login ? { login } : null };
      });
  /** `path`'s blob sha at `ref`, or null. */
  const blobOf = (fullName: string, ref: string, path: string) => {
    const line = sh("--git-dir", pathOf(fullName), "ls-tree", ref, "--", path).trim();
    const [meta] = line.split("\t");
    return line && meta!.split(" ")[1] === "blob" ? meta!.split(" ")[2]! : null;
  };
  /** GitHub's paging: `page` (from 1) of `per_page` (30 by default). */
  const pageOf = <T>(url: URL, all: T[]): T[] => {
    const size = Number(url.searchParams.get("per_page") ?? 30);
    const page = Number(url.searchParams.get("page") ?? 1);
    return all.slice((page - 1) * size, page * size);
  };
  const repoJson = (org: string, name: string) => ({
    id: world.ids.get(`${org}/${name}`),
    name,
    full_name: `${org}/${name}`,
    private: !world.publicRepos.has(`${org}/${name}`),
    archived: world.archived.has(`${org}/${name}`),
    default_branch: world.exists(`${org}/${name}`) ? defaultOf(`${org}/${name}`) : "main",
    pushed_at: "2026-09-30T08:00:00Z",
    owner: { login: org, id: world.foreignOwner.has(`${org}/${name}`) ? 999_999 : (world.orgIds[org] ?? 0) },
  });

  let nextRuleset = 1;
  let nextInvitation = 1;
  let nextPull = 1;
  const bodyOf = <T = Record<string, unknown>>(req: Req) => JSON.parse(String(req.body)) as T;
  const notFound = () => json({ message: "Not Found" }, 404);
  const emptyRepository = () => json({ message: "Git Repository is empty." }, 409);
  const noContent = () => new Response(null, { status: 204 });
  /** The logins `fullName`'s pending invitations are for. */
  const inviteesOf = (fullName: string) => [...(world.invitations.get(fullName)?.values() ?? [])];
  const account = (login: string) => ({ login, id: world.accountIdOf(login) });

  /** The API outside a repository: an organization's repositories (created, listed), a repository by its id. */
  const apiEndpoints: Endpoint<Call>[] = [
    ["POST", /^\/orgs\/(?<org>[^/]+)\/repos$/, ({ org }, { req }) => {
      const name = String(bodyOf<{ name: string }>(req).name);
      const fullName = `${org}/${name}`;
      if (world.exists(fullName)) {
        return json({ message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] }, 422);
      }
      init(fullName);
      if (world.refusePushes || world.stallPushes) {
        const hook = join(pathOf(fullName), "hooks", "pre-receive");
        const release = join(dir, "release");
        writeFileSync(
          hook,
          world.refusePushes
            ? "#!/bin/sh\necho refused >&2\nexit 1\n"
            : `#!/bin/sh\nwhile [ ! -f "${release}" ]; do sleep 0.05; done\nexit $(cat "${release}")\n`,
        );
        chmodSync(hook, 0o755);
        refusing.push(hook);
      }
      return json(repoJson(org!, name), 201);
    }],
    ["GET", /^\/repositories\/(?<id>\d+)$/, ({ id }) => {
      const fullName = [...world.ids].find(([name, known]) => known === Number(id) && world.exists(name))?.[0];
      return fullName === undefined ? undefined : json(repoJson(fullName.split("/")[0]!, fullName.split("/")[1]!));
    }],
    ["GET", /^\/orgs\/(?<org>[^/]+)\/repos$/, ({ org }, { url }) => {
      const names = [...world.ids.keys()].filter((f) => f.startsWith(`${org}/`)).map((f) => f.slice(org!.length + 1));
      return json(pageOf(url, names).map((n) => repoJson(org!, n)));
    }],
  ];

  /** The API of one existing repository, by the path after `/repos/<org>/<name>`. */
  const repoEndpoints: Endpoint<RepoCall>[] = [
    ["GET", "", (_, { org, name }) => json(repoJson(org, name))],
    ["GET", /^\/tarball\/(?<sha>[0-9a-f]+)$/, ({ sha }, { org, name }) => {
      const location = `https://${CODELOAD_HOST}/${org}/${name}/legacy.tar.gz/${sha}?token=${CODELOAD_TOKEN}`;
      return new Response(null, { status: 302, headers: { location } });
    }],
    ["GET", "/commits", (_, { fullName, url }) => {
      const branches = branchesOf(fullName);
      if (branches.length === 0) return emptyRepository();
      const from = url.searchParams.get("sha");
      if (from === null) return json([{ sha: world.git(fullName, "rev-parse", branches[0]!).trim() }]);
      return json(commitsOf(fullName, from, Number(url.searchParams.get("per_page") ?? 30), url.searchParams.get("path")));
    }],
    // One commit, with the account GitHub names its committer: `web-flow` for its web interface's
    // address (`noreply@github.com`, an edit or a merge made there), else by the private address.
    ["GET", /^\/commits\/(?<sha>[0-9a-f]{40})$/, ({ sha }, { fullName }) => {
      let email: string;
      try {
        email = world.git(fullName, "log", "-1", "--format=%ce", sha!).trim();
      } catch {
        return notFound();
      }
      const login = email === GITHUB_COMMITTER.email ? "web-flow" : /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/.exec(email)?.[1];
      return json({ sha, committer: login ? { login } : null });
    }],
    ["GET", "/branches", (_, { fullName, url }) => json(pageOf(url, branchesOf(fullName)).map((b) => ({ name: b, protected: false })))],
    ["GET", /^\/git\/matching-refs\/heads\/(?<branch>.+)$/, ({ branch }, { fullName }) => {
      const branches = branchesOf(fullName);
      if (branches.length === 0) return emptyRepository();
      return json(branches.filter((b) => b === branch).map((b) => ({ ref: `refs/heads/${b}` })));
    }],
    ["GET", "/rulesets", (_, { fullName }) => (world.freePlan ? planRefusal() : json(world.rulesets.get(fullName) ?? []))],
    ["GET", "/invitations", (_, { fullName }) => {
      const listed = [...(world.invitations.get(fullName) ?? new Map<number, string>())];
      const words: Record<string, string> = { pull: "read", push: "write" };
      return json(
        listed.map(([id, login]) => {
          const held = world.collaborators.get(fullName)?.get(login) ?? "pull";
          return { id, invitee: account(login), expired: world.expiredInvitations.has(id), permissions: words[held] ?? held };
        }),
      );
    }],
    // The collaborators (ADR-070, 2026-11-19): those in, a pending invitee is none.
    ["GET", "/collaborators", (_, { fullName }) => {
      const pending = inviteesOf(fullName);
      return json([...(world.collaborators.get(fullName)?.keys() ?? [])].filter((login) => !pending.includes(login)).map(account));
    }],
    // A collaborator's permission, in GitHub's legacy words; an invitee still pending, or nobody, is GitHub's 404.
    ["GET", /^\/collaborators\/(?<login>[^/]+)\/permission$/, ({ login }, { fullName }) => {
      const held = world.collaborators.get(fullName)?.get(login!);
      if (held === undefined || inviteesOf(fullName).includes(login!)) return notFound();
      const legacy: Record<string, string> = { pull: "read", triage: "read", push: "write", maintain: "write", admin: "admin" };
      return json({ permission: legacy[held] ?? "none", user: { login } });
    }],
    ["GET", /^\/contents\/(?<path>.+)$/, ({ path }, { fullName, url }) => {
      const sha = blobOf(fullName, url.searchParams.get("ref") ?? "HEAD", path!);
      if (!sha) return undefined;
      const content = execFileSync("git", ["--git-dir", join(dir, `${fullName}.git`), "cat-file", "blob", sha]).toString("base64");
      return json({ type: "file", path, sha, content, encoding: "base64" });
    }],
    ["GET", /^\/git\/ref\/heads\/(?<branch>.+)$/, ({ branch }, { fullName }) => {
      if (!branchesOf(fullName).includes(branch!)) return undefined;
      return json({ ref: `refs/heads/${branch}`, object: { sha: world.git(fullName, "rev-parse", branch!).trim() } });
    }],
    // Any other ref (`quiz/collect/…`, ADR-130): GitHub's 404 when it does not exist.
    ["GET", /^\/git\/ref\/(?<ref>(?!heads\/).+)$/, ({ ref }, { fullName }) => {
      try {
        return json({ ref: `refs/${ref}`, object: { sha: world.git(fullName, "rev-parse", "--verify", "--quiet", `refs/${ref}`).trim() } });
      } catch {
        return notFound();
      }
    }],
    ["GET", /^\/git\/commits\/(?<sha>[^/]+)$/, ({ sha }, { fullName }) => {
      // A commit git does not know is GitHub's 404.
      try {
        world.git(fullName, "cat-file", "-e", `${sha}^{commit}`);
      } catch {
        return notFound();
      }
      const parents = world.git(fullName, "rev-list", "--parents", "-n", "1", sha!).trim().split(" ").slice(1);
      return json({ sha, tree: { sha: world.git(fullName, "rev-parse", `${sha}^{tree}`).trim() }, parents: parents.map((p) => ({ sha: p })) });
    }],
    // A tree: by a sha with `recursive`, its blobs only (`-z`); else every entry, trees included (409 when empty).
    ["GET", /^\/git\/trees\/(?<ref>.+)$/, ({ ref }, { fullName, url }) => {
      if (url.searchParams.get("recursive") && /^[0-9a-f]+$/.test(ref!)) {
        const tree = world
          .git(fullName, "ls-tree", "-r", "-z", ref!)
          .split("\0")
          .filter(Boolean)
          .map((line) => {
            const [meta, path] = line.split("\t") as [string, string];
            const [mode, type, sha] = meta.split(" ") as [string, string, string];
            return { path, mode, type, sha };
          });
        return json({ sha: ref, tree, truncated: false });
      }
      if (branchesOf(fullName).length === 0) return emptyRepository();
      const entries = world
        .git(fullName, "ls-tree", "-r", "-t", ref!)
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [meta, entryPath] = line.split("\t");
          return { path: entryPath, type: meta!.split(" ")[1], mode: meta!.split(" ")[0], sha: meta!.split(" ")[2] };
        });
      return json({ sha: ref, truncated: false, tree: entries });
    }],
    ["GET", /^\/compare\/(?<base>.+)\.\.\.(?<head>.+)$/, ({ base: from, head }, { fullName }) => {
      // Shas or refs (`main...sync/main`); one git does not know is GitHub's 404.
      try {
        const base = world.git(fullName, "merge-base", from!, head!).trim();
        const files = world
          .git(fullName, "diff", "--name-only", "--no-renames", base, head!)
          .split("\n")
          .filter(Boolean)
          .map((filename) => ({ filename, status: "modified" }));
        const ahead_by = Number(world.git(fullName, "rev-list", "--count", `${from}..${head}`).trim());
        const behind_by = Number(world.git(fullName, "rev-list", "--count", `${head}..${from}`).trim());
        const status = ahead_by === 0 && behind_by === 0 ? "identical" : ahead_by === 0 ? "behind" : behind_by === 0 ? "ahead" : "diverged";
        return json({ status, ahead_by, behind_by, files });
      } catch {
        return undefined;
      }
    }],
    ["GET", "/pulls", (_, { fullName, url }) => {
      const q = url.searchParams;
      const head = q.get("head")?.replace(/^[^:]+:/, "");
      const pulls = (world.pulls.get(fullName) ?? []).filter(
        (p) =>
          (q.get("state") ?? "open") === (q.get("state") === "all" ? q.get("state") : p.state) &&
          (!head || p.head.ref === head) &&
          (!q.get("base") || p.base.ref === q.get("base")),
      );
      return json(pulls);
    }],
    ["GET", /^\/pulls\/(?<number>\d+)$/, ({ number }, { fullName }) => {
      const pull = (world.pulls.get(fullName) ?? []).find((p) => p.number === Number(number));
      return pull ? json(pull) : undefined;
    }],
    // The writes. The repository's own PATCH (its default branch, archived or not) is the only one an archived repository takes.
    ["PATCH", "", (_, { org, name, fullName, req }) => {
      const { default_branch, archived } = bodyOf<{ default_branch?: string; archived?: boolean }>(req);
      if (default_branch) world.git(fullName, "symbolic-ref", "HEAD", `refs/heads/${default_branch}`);
      if (archived === true) world.archived.add(fullName);
      if (archived === false) world.archived.delete(fullName);
      return json(repoJson(org, name));
    }],
    ["DELETE", /^\/rulesets\/(?<id>\d+)$/, ({ id }, { fullName }) => {
      world.rulesets.set(fullName, (world.rulesets.get(fullName) ?? []).filter((r) => r.id !== Number(id)));
      return noContent();
    }],
    ["POST", "/git/blobs", (_, { fullName, req }) => {
      const { content, encoding } = bodyOf<{ content: string; encoding: string }>(req);
      return json({ sha: writeBlob(fullName, Buffer.from(content, encoding === "base64" ? "base64" : "utf8")) }, 201);
    }],
    ["POST", "/git/trees", (_, { fullName, req }) => {
      const { base_tree, tree } = bodyOf<{ base_tree?: string; tree: { path: string; sha: string | null }[] }>(req);
      return json({ sha: buildTree(fullName, base_tree ?? null, tree) }, 201);
    }],
    ["POST", "/git/commits", (_, { fullName, req }) => {
      const request = bodyOf(req);
      world.apiCommits.push({ repo: fullName, body: request });
      const { tree, parents, message } = request as { tree: string; parents: string[]; message: string };
      // As GitHub signs one made by the App with no identity given (#917): the App's author, GitHub's committer.
      const app = { name: world.botLogin, email: `${APP_ID}+${world.botLogin}@users.noreply.github.com` };
      return json({ sha: commitTree(fullName, tree, parents, message, app, GITHUB_COMMITTER) }, 201);
    }],
    ["DELETE", /^\/git\/refs\/(?<ref>.+)$/, ({ ref }, { fullName }) => {
      try {
        world.git(fullName, "rev-parse", "--verify", "--quiet", `refs/${ref}`);
      } catch {
        return json({ message: "Reference does not exist" }, 422);
      }
      world.git(fullName, "update-ref", "-d", `refs/${ref}`);
      return noContent();
    }],
    ["POST", "/git/refs", (_, { fullName, req }) => {
      const { ref, sha } = bodyOf<{ ref: string; sha: string }>(req);
      try {
        world.git(fullName, "update-ref", ref, sha, "");
      } catch {
        return json({ message: "Reference already exists" }, 422);
      }
      return json({ ref, object: { sha } }, 201);
    }],
    ["PATCH", /^\/git\/refs\/heads\/(?<branch>.+)$/, ({ branch }, { org, fullName, req }) => {
      const { sha, force } = bodyOf<{ sha: string; force?: boolean }>(req);
      const current = world.git(fullName, "rev-parse", `refs/heads/${branch}`).trim();
      try {
        if (!force || world.linearOrgs.has(org)) world.git(fullName, "merge-base", "--is-ancestor", current, sha);
      } catch {
        return json({ message: force ? "Repository rule violations found\n\nCannot force-push to this branch" : "Update is not a fast forward" }, 422);
      }
      world.git(fullName, "update-ref", `refs/heads/${branch}`, sha);
      return json({ ref: `refs/heads/${branch}`, object: { sha } });
    }],
    ["POST", "/pulls", (_, { fullName, req }) => {
      const { title, body: text, head, base } = bodyOf<{ title: string; body: string; head: string; base: string }>(req);
      const pulls = world.pulls.get(fullName) ?? [];
      world.pulls.set(fullName, pulls);
      const pull: FakePull = {
        number: nextPull++,
        title,
        body: text,
        state: "open",
        merged: false,
        head: { ref: head },
        base: { ref: base },
        user: { login: world.botLogin },
      };
      pulls.push(pull);
      return json(pull, 201);
    }],
    ["POST", /^\/issues\/(?<number>\d+)\/comments$/, ({ number: n }, { fullName, req }) => {
      const number = Number(n);
      if (!(world.pulls.get(fullName) ?? []).some((p) => p.number === number)) return notFound();
      const threads = world.comments.get(fullName) ?? new Map<number, string[]>();
      world.comments.set(fullName, threads);
      threads.set(number, [...(threads.get(number) ?? []), bodyOf<{ body: string }>(req).body]);
      return json({ id: threads.size }, 201);
    }],
    ["POST", "/rulesets", (_, { fullName, req }) => {
      if (world.freePlan) return planRefusal();
      const ruleset = { id: nextRuleset++, name: bodyOf<{ name: string }>(req).name };
      world.rulesets.set(fullName, [...(world.rulesets.get(fullName) ?? []), ruleset]);
      return json(ruleset, 201);
    }],
    ["PUT", /^\/collaborators\/(?<login>[^/]+)$/, ({ login }, { fullName, req }) => {
      if (world.uninvitable.has(login!)) return json({ message: "Resource not accessible by integration" }, 403);
      const seats = world.collaborators.get(fullName) ?? new Map<string, string>();
      world.collaborators.set(fullName, seats);
      const invited = seats.has(login!);
      seats.set(login!, bodyOf<{ permission: string }>(req).permission);
      const pending = world.invitations.get(fullName) ?? new Map<number, string>();
      world.invitations.set(fullName, pending);
      // As GitHub: an invitee still pending is answered their invitation again (201), a collaborator 204.
      const outstanding = [...pending].find(([, who]) => who === login);
      if (outstanding) return json({ id: outstanding[0], invitee: { login } }, 201);
      if (invited) return noContent();
      const id = nextInvitation++;
      pending.set(id, login!);
      return json({ id, invitee: { login } }, 201);
    }],
    // A collaborator removed (GitHub: a pending invitation is not one, 404), or an invitation cancelled.
    ["DELETE", /^\/collaborators\/(?<login>[^/]+)$/, ({ login }, { fullName }) => {
      if (world.unrevokable.has(fullName)) return json({ message: "Must have admin rights to Repository." }, 403);
      if (inviteesOf(fullName).includes(login!) || !world.collaborators.get(fullName)?.delete(login!)) return notFound();
      return noContent();
    }],
    // An invitation's permission changed (GitHub's words: `read`, `write`…), kept as the seat it would give.
    ["PATCH", /^\/invitations\/(?<id>\d+)$/, ({ id }, { fullName, req }) => {
      const login = world.invitations.get(fullName)?.get(Number(id));
      if (login === undefined) return notFound();
      const { permissions } = bodyOf<{ permissions: string }>(req);
      world.collaborators.get(fullName)?.set(login, permissions === "write" ? "push" : permissions === "read" ? "pull" : permissions);
      return json({ id: Number(id), permissions, invitee: { login } });
    }],
    ["DELETE", /^\/invitations\/(?<id>\d+)$/, ({ id }, { fullName }) => {
      const pending = world.invitations.get(fullName);
      const login = pending?.get(Number(id));
      if (login === undefined) return notFound();
      pending!.delete(Number(id));
      world.expiredInvitations.delete(Number(id));
      world.collaborators.get(fullName)?.delete(login);
      return noContent();
    }],
  ];

  /** `codeload`'s tarball, as GitHub serves it: only with the token the redirect handed out; the top directory carries the owner, the name and the sha. */
  const codeload = (url: URL) => {
    const m = /^\/([^/]+)\/([^/]+)\/legacy\.tar\.gz\/([0-9a-f]+)$/.exec(url.pathname);
    if (!m) return undefined;
    const fullName = `${m[1]}/${m[2]}`;
    if (url.searchParams.get("token") !== CODELOAD_TOKEN || !world.exists(fullName)) return notFound();
    const prefix = `${m[1]}-${m[2]}-${m[3]!.slice(0, 7)}/`;
    const tar = execFileSync("git", ["--git-dir", pathOf(fullName), "archive", "--format=tar", `--prefix=${prefix}`, m[3]!]);
    const padding = world.oversized.get(fullName);
    const body = padding === undefined ? gzipSync(tar) : Buffer.concat([gzipSync(tar), randomBytes(padding)]);
    return new Response(body, { status: 200, headers: { "content-type": "application/x-gzip" } });
  };

  const world: RepoWorld = {
    dir,
    orgIds: {},
    ids: new Map(),
    foreignOwner: new Set(),
    publicRepos: new Set(),
    refusePushes: false,
    stallPushes: false,
    freePlan: false,
    linearOrgs: new Set(),
    rulesets: new Map(),
    archived: new Set(),
    collaborators: new Map(),
    uninvitable: new Set(),
    invitations: new Map(),
    expiredInvitations: new Set(),
    accountIdOf: () => 0,
    unrevokable: new Set(),
    pulls: new Map(),
    comments: new Map(),
    botLogin: "quiz-test[bot]",
    apiCommits: [],
    oversized: new Map(),
    release(ok) {
      writeFileSync(join(dir, "release"), ok ? "0" : "1");
    },
    source(org, name, branches, commits = 1) {
      const fullName = `${org}/${name}`;
      init(fullName);
      const work = mkdtempSync(join(tmpdir(), "quiz-source-"));
      try {
        for (const [branch, files] of Object.entries(branches)) {
          const tree = join(work, branch);
          sh("init", "-q", "-b", branch, tree);
          for (let c = 0; c < commits; c++) {
            for (const [path, content] of Object.entries(files)) {
              mkdirSync(dirname(join(tree, path)), { recursive: true });
              writeFileSync(join(tree, path), `${content}${c === 0 ? "" : ` v${c}`}`);
            }
            sh("-C", tree, "add", "-A");
            sh("-C", tree, "-c", "user.name=t", "-c", "user.email=t@x", "-c", "commit.gpgsign=false", "commit", "-q", "-m", `c${c}`);
          }
          sh("-C", tree, "push", "-q", pathOf(fullName), `${branch}:${branch}`);
        }
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
    empty(org, name) {
      init(`${org}/${name}`);
    },
    allowPushes() {
      for (const hook of refusing.splice(0)) rmSync(hook, { force: true });
      rmSync(join(dir, "release"), { force: true });
      world.refusePushes = false;
      world.stallPushes = false;
    },
    exists: (fullName) => existsSync(pathOf(fullName)),
    git: (fullName, ...args) => sh("--git-dir", pathOf(fullName), ...args),
    commit(fullName, branch, files, as = {}) {
      const head = world.git(fullName, "rev-parse", `refs/heads/${branch}`).trim();
      const entries = Object.entries(files).map(([path, content]) => ({
        path,
        sha: content === null ? null : writeBlob(fullName, Buffer.from(content)),
      }));
      const sha = commitTree(fullName, buildTree(fullName, head, entries), [head], as.message ?? "work", as.author, as.committer);
      world.git(fullName, "update-ref", `refs/heads/${branch}`, sha);
      return sha;
    },
    read(fullName, ref, path) {
      const sha = blobOf(fullName, ref, path);
      return sha ? world.git(fullName, "cat-file", "blob", sha) : null;
    },
    remove: () => rmSync(dir, { recursive: true, force: true }),
    route: (url, req) => {
      if (url.host === CODELOAD_HOST) return codeload(url);
      if (url.host !== "api.github.com") return undefined;
      const path = decodeURIComponent(url.pathname);
      const repo = /^\/repos\/(?<org>[^/]+)\/(?<name>[^/]+)(?<rest>\/.*)?$/.exec(path)?.groups;
      if (!repo) return dispatch(apiEndpoints, req.method, path, { url, req });
      const { org, name, rest = "" } = repo;
      const fullName = `${org}/${name}`;
      if (!world.exists(fullName)) return undefined;
      // An archived repository takes no write but its un-archiving (GitHub's 403).
      if (req.method !== "GET" && !(req.method === "PATCH" && rest === "") && world.archived.has(fullName)) {
        return json({ message: "Repository was archived so is read-only." }, 403);
      }
      return dispatch(repoEndpoints, req.method, rest, { url, req, org: org!, name: name!, fullName });
    },
  };
  return world;
}
