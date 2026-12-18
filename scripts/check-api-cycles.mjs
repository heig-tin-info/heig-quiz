// Compare static runtime edges with the PR base. An existing cycle can
// shrink without maintaining a second, hand-edited list of exceptions.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";

const base = process.argv[2];
if (!base) throw new Error("Pass the base commit, e.g. origin/main");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim().split("\n");
const source = (path) => path.endsWith(".ts") && !/(?:\.test|\.d)\.ts$|\/test\/|\/(?:groupTesting|testing)\.ts$/.test(path);

function imports(path, content) {
  const file = ts.createSourceFile(path, content, ts.ScriptTarget.Latest);
  const edges = [];
  for (const node of file.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue;
    const spec = node.moduleSpecifier?.text;
    if (!spec?.startsWith(".")) continue;
    const clause = node.importClause ?? node;
    // verbatimModuleSyntax preserves the module load for inline type
    // specifiers (import { type X }), even when the binding list empties.
    if (clause.isTypeOnly) continue;
    edges.push(join(dirname(path), spec.replace(/\.js$/, ".ts")));
  }
  return edges;
}

function cyclicEdges(graph) {
  const cycles = new Set();
  for (const [from, targets] of graph) {
    for (const to of targets) {
      const seen = new Set();
      function reachesStart(file) {
        if (file === from) return true;
        if (seen.has(file)) return false;
        seen.add(file);
        return graph.get(file)?.some(reachesStart);
      }
      if (reachesStart(to)) cycles.add(`${from} -> ${to}`);
    }
  }
  return cycles;
}

const root = "apps/api/src";
const current = new Map(git("ls-files", "--", root).filter(source).map((path) =>
  [path, imports(path, readFileSync(path, "utf8"))]));
const previous = new Map(current);
for (const line of git("diff", "--name-status", "--no-renames", base, "--", root)) {
  const [status, path] = line.split("\t");
  if (!path || !source(path)) continue;
  if (status === "A") previous.delete(path);
  else previous.set(path, imports(path, git("show", `${base}:${path}`).join("\n")));
}
const before = cyclicEdges(previous);
const after = cyclicEdges(current);
console.log(`API edges on cycles: ${before.size} -> ${after.size}`);
for (const edge of after.difference(before)) {
  console.error("New cyclic dependency:", edge);
  process.exitCode = 1;
}
