import { describe, expect, it } from "vitest";

import {
  ASSIST_REFUSAL,
  ASSISTANT_PAGE_CHARS,
  assistantPage,
  ASSIST_TRUNCATED,
  assistResults,
  capToolResult,
  stubReply,
  stubResultsAnswer,
  wantsResults,
  type ResultsSource,
  assistIndex,
  assistScreen,
  assistSystem,
  buildCorpus,
  firstSentence,
  parsePage,
  readGuide,
  headingSlug,
  stubAnswer,
  visiblePages,
  type AssistSource,
} from "./assist.js";

const POOLS = `# Question pools

A pool is where your questions live. It belongs to you.

## The pools page

The **Pools** page lists [every pool](pools.md) you reach. Then more.

### Favourites

A star keeps a question at hand.

## Sharing a pool

Share it with a colleague.
`;

const POOL_HELP_EN = `# The questions of a pool

## Search and filters

The search field covers the internal name.
`;

const POOL_HELP_FR = `# Les questions d'une banque

## Recherche et filtres

Le champ de recherche porte sur le nom interne.
`;

const ADMIN = `# Administration

Only the administrator.

## Teacher grants

Grant the teacher role.
`;

const SOURCES: AssistSource[] = [
  { id: "help/pool", locale: "fr", text: POOL_HELP_FR },
  { id: "guide/pools", locale: "en", text: POOLS },
  { id: "help/pool", locale: "en", text: POOL_HELP_EN },
  { id: "guide/admin", locale: "en", text: ADMIN },
  // A translation without its English file is dropped.
  { id: "help/orphan", locale: "fr", text: "# Orphelin" },
];

const corpus = buildCorpus(SOURCES);

describe("parsePage", () => {
  it("splits the title, the introduction and the ## sections, sub-headings kept in their section", () => {
    const page = parsePage(POOLS);
    expect(page.title).toBe("Question pools");
    expect(page.summary).toBe("A pool is where your questions live.");
    expect(page.sections.map((s) => s.slug)).toEqual(["the-pools-page", "sharing-a-pool"]);
    expect(page.sections[0]!.summary).toBe("The Pools page lists every pool you reach.");
    expect(page.sections[0]!.body).toContain("### Favourites");
  });

  it("ignores headings inside a code fence and CRLF line ends", () => {
    const page = parsePage("# T\r\n\r\n```md\r\n## Not a section\r\n```\r\n\r\n## Real\r\n\r\nBody.");
    expect(page.sections.map((s) => s.title)).toEqual(["Real"]);
    expect(page.intro).toContain("## Not a section");
  });

  it("reads a page without a title or an introduction", () => {
    const page = parsePage("## Only\n\nText");
    expect(page).toMatchObject({ title: "", summary: "", intro: "" });
  });
});

describe("firstSentence and headingSlug", () => {
  it("cuts a long sentence and skips a heading paragraph", () => {
    expect(firstSentence("### Sub\n\nShort one. Second.")).toBe("Short one.");
    expect(firstSentence("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
    expect(firstSentence("No full stop")).toBe("No full stop");
    expect(firstSentence("![img](a.png) Text with `code` and *stress*.")).toBe("Text with code and stress.");
  });

  it("makes an anchor of a heading", () => {
    expect(headingSlug("Écrire l'énoncé — vite !")).toBe("ecrire-l-enonce-vite");
  });
});

describe("buildCorpus", () => {
  it("orders the pages by id, keeps the translations and marks the admin page", () => {
    expect(corpus.pages.map((p) => p.id)).toEqual(["guide/admin", "guide/pools", "help/pool"]);
    expect(corpus.pages[0]!.audience).toBe("admin");
    expect(corpus.pages[2]!.texts.fr?.title).toBe("Les questions d'une banque");
    expect(corpus.pages[1]!.texts.fr).toBeUndefined();
  });

  it("drops a translation whose sections do not match the English ones", () => {
    const odd = buildCorpus([
      { id: "help/x", locale: "en", text: "# X\n\n## A\n\nA.\n\n## B\n\nB." },
      { id: "help/x", locale: "fr", text: "# X\n\n## A\n\nA." },
    ]);
    expect(odd.pages[0]!.texts.fr).toBeUndefined();
  });

  it("is deterministic: the same files make the same version, another file another one", () => {
    expect(buildCorpus([...SOURCES].reverse()).version).toBe(corpus.version);
    expect(buildCorpus(SOURCES.slice(1)).version).not.toBe(corpus.version);
    expect(corpus.version).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("visiblePages", () => {
  it("keeps the administrators' page from a teacher", () => {
    expect(visiblePages(corpus, "teacher").map((p) => p.id)).toEqual(["guide/pools", "help/pool"]);
    expect(visiblePages(corpus, "admin")).toHaveLength(3);
  });
});

describe("assistSystem", () => {
  it("states the scope, the refusal in every language and the index", () => {
    const system = assistSystem(corpus, "teacher");
    expect(system).toContain(`   - French (fr): ${ASSIST_REFUSAL.fr}`);
    expect(system).toContain(`   - English (en): ${ASSIST_REFUSAL.en}`);
    expect(system).toContain(`   - German (de): ${ASSIST_REFUSAL.de}`);
    expect(system).toContain("teacher's questions");
    expect(system).toContain("- guide/pools — Question pools: A pool is where your questions live.");
    expect(system).toContain("  - guide/pools#sharing-a-pool — Sharing a pool: Share it with a colleague.");
    expect(system).not.toContain("guide/admin");
  });

  it("indexes the administrators' page for an administrator", () => {
    expect(assistSystem(corpus, "admin")).toContain("administrator's questions");
    expect(assistSystem(corpus, "admin")).toContain("guide/admin#teacher-grants");
  });

  it("depends on nothing but the corpus and the role: the cached prefix", () => {
    expect(assistSystem(corpus, "teacher")).toBe(assistSystem(buildCorpus(SOURCES), "teacher"));
  });

  it("indexes a page without a summary", () => {
    const bare = buildCorpus([{ id: "guide/x", locale: "en", text: "# X\n\n## S\n" }]);
    expect(assistIndex(bare.pages)).toBe("- guide/x — X\n  - guide/x#s — S");
  });
});

describe("assistScreen", () => {
  it("gives the route, the UI language and the screen's help in that language", () => {
    const screen = assistScreen(corpus, "teacher", { route: "/pools/:id", helpTopic: "pool", locale: "fr" });
    expect(screen).toContain("French (fr)");
    expect(screen).toContain("Route: /pools/:id");
    expect(screen).toContain("# Les questions d'une banque");
    expect(screen).toContain("## Recherche et filtres");
  });

  it("gives a German screen the English help: no help file is translated to German (ADR-140 §9)", () => {
    const screen = assistScreen(corpus, "teacher", { route: "/pools/:id", helpTopic: "pool", locale: "de" });
    expect(screen).toContain("German (de)");
    expect(screen).toContain("# The questions of a pool");
    expect(corpus.pages.every((p) => p.texts.de === undefined)).toBe(true);
    expect(readGuide(corpus, "teacher", "de", { page: "pool" })).toContain("# The questions of a pool");
  });

  it("says when the screen has no topic, or one the corpus lacks", () => {
    expect(assistScreen(corpus, "teacher", { route: "/", helpTopic: null, locale: "en" })).toContain("no help topic");
    expect(assistScreen(corpus, "teacher", { route: "/", helpTopic: "nope", locale: "en" })).toContain("no help topic");
  });
});

describe("readGuide", () => {
  it("returns a page, by its id or its bare name", () => {
    const page = readGuide(corpus, "teacher", "en", { page: "guide/pools" });
    expect(page.startsWith("# Question pools\n\nA pool is")).toBe(true);
    expect(readGuide(corpus, "teacher", "en", { page: "pools.md" })).toBe(page);
    expect(readGuide(corpus, "teacher", "en", { page: "pool" })).toContain("# The questions of a pool");
  });

  it("returns one section, by its slug, its title or the index's page#section", () => {
    const section = readGuide(corpus, "teacher", "en", { page: "guide/pools", section: "sharing-a-pool" });
    expect(section).toBe("# Question pools\n\n## Sharing a pool\n\nShare it with a colleague.");
    expect(readGuide(corpus, "teacher", "en", { page: "guide/pools", section: "Sharing a pool" })).toBe(section);
    expect(readGuide(corpus, "teacher", "en", { page: "guide/pools", section: "guide/pools#sharing-a-pool" })).toBe(
      section,
    );
  });

  it("finds a translated section by the English slug of the index", () => {
    const fr = readGuide(corpus, "teacher", "fr", { page: "help/pool", section: "search-and-filters" });
    expect(fr).toContain("## Recherche et filtres");
  });

  it("names what exists for a wrong page or section, and hides the admin page from a teacher", () => {
    expect(readGuide(corpus, "teacher", "en", { page: "guide/admin" })).toBe(
      'No page "guide/admin". The pages are: guide/pools, help/pool.',
    );
    expect(readGuide(corpus, "admin", "en", { page: "guide/admin" })).toContain("# Administration");
    expect(readGuide(corpus, "teacher", "en", { page: "guide/pools", section: "nope" })).toBe(
      'No section "nope" in guide/pools. Its sections are: the-pools-page, sharing-a-pool.',
    );
  });

  it("cuts a page longer than the limit", () => {
    const long = buildCorpus([{ id: "guide/long", locale: "en", text: `# L\n\n${"word ".repeat(ASSISTANT_PAGE_CHARS)}` }]);
    const read = readGuide(long, "teacher", "en", { page: "guide/long" });
    expect(read.length).toBeLessThan(ASSISTANT_PAGE_CHARS + 120);
    expect(read.endsWith(`${ASSIST_TRUNCATED}: read one of the page's sections.]`)).toBe(true);
  });
});

describe("capToolResult (ADR-080 P2, item 7)", () => {
  it("keeps a short result whole and cuts a long one with the narrow-your-request marker", () => {
    expect(capToolResult("short")).toBe("short");
    const exact = "x".repeat(ASSISTANT_PAGE_CHARS);
    expect(capToolResult(exact)).toBe(exact);
    const cut = capToolResult(`${exact}TAIL`);
    expect(cut.startsWith(exact)).toBe(true);
    expect(cut).not.toContain("TAIL");
    expect(cut).toContain("Narrow your request");
  });
});

describe("assistScreen's entities (ADR-080 P2, item 3)", () => {
  it("lists the ids on the screen in the closed order of kinds, and nothing when there are none", () => {
    const screen = assistScreen(corpus, "teacher", {
      route: "/classrooms/:id",
      helpTopic: null,
      locale: "en",
      entities: { classroom: "c-1", course: "k-1" },
    });
    expect(screen).toContain("- On screen: course k-1, classroom c-1");
    expect(assistScreen(corpus, "teacher", { route: "/", helpTopic: null, locale: "en" })).not.toContain("On screen");
  });
});

describe("the results reader (ADR-080 P2, items 1–2)", () => {
  const cell = (grade: number | null, kind: "grade" | "absent" | "empty" = grade === null ? "empty" : "grade") => ({
    kind,
    grade,
  });
  const table: ResultsSource = {
    classroomId: "room",
    components: [],
    columns: [
      { activityId: "e1", mode: "exam", title: "E1", date: "2026-10-01T08:00:00.000Z", released: true, weight: 100, counts: true, componentId: null },
      { activityId: "live", mode: "exam", title: "Running", date: "2026-10-08T08:00:00.000Z", released: false, weight: 100, counts: true, componentId: null },
    ],
    rows: [
      { nom: "Doe", prenom: "Ada", staff: false, cells: { e1: cell(5), live: cell(2.5) }, mean: 5, componentMeans: {} },
      { nom: "Roe", prenom: "Bo", staff: false, cells: { e1: cell(1, "absent"), live: cell(null) }, mean: 1, componentMeans: {} },
    ],
  };

  it("keeps the released columns only: no running or unreleased score, not even a staff mark there", () => {
    const results = assistResults(table);
    expect(results.columns.map((c) => c.title)).toEqual(["E1"]);
    expect(results.students).toEqual([
      { name: "Ada Doe", grades: [5], mean: 5, componentMeans: [] },
      { name: "Bo Roe", grades: ["absent"], mean: 1, componentMeans: [] },
    ]);
    expect(results.unreleasedColumns).toBe(1);
    expect(JSON.stringify(results)).not.toContain("2.5");
    expect(JSON.stringify(results)).not.toContain("Running");
  });

  it("leaves a teacher's staff seat out: a row of the staff's table, never a student of the results", () => {
    const seated = { ...table, rows: [...table.rows, { nom: "Seated", prenom: "Teacher", staff: true, cells: { e1: cell(6) }, mean: 6, componentMeans: {} }] };
    expect(assistResults(seated).students.map((s) => s.name)).toEqual(["Ada Doe", "Bo Roe"]);
    expect(JSON.stringify(assistResults(seated))).not.toContain("Seated");
  });

  it("reads a student outside a partial audience as no grade (ADR-152)", () => {
    const outside = { ...table, rows: [{ nom: "Doe", prenom: "Ada", staff: false, cells: { e1: { kind: "not_concerned" as const, grade: null } }, mean: null, componentMeans: {} }] };
    expect(assistResults(outside).students[0]!.grades).toEqual([null]);
  });

  it("names an excused cell, which counts in no mean (#969)", () => {
    const excused = { ...table, rows: [{ nom: "Doe", prenom: "Ada", staff: false, cells: { e1: { kind: "excused" as const, grade: null } }, mean: null, componentMeans: {} }] };
    expect(assistResults(excused).students).toEqual([{ name: "Ada Doe", grades: ["excused"], mean: null, componentMeans: [] }]);
  });

  it("gives the components of the mean, each column's and each student's means of them (ADR-131)", () => {
    const parted: ResultsSource = {
      ...table,
      components: [{ id: "labo", name: "Labo", weight: 40 }, { id: "cours", name: "Cours", weight: 60 }],
      columns: [{ ...table.columns[0]!, componentId: "labo" }, { ...table.columns[0]!, activityId: "x", title: "X", componentId: null }],
      rows: [{ nom: "Doe", prenom: "Ada", staff: false, cells: { e1: cell(5), x: cell(3) }, mean: 5, componentMeans: { labo: 5, cours: null } }],
    };
    const results = assistResults(parted);
    expect(results.components).toEqual([{ name: "Labo", weight: 40 }, { name: "Cours", weight: 60 }]);
    expect(results.columns.map((c) => c.component)).toEqual(["Labo", null]);
    // The column in no component counts in no mean, whatever its stored flag.
    expect(results.columns.map((c) => c.counts)).toEqual([true, false]);
    expect(results.students[0]!.componentMeans).toEqual([5, null]);
    expect(results.scale).toContain("rounded to the tenth");
    // A row without a component's mean reads none.
    expect(assistResults({ ...parted, rows: [{ ...parted.rows[0]!, componentMeans: {} }] }).students[0]!.componentMeans).toEqual([null, null]);
  });

  it("asks the results reader only for a question about results, in either language", () => {
    expect(wantsResults("Quelle est la moyenne de la classe ?")).toBe(true);
    expect(wantsResults("Show me the results")).toBe(true);
    expect(wantsResults("Wie ist der Durchschnitt der Klasse?")).toBe(true);
    expect(wantsResults("Qual è la media della classe?")).toBe(true);
    expect(wantsResults("How do I share a pool?")).toBe(false);
  });

  it("says it is a stub and lists each student's final grades, or why there are none", () => {
    const answer = stubResultsAnswer({ results: assistResults(table) }, "en");
    expect(answer).toContain("Development stub, not a model");
    expect(answer).toContain("- **Ada Doe** — mean 5.0 (E1 5.0)");
    expect(answer).toContain("- **Bo Roe** — mean 1.0 (E1 a1.0)");
    expect(answer).toContain("1 column(s) not released are left out");
    const none = stubResultsAnswer({ results: assistResults({ ...table, columns: [] }) }, "fr");
    expect(none).toContain("Aucun résultat publié");
    expect(stubResultsAnswer({ noClassroom: true }, "en")).toContain("Open a classroom first");
    expect(stubResultsAnswer({ refused: "no seat" }, "fr")).toContain("a refusé : no seat");
  });

  it("stubReply reads results only for a results question with a classroom on the screen", async () => {
    const screen = { route: "/classrooms/:id", helpTopic: null, locale: "en" as const };
    const read = (id: string) => Promise.resolve(assistResults({ ...table, classroomId: id }));
    const never = () => Promise.reject(new Error("not asked"));
    expect(await stubReply(corpus, "teacher", "How do I share a pool?", screen, never)).toContain("Sharing a pool");
    expect(await stubReply(corpus, "teacher", "The results?", screen, never)).toContain("Open a classroom first");
    const onRoom = { ...screen, entities: { classroom: "room" } };
    expect(await stubReply(corpus, "teacher", "The results?", onRoom, read)).toContain("**Ada Doe**");
    expect(await stubReply(corpus, "teacher", "The results?", onRoom, never)).toContain("refused: not asked");
    expect(await stubReply(corpus, "teacher", "The grades?", onRoom, () => Promise.reject("plain"))).toContain("refused: plain");
  });
});

describe("stubAnswer", () => {
  it("says it is a stub, names the screen's help and the matching sections", () => {
    const answer = stubAnswer(corpus, "teacher", "How do I share a pool with a colleague?", {
      route: "/pools/:id",
      helpTopic: "pool",
      locale: "en",
    });
    expect(answer).toContain("Development stub, not a model");
    expect(answer).toContain("The help of this screen is **The questions of a pool**.");
    expect(answer).toContain("**Question pools › Sharing a pool** (`guide/pools#sharing-a-pool`)");
  });

  it("answers in the UI language, with the English anchors, and says when nothing matches", () => {
    const fr = stubAnswer(corpus, "teacher", "recherche du champ", { route: "/", helpTopic: null, locale: "fr" });
    expect(fr).toContain("Réponse de développement");
    expect(fr).toContain("(`help/pool#search-and-filters`)");
    const de = stubAnswer(corpus, "teacher", "share a pool", { route: "/pools/:id", helpTopic: "pool", locale: "de" });
    expect(de).toContain("Entwicklungsantwort, keine KI");
    expect(de).toContain("Die Hilfe zu dieser Seite ist **The questions of a pool**.");
    const none = stubAnswer(corpus, "teacher", "zzz", { route: "/", helpTopic: null, locale: "en" });
    expect(none).toContain("No section of the documentation matches the question.");
  });

  it("never names the administrators' page to a teacher", () => {
    const answer = stubAnswer(corpus, "teacher", "teacher grants role", { route: "/", helpTopic: null, locale: "en" });
    expect(answer).not.toContain("guide/admin");
  });
});

describe("one page of an assistant's read (ADR-139 §14, ADR-151)", () => {
  it("takes at most a page within the characters, always one row, and says where the next page starts", () => {
    expect(assistantPage([], 0, 0)).toEqual({ take: 0, next: null });
    expect(assistantPage(Array(30).fill(10), 0, 30, 10)).toEqual({ take: 10, next: 10 });
    expect(assistantPage(Array(30).fill(10), 0, 30)).toEqual({ take: 30, next: null });
    const half = ASSISTANT_PAGE_CHARS / 2;
    expect(assistantPage([half, half, 1], 5, 8)).toEqual({ take: 2, next: 7 });
    expect(assistantPage([half, half + 1, 1], 0, 3)).toEqual({ take: 1, next: 1 });
    expect(assistantPage([ASSISTANT_PAGE_CHARS * 3, 1], 0, 2)).toEqual({ take: 1, next: 1 });
    expect(assistantPage([1, 1], 8, 10)).toEqual({ take: 2, next: null });
    expect(assistantPage([], 5, 1)).toEqual({ take: 0, next: null });
  });

  it("consumes a row it leaves out, so the next page never repeats one", () => {
    expect(assistantPage([null, 10, null], 0, 3)).toEqual({ take: 3, next: null });
    expect(assistantPage([null, ASSISTANT_PAGE_CHARS, null, 5], 0, 6)).toEqual({ take: 3, next: 3 });
  });
});
