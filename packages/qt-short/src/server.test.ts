/** The contract surface of `shortServer`. */
import { readFileSync } from "node:fs";
import { buildClock } from "@quiz/domain/regex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toCanonical } from "./canonical.js";
import { config, SECRET_CONFIG } from "./test/fixtures.js";
import { emptyShortDraft, ShortConfigSchema } from "./schema.js";
import { acceptedAnswers, expectedAnswers, migrateShortV1, shortServer } from "./server.js";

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
  it("defaults an item to one point and is never shuffleable", () => {
    expect(shortServer.defaultPoints(config())).toBe(1);
    expect(shortServer.shuffleable(config())).toBe(false);
  });

  it("renders the key for the teacher, one line per matcher", () => {
    expect(shortServer.toSolution(SECRET_CONFIG, { seed: 1, itemId: "i", shuffle: false })).toEqual({
      expected: expectedAnswers(SECRET_CONFIG),
    });
    expect(expectedAnswers(SECRET_CONFIG)).toContain("4 ± 0.5 bytes");
  });

  it("keeps an llm matcher's rubric out of a student's key (ADR-037)", () => {
    const view = { seed: 1, itemId: "i", shuffle: false };
    const rubric = "RUBRIC-SECRET names the endianness";
    const mixed = config({
      matchers: [
        { kind: "exact", value: "0x1004", points: 1 },
        { kind: "llm", rubric, points: 1 },
      ],
    });
    expect(shortServer.toSolution(mixed, view).expected).toContain(rubric);
    expect(shortServer.studentSolution!(shortServer.toSolution(mixed, view), mixed)).toEqual({
      expected: ["0x1004"],
    });
    const llmOnly = config({ matchers: [{ kind: "llm", rubric, points: 1 }] });
    expect(shortServer.studentSolution!(shortServer.toSolution(llmOnly, view), llmOnly)).toEqual({ expected: [] });
    // Every other matcher reaches the student as the teacher reads it.
    const teacher = shortServer.toSolution(SECRET_CONFIG, view).expected;
    expect(shortServer.studentSolution!(shortServer.toSolution(SECRET_CONFIG, view), SECRET_CONFIG)).toEqual({
      expected: teacher.filter((line) => line !== "Newton and his three laws"),
    });
    expect(teacher).toHaveLength(6);
  });

  it("never lists a rule worth 0 as an accepted answer to a student; the staff key keeps every rule, bare", () => {
    const view = { seed: 1, itemId: "i", shuffle: false };
    // 50 is a known wrong answer, recognised to mark it 0; 24 earns half.
    const known = config({
      kind: "number",
      matchers: [
        { kind: "number", value: 50, tolerance: 0.001, toleranceMode: "abs", unitRequired: false, points: 0 },
        { kind: "number", value: 25, tolerance: 0.001, toleranceMode: "abs", unitRequired: false, points: 1 },
        { kind: "number", value: 24, tolerance: 0.001, toleranceMode: "abs", unitRequired: false, points: 0.5 },
      ],
    });
    // The staff key is hashed into a drill card's key fingerprint (keyHashOf,
    // ADR-041 §7): a share or any other wording added here would reset every
    // card on a static question whose key did not change.
    const staff = shortServer.toSolution(known, view);
    expect(staff).toEqual({ expected: ["50 ± 0.001", "25 ± 0.001", "24 ± 0.001"] });
    expect(shortServer.studentSolution!(staff, known)).toEqual({ expected: ["25 ± 0.001", "24 ± 0.001"] });
    expect(acceptedAnswers(known)).toEqual(["25 ± 0.001", "24 ± 0.001"]);
  });

  it("never tells a student which rule matched, whatever the policy", () => {
    const details = { matchedIndex: 1, matchedKind: "number", normalized: "50", fraction: 0 };
    for (const showKey of [false, true]) {
      expect(shortServer.studentDetails!(details, { showKey, showHiddenCaseNames: false })).toEqual({ normalized: "50", fraction: 0 });
    }
  });

  it("refuses an llm matcher at publication, one issue per matcher", () => {
    expect(shortServer.publicationIssues!(config())).toEqual([]);
    const issues = shortServer.publicationIssues!(SECRET_CONFIG);
    expect(issues).toEqual([{ path: ["matchers", 5], message: "short.llm_not_available" }]);
  });

  it("refuses a pattern RE2 refuses at publication, on the matcher that carries it (ADR-099)", () => {
    const issues = (pattern: string, flags = "i") =>
      shortServer.publicationIssues!(
        ShortConfigSchema.parse(config({ matchers: [{ kind: "exact", value: "a", points: 1 }, { kind: "regex", pattern, flags, points: 1 }] })),
      );
    expect(issues("a(")).toEqual([{ path: ["matchers", 1, "pattern"], message: "regex.invalid" }]);
    expect(issues("(a)\\1")).toEqual([{ path: ["matchers", 1, "pattern"], message: "regex.unsupported" }]);
    expect(issues("a(?!b)")).toEqual([{ path: ["matchers", 1, "pattern"], message: "regex.unsupported" }]);
    expect(issues("(?:.?){999}")).toEqual([{ path: ["matchers", 1, "pattern"], message: "regex.too_complex" }]);
    expect(issues("a", "ii")).toEqual([{ path: ["matchers", 1, "pattern"], message: "regex.invalid_flags" }]);
    expect(issues("galil[ée]e")).toEqual([]);
  });

  it("refuses matchers that together would cost too much to build, building none (ADR-099)", () => {
    const costly = Array.from({ length: 20 }, (_, i) => ({
      kind: "regex" as const,
      pattern: `${"\\p{Ll}".repeat(10)}${i}`,
      flags: "i",
      points: 1,
    }));
    expect(shortServer.publicationIssues!(ShortConfigSchema.parse(config({ matchers: costly })))).toEqual([
      { path: ["matchers"], message: "regex.config_too_complex" },
    ]);
  });

  it("refuses a [[…]] reference left in a number key, where nothing will replace it (ADR-056 §4)", () => {
    const template = ShortConfigSchema.parse(
      config({
        kind: "number",
        matchers: [{ kind: "number", value: "[[t]]", tolerance: "[[d]]", toleranceMode: "abs", unitRequired: false, points: 1 }],
      }),
    );
    expect(shortServer.publicationIssues!(template)).toEqual([
      { path: ["matchers", 0, "value"], message: "short.unresolved_reference" },
      { path: ["matchers", 0, "tolerance"], message: "short.unresolved_reference" },
    ]);
    expect(expectedAnswers(template)).toEqual(["[[t]] ± [[d]]"]);
  });

  it("refuses a computed text key in a parameterized template (ADR-056 §10)", () => {
    const issues = shortServer.parameterIssues!({
      matchers: [
        { kind: "number", value: "[[t]]" },
        { kind: "exact", value: "[[t]] m" },
        { kind: "regex", pattern: "[[a]]+" },
        { kind: "exact", value: "plain" },
        null,
      ],
    }, []);
    expect(issues).toEqual([
      { path: ["matchers", 1], message: "short.computed_text_key" },
      { path: ["matchers", 2], message: "short.computed_text_key" },
    ]);
    expect(shortServer.parameterIssues!(null, [])).toEqual([]);
  });

  describe("a tolerance below half the step of the key's format (ADR-056 §6)", () => {
    const number = (tolerance: unknown, toleranceMode = "abs", value = "[[t]]") => ({
      matchers: [{ kind: "number", value, tolerance, toleranceMode }],
    });
    const sample = (format: string, ...t: number[]) => ({
      formats: { t: format, d: "" },
      values: t.map((v) => ({ t: v, d: 0.001 })),
    });
    const refused = [{ path: ["matchers", 0, "tolerance"], message: "short.tolerance_below_format" }];

    it("compares an absolute tolerance with half the step", () => {
      expect(shortServer.sampleIssues!(number(0), sample(".2", 4.52))).toEqual(refused);
      expect(shortServer.sampleIssues!(number(0.004), sample(".2", 4.52))).toEqual(refused);
      expect(shortServer.sampleIssues!(number(0.005), sample(".2", 4.52))).toEqual([]);
      expect(shortServer.sampleIssues!(number("0.5"), sample("int", 12))).toEqual([]);
      expect(shortServer.sampleIssues!(number(undefined), sample("int", 12))).toEqual(refused);
    });

    it("turns a relative tolerance into its margin at the smallest drawn key", () => {
      // 1 % of 0.62 is 0.0062 ≥ 0.005, but 1 % of 0.31 is not.
      expect(shortServer.sampleIssues!(number(0.01, "rel"), sample(".2", 0.62, 4.52))).toEqual([]);
      expect(shortServer.sampleIssues!(number(0.01, "rel"), sample(".2", 4.52, 0.31))).toEqual(refused);
      // 3 significant figures of 981 step by 1: 0.1 % (0.981) covers it.
      expect(shortServer.sampleIssues!(number(0.001, "rel"), sample("3s", 981, 9.81))).toEqual([]);
    });

    it("reads a tolerance that names a variable in each draw", () => {
      expect(shortServer.sampleIssues!(number("[[d]]"), sample(".2", 4.52))).toEqual(refused);
    });

    it("leaves alone a key without a format, an expression key and a computed tolerance", () => {
      expect(shortServer.sampleIssues!(number(0), sample("", 4.52))).toEqual([]);
      expect(shortServer.sampleIssues!(number(0, "abs", "[[2*t]]"), sample(".2", 4.52))).toEqual([]);
      expect(shortServer.sampleIssues!(number("[[d/10]]"), sample(".2", 4.52))).toEqual([]);
      expect(shortServer.sampleIssues!(null, sample(".2", 4.52))).toEqual([]);
    });
  });

  it("raises a v2 config unchanged, but for its stamp", () => {
    const v2 = { ...config(), configVersion: 2 };
    expect(shortServer.migrate(v2, 2)).toEqual(config());
    expect(shortServer.migrate("junk", 2)).toBe("junk");
  });

  it("indexes the prompt and the expected answers for the teacher's search", () => {
    const text = shortServer.searchText(SECRET_CONFIG);
    expect(text).toContain("32-bit");
    expect(text).toContain("0x1004");
  });
});

/**
 * The v1 -> v2 move: the three text flags leave the matchers and the two
 * prefilters are read off the FIRST exact matcher.
 */
describe("migrate v1 -> v2", () => {
  const v1 = (matchers: unknown[], over: Record<string, unknown> = {}) => ({
    configVersion: 1,
    prompt: "Give the directive.",
    kind: "text",
    matchers,
    ...over,
  });

  it("lifts the flags of the first exact matcher onto the question", () => {
    const out = migrateShortV1(
      v1([{ kind: "exact", value: "Newton", caseSensitive: true, trim: false, collapseSpaces: true }]),
    );
    expect(out.configVersion).toBe(3);
    expect(out.prefilters).toEqual({ trim: false, lowercase: false });
    expect(out.matchers).toEqual([{ kind: "exact", value: "Newton" }]);
    expect(ShortConfigSchema.safeParse(out).success).toBe(true);
  });

  it("defaults both prefilters to on when nothing says otherwise", () => {
    const out = migrateShortV1(v1([{ kind: "exact", value: "const" }]));
    expect(out.prefilters).toEqual({ trim: true, lowercase: true });
    expect(out.constraints).toEqual({ minLength: 0, maxLength: 255, integer: false });
  });

  it("reads the FIRST exact matcher and strips the flags off every one", () => {
    const out = migrateShortV1(
      v1([
        { kind: "regex", pattern: "a+", flags: "i" },
        { kind: "exact", value: "a", caseSensitive: true },
        { kind: "exact", value: "b", caseSensitive: false, trim: true, collapseSpaces: false },
      ]),
    );
    expect(out.prefilters).toEqual({ trim: true, lowercase: false });
    expect(out.matchers).toEqual([
      { kind: "regex", pattern: "a+", flags: "i" },
      { kind: "exact", value: "a" },
      { kind: "exact", value: "b" },
    ]);
  });

  it("keeps a question with no exact matcher on the defaults", () => {
    const out = migrateShortV1(
      v1([{ kind: "number", value: 5, tolerance: 0 }], { kind: "number", placeholder: "octets" }),
    );
    expect(out.prefilters).toEqual({ trim: true, lowercase: true });
    expect(out.kind).toBe("number");
    expect(out.placeholder).toBe("octets");
    expect(ShortConfigSchema.safeParse(out).success).toBe(true);
  });

  it("is what the type exposes as its migration", () => {
    const source = v1([{ kind: "exact", value: "const", caseSensitive: true }]);
    expect(shortServer.migrate(source, 1)).toEqual(migrateShortV1(source));
  });

  it("migrates an invalid v1 draft without throwing (D16)", () => {
    const out = migrateShortV1({ configVersion: 1, prompt: "", matchers: [] });
    expect(out.configVersion).toBe(3);
    expect(ShortConfigSchema.safeParse(out).success).toBe(false);
  });
});

describe("the canonical mapping", () => {
  it("round-trips every matcher kind", () => {
    expect(ShortConfigSchema.parse(toCanonical(SECRET_CONFIG))).toEqual(SECRET_CONFIG);
  });

  it("writes the constraints and the prefilters only when they left their default", () => {
    expect(toCanonical(SECRET_CONFIG)).toMatchObject({
      constraints: { min: 1, max: 100, integer: true },
      prefilters: { lowercase: false },
    });
    expect(toCanonical(config())).not.toHaveProperty("constraints");
    expect(toCanonical(config())).not.toHaveProperty("prefilters");
  });

  it("omits the defaults", () => {
    expect(toCanonical(emptyShortDraft())).toEqual({
      configVersion: 3,
      prompt: "",
      matchers: [{ kind: "exact", value: "" }],
    });
  });

  it("is what the type exposes to the exporter", () => {
    expect(shortServer.toCanonical?.(SECRET_CONFIG)).toEqual(toCanonical(SECRET_CONFIG));
    expect(shortServer.configSchema.parse(toCanonical(SECRET_CONFIG))).toEqual(SECRET_CONFIG);
  });
});

describe("summarizeAnswer — the glyph of the live grid (F-DASH-02)", () => {
  const summarize = (text: string) => shortServer.summarizeAnswer!(config(), { text });

  it("is what the student typed", () => {
    expect(summarize("malloc")).toBe("malloc");
  });

  it("collapses the whitespace, so a pasted newline cannot break the row", () => {
    expect(summarize("  int\n  main ")).toBe("int main");
  });

  it("is empty for an empty field, and says nothing about the verdict", () => {
    expect(summarize("   ")).toBe("");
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
  it("counts the text typed, trimmed, and a legacy bare string alike", () => {
    const stats = shortServer.aggregate!({
      answers: [{ text: " Galilee " }, "Galilee", { text: "" }, { selected: [1] }],
      details: [],
    });
    expect(stats).toEqual({
      distribution: [
        { key: "Galilee", count: 2 },
        { key: "", count: 1 },
      ],
    });
  });
});
