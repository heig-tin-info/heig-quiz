/** The contract surface of `clozeServer`. */
import { readFileSync } from "node:fs";
import type { ParameterText } from "@quiz/core/server";
import { testGradeContext } from "@quiz/core/testing";
import { CLOZE_MAX_LABEL_GROUPS } from "@quiz/domain/cloze";
import { buildClock } from "@quiz/domain/regex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toCanonical } from "./canonical.js";
import { config, SECRET_CONFIG } from "./test/fixtures.js";
import { CLOZE_CONFIG_VERSION, ClozeConfigSchema, emptyClozeDraft } from "./schema.js";
import { clozeServer, hasSelectBlank } from "./server.js";

/*
 * Coverage (CI's Coverage job) slows a build some twentyfold, and a cold first
 * build then passes the measured guard of `@quiz/domain/regex`, which adds
 * `regex.too_complex` to a pattern accepted, or refused, on its text. Its
 * clock is stopped for this file, as in `regex.test.ts`: the refusals
 * asserted here are read on the text, and the guard is tested there.
 */
const realNow = buildClock.now;
beforeAll(() => {
  buildClock.now = () => 0;
});
afterAll(() => {
  buildClock.now = realNow;
});

describe("the contract", () => {
  /*
   * v1 → v2 is the identity plus the version stamp: the two shapes are the
   * same (schema.ts says why the number moved anyway).
   */
  it("migrates a v1 config by stamping the version, changing nothing else", () => {
    const v1 = { configVersion: 1, text: "{{a}}", caseSensitive: false, shuffleOptions: true };
    const migrated = clozeServer.migrate(v1, 1);
    expect(migrated).toEqual({ ...v1, configVersion: CLOZE_CONFIG_VERSION });
    expect(ClozeConfigSchema.safeParse(migrated).success).toBe(true);
  });

  it("defaults to one point per blank", () => {
    expect(clozeServer.defaultPoints(config("{{a}} {{b}} {{c}}"))).toBe(3);
    expect(clozeServer.defaultPoints(emptyClozeDraft())).toBe(1);
  });

  it("is shuffleable only when a dropdown is there to shuffle", () => {
    expect(clozeServer.shuffleable(config("{{=a|b}}"))).toBe(true);
    expect(clozeServer.shuffleable(config("{{a}}"))).toBe(false);
    expect(clozeServer.shuffleable(config("{{=a|b}}", { shuffleOptions: false }))).toBe(false);
    expect(hasSelectBlank(SECRET_CONFIG)).toBe(true);
  });

  it("renders the key blank by blank for the feedback path", () => {
    const solution = clozeServer.toSolution(SECRET_CONFIG, { seed: 1, itemId: "i", shuffle: true });
    expect(solution.blanks[0]).toEqual({ index: 0, expected: "Newton | newton" });
    expect(solution.blanks[4]).toEqual({ index: 4, expected: "/^N$/" });
    // A dropdown lists the CORRECT labels, and only those.
    expect(solution.blanks.at(-1)).toEqual({ index: 5, expected: "NEWTON-MARKER" });
  });

  it("indexes the authoring text, which holds every answer a cloze has", () => {
    const indexed = clozeServer.searchText(SECRET_CONFIG);
    expect(indexed).toContain(SECRET_CONFIG.text);
    expect(indexed).toContain("pascal");
  });
});

/**
 * Milliseconds a call takes, the best of three. The bounds below must also
 * hold under coverage (CI's coverage job runs this package with it, some
 * twenty times slower): the refusals are read on the text and stay fast.
 */
function elapsed(call: () => unknown): number {
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const start = performance.now();
    call();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/** `count` regex blanks of `pattern`, each unseen by the cache of compiled patterns. */
let fresh = 0;
const blanks = (count: number, pattern: string) =>
  Array.from({ length: count }, () => `{{/(?:${pattern})(?:x${fresh++})?/i}}`).join(" ");

describe("regex blanks RE2 refuses (ADR-099)", () => {
  it("are refused at publication, one issue per blank", () => {
    const issues = clozeServer.publicationIssues!(
      config("{{/(a)\\1/}} {{/ok/}} {{/a(?=b)/i}} {{/(?:.?){999}/}} {{/a/g}} {{/([a-/}}"),
    );
    expect(issues.map((issue) => issue.message)).toEqual([
      "regex.unsupported",
      "regex.unsupported",
      "regex.too_complex",
      "regex.invalid_flags",
      "regex.invalid",
    ]);
    expect(issues.every((issue) => issue.path.join(".") === "text")).toBe(true);
    expect(clozeServer.publicationIssues!(config("{{/galil[ée]e/i}} {{Newton}}"))).toEqual([]);
  });

  it("compile nothing on a read, however many there are", () => {
    // Folding `[Ā-\u{10FFFF}]` under `i` took some 35 ms per copy when built.
    const text = blanks(300, "[Ā-\u{10FFFF}]");
    expect(elapsed(() => ClozeConfigSchema.safeParse({ configVersion: CLOZE_CONFIG_VERSION, text }))).toBeLessThan(50);
  });

  it("cost one question a bounded build: refused together past the budget, before any build", () => {
    // Each acceptable alone; built together, half a second on every draft save.
    // "Before any build" is counted, not timed: every build of the loop reads
    // the build clock, and a 10 ms bound flaked under Coverage (18 ms).
    const costly = config(blanks(50, "\\p{Ll}".repeat(10)));
    let reads = 0;
    buildClock.now = () => (reads++, 0);
    expect(clozeServer.publicationIssues!(costly)).toEqual([{ path: ["text"], message: "regex.config_too_complex" }]);
    buildClock.now = () => 0;
    expect(reads).toBe(0);
  });

  it("publish a question under the budget", () => {
    // With the clock stopped (top of the file) the estimate alone decides, so
    // the proof is the empty issue list; wall time is not asserted here (the
    // Coverage job slows builds twentyfold and made a 1 s bound flake).
    const under = config(`${blanks(5, "\\p{Ll}".repeat(10))} ${blanks(45, "(the )?[a-zà-ÿ]{2,30}")}`);
    expect(clozeServer.publicationIssues!(under)).toEqual([]);
  });

  it("hold no [[…]] reference in a parameterized question (ADR-056 §10)", () => {
    expect(clozeServer.parameterIssues!({ text: "{{/a[[h]]/i}} {{#[[h]]}}" }, [])).toEqual([
      { path: ["text"], message: "cloze.computed_regex_key" },
    ]);
    expect(clozeServer.parameterIssues!({ text: "{{/a+/i}} {{#[[h]]}}" }, [])).toEqual([]);
    expect(clozeServer.parameterIssues!(null, [])).toEqual([]);
  });
});

describe("a table row wider than its header", () => {
  // The `|` of the code span splits the row: three cells under a two-cell header.
  const text = '| Call | Output |\n| --- | --- |\n| `printf("%d|", n);` | {{/^3 *\\|$/}} |';

  it("is refused at publication, on the text", () => {
    expect(clozeServer.publicationIssues!(config(text))).toEqual([{ path: ["text"], message: "cloze.table_row_too_wide" }]);
    expect(clozeServer.publicationIssues!(config(text.replace("%d|", "%d\\|")))).toEqual([]);
  });

  it("still reads and plays: the schema is every read's, an already published version stays usable", () => {
    const parsed = ClozeConfigSchema.parse(config(text));
    expect(clozeServer.toStudent(parsed, { seed: 1, itemId: "i", shuffle: false }).blanks).toHaveLength(1);
  });
});

describe("the labels presentation (ADR-138)", () => {
  const messages = (text: string, presentation?: "labels" | "dropdown") =>
    clozeServer.publicationIssues!(config(text, presentation === undefined ? {} : { presentation })).map(
      (issue) => issue.message,
    );

  it("publishes a text whose dropdowns make distinct labels", () => {
    expect(messages("{{=ohm|farad}} {{ohm|=farad}} {{=Ω|F}} {{text}} {{#3}}", "labels")).toEqual([]);
  });

  it("needs a dropdown to make labels of", () => {
    expect(messages("{{text}} and {{#3}}", "labels")).toEqual(["cloze.labels_no_dropdown"]);
    expect(messages("{{text}} and {{#3}}", "dropdown")).toEqual([]);
    expect(messages("{{text}} and {{#3}}")).toEqual([]);
  });

  it("refuses two options of one blank with the same text", () => {
    expect(messages("{{=ohm|ohm|farad}}", "labels")).toEqual(["cloze.labels_duplicate_option"]);
    expect(messages("{{=ohm|ohm|farad}}")).toEqual([]);
  });

  it(`refuses more than ${CLOZE_MAX_LABEL_GROUPS} groups`, () => {
    const sets = (n: number) => Array.from({ length: n }, (_, i) => `{{=a${i}|b${i}}}`).join(" ");
    expect(messages(sets(CLOZE_MAX_LABEL_GROUPS), "labels")).toEqual([]);
    expect(messages(sets(CLOZE_MAX_LABEL_GROUPS + 1), "labels")).toEqual(["cloze.labels_too_many_groups"]);
    expect(messages(sets(CLOZE_MAX_LABEL_GROUPS + 1))).toEqual([]);
  });

  it("refuses a [[…]] reference in a dropdown option of a parameterized question", () => {
    const issues = (text: string, presentation?: string) =>
      clozeServer.parameterIssues!({ text, ...(presentation === undefined ? {} : { presentation }) }, []);
    expect(issues("{{=[[a]]|[[b]]}} {{#[[a]]}}", "labels")).toEqual([{ path: ["text"], message: "cloze.computed_label" }]);
    // A number blank stays parameterizable, and so does a dropdown shown as a dropdown.
    expect(issues("{{=a|b}} {{#[[a]]}}", "labels")).toEqual([]);
    expect(issues("{{=[[a]]|[[b]]}}")).toEqual([]);
    expect(issues("{{/x[[a]]/}} {{=[[a]]|b}}", "labels")).toEqual([
      { path: ["text"], message: "cloze.computed_regex_key" },
      { path: ["text"], message: "cloze.computed_label" },
    ]);
  });
});

describe("a text a [[…]] writes, in a parameterized question (#1174)", () => {
  const template = "Pick: [[w]] and {{#[[n]]}}";
  const site = { path: ["text"], offset: template.indexOf("[[w]]") };
  const row = (text: string, name = "w") => ({ text, path: ["variables", name], sites: [site] });
  const issues = (texts: ParameterText[], presentation?: "labels") =>
    clozeServer.parameterIssues!({ text: template, ...(presentation ? { presentation } : {}) }, texts);

  it("refuses a value that can change the blanks, on the row that holds it, in labels mode too", () => {
    expect(issues([row("ohm"), row("{{=a|a|b}}")])).toEqual([{ path: ["variables", "w"], message: "cloze.computed_blank" }]);
    expect(issues([row("{{=a|b}}")], "labels")).toEqual([{ path: ["variables", "w"], message: "cloze.computed_blank" }]);
  });

  it("names each row or field once", () => {
    const field = { text: "{{=x|y}}", path: ["text"], sites: [site] };
    expect(issues([field, { ...field, text: "{{z}}" }, row("{{a}}", "v")])).toEqual([
      { path: ["text"], message: "cloze.computed_blank" },
      { path: ["variables", "v"], message: "cloze.computed_blank" },
    ]);
  });

  it("refuses at every draw an instance whose blanks are not its template's", () => {
    const issue = [{ path: ["text"], message: "cloze.computed_blank" }];
    expect(clozeServer.instanceIssues!({ text: template }, { text: "Pick: ohm and {{#4}}" })).toEqual([]);
    expect(clozeServer.instanceIssues!({ text: "[[p]]{{#[[k]]}}" }, { text: "C:\\{{#42}}" })).toEqual(issue);
    expect(clozeServer.instanceIssues!({ text: template }, { text: "Pick: {{=a|b}} and {{#4}}" })).toEqual(issue);
  });
});

describe("the canonical mapping", () => {
  it("round-trips a full config", () => {
    const cfg = config("{{=a|b}} {{k}}", { caseSensitive: true, shuffleOptions: false });
    expect(ClozeConfigSchema.parse(toCanonical(cfg))).toEqual(cfg);
  });

  it("writes the presentation only when it is labels (ADR-138)", () => {
    const labels = config("{{=a|b}}", { presentation: "labels" });
    expect(toCanonical(labels)).toEqual({ configVersion: CLOZE_CONFIG_VERSION, text: "{{=a|b}}", presentation: "labels" });
    expect(ClozeConfigSchema.parse(toCanonical(labels))).toEqual(labels);
    expect(toCanonical(config("{{=a|b}}", { presentation: "dropdown" }))).not.toHaveProperty("presentation");
    expect(toCanonical(config("{{=a|b}}"))).not.toHaveProperty("presentation");
  });

  it("omits the defaults", () => {
    expect(toCanonical(emptyClozeDraft())).toEqual({
      configVersion: CLOZE_CONFIG_VERSION,
      text: "",
    });
  });

  it("is what the type exposes to the exporter", () => {
    expect(clozeServer.toCanonical?.(SECRET_CONFIG)).toEqual(toCanonical(SECRET_CONFIG));
    expect(clozeServer.configSchema.parse(toCanonical(SECRET_CONFIG))).toEqual(SECRET_CONFIG);
  });
});

describe("summarizeAnswer — the glyph of the live grid (F-DASH-02)", () => {
  const text = "Un {{int}} tient {{=32|64}} bits sur {{cette|la}} machine.";
  const summarize = (blanks: (string | null)[]) =>
    clozeServer.summarizeAnswer!(config(text), { blanks });

  it("joins the blanks in order", () => {
    expect(summarize(["int", "0", "cette"])).toBe("int · 32 · cette");
  });

  it("resolves a dropdown back to its label, never its stored index (D4)", () => {
    expect(summarize([null, "1", null])).toBe("— · 64 · —");
  });

  it("keeps an untouched blank as a dash, because the position is the point", () => {
    expect(summarize(["int", null, null])).toBe("int · — · —");
  });

  it("says nothing about whether any blank is right", () => {
    expect(summarize(["float", "0", "la"])).toBe("float · 32 · la");
  });
});

describe("the server entry point", () => {
  it("never reaches React", () => {
    for (const file of ["server.ts", "schema.ts", "grade.ts", "canonical.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source).not.toMatch(/from "react/);
      expect(source).not.toMatch(/@quiz\/core\/client/);
    }
  });
});

describe("aggregate (F-RES-03, audit B-15)", () => {
  it("counts each blank by its position and the text typed", () => {
    const stats = clozeServer.aggregate!({
      answers: [{ blanks: ["a", null] }, { blanks: ["a", "b"] }, { text: "stray" }],
      details: [],
    });
    expect(stats).toEqual({
      distribution: [
        { key: "0: a", label: "a", part: 0, count: 2 },
        { key: "1: ", label: "", part: 1, count: 1 },
        { key: "1: b", label: "b", part: 1, count: 1 },
      ],
    });
  });

  it("judges each blank by the verdict its grading recorded (ADR-033)", () => {
    const blank = (index: number, ok: boolean) => ({
      index,
      weight: 1,
      kind: "text",
      ok,
      given: null,
      expected: "x",
    });
    const stats = clozeServer.aggregate!({
      answers: [{ blanks: ["main", "exit"] }],
      details: [{ perBlank: [blank(0, true), blank(1, false)], earned: 1, total: 2, fraction: 0.5 }],
    });
    expect(stats.distribution).toEqual([
      { key: "0: main", label: "main", part: 0, correct: true, count: 1 },
      { key: "1: exit", label: "exit", part: 1, correct: false, count: 1 },
    ]);
  });
});

describe("acceptance (ADR-128)", () => {
  const accepting = config("Type {{=int|invalid|long}}, name {{count|n}}, size {{#4}}.");
  const acceptance = clozeServer.acceptance!;

  it("names the dropdown and the text blank given, never the number blank", () => {
    expect(acceptance.given(accepting, { blanks: ["1", "Total ", "4"] })).toEqual([
      { part: "b0", answer: "1", right: false },
      { part: "b1", answer: "total", right: false },
    ]);
    expect(acceptance.given(accepting, { blanks: ["0", "", null] })).toEqual([{ part: "b0", answer: "0", right: true }]);
  });

  it("reads an accepted answer back, and refuses what the question cannot hold", () => {
    expect(acceptance.label(accepting, "b0", "1")).toBe("invalid");
    expect(acceptance.label(accepting, "b0", "9")).toBeNull();
    expect(acceptance.label(accepting, "b2", "4")).toBeNull();
    expect(acceptance.label(accepting, "b7", "x")).toBeNull();
  });

  it("grades with the accepted answers of the context", () => {
    const answer = { blanks: ["1", "total", "4"] };
    const plain = clozeServer.grade(accepting, answer, testGradeContext(3));
    const accepted = clozeServer.grade(accepting, answer, {
      ...testGradeContext(3),
      accepted: [{ part: "b0", answer: "1" }],
    });
    if (plain instanceof Promise || accepted instanceof Promise) throw new Error("sync grade expected");
    if (plain.kind !== "graded" || accepted.kind !== "graded") throw new Error("graded expected");
    expect([plain.points, accepted.points]).toEqual([1, 2]);
    expect(accepted.details.perBlank[0]).toMatchObject({ ok: true, accepted: true });
  });
});
