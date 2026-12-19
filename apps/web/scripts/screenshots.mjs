// Screenshots of the mocked web app, for the visual check required by
// `.claude/skills/quiz-ui/SKILL.md`. Development tool only: it is never
// imported by the app, never bundled and never runs in CI.
//
//   pnpm --filter @quiz/web dev:mock          # in one terminal
//   pnpm --filter @quiz/web screenshots       # in another
//
// Flags: --dark, --width=390|768|1440 (repeatable), --height=<px>, --only=<substring> (=name: that scene only),
//        --fold (viewport only, instead of the full page), --touch (a touch
//        screen: coarse pointer, no hover; a full-page capture loses it while
//        it resizes the window, so what a touch phone hides shows: add --fold),
//        --lang=<tag> (the browser's language
//        for every scene, over a scene's own: `--lang=de-CH` for German; it
//        serves the scenes without `act` and those whose locators name no
//        word, the others look for English or French labels), --list.
// Environment: BASE (default http://localhost:5173), OUT (default
// apps/web/screenshots).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE ?? "http://localhost:5173";
const OUT = process.env.OUT ?? path.resolve(here, "..", "screenshots");

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) =>
  argv.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3));

const dark = flag("dark");
const touch = flag("touch");
const fullPage = !flag("fold");
const only = opt("only").concat(argv.filter((a) => !a.startsWith("--")));
const widths = opt("width").map(Number).filter(Boolean);
/**
 * --lang=de-CH: every scene in that browser language (ADR-140), a scene's own
 * `lang` otherwise. A scene whose `act` clicks a label by its English or
 * French words fails in another language: use it for the others.
 */
const langOpt = opt("lang")[0];
/** --height=768: a laptop screen instead of the default 900 (844 on a phone). */
const heightOpt = opt("height").map(Number).find(Boolean);

// --- Scenes, as data ---------------------------------------------------
//
// name   file name (plus the theme and width suffixes)
// role   mock persona: teacher | student | admin
// path   URL under BASE; scene flags of the mock go in the query string
// ls     extra localStorage entries, written before the first paint
// ss     extra sessionStorage entries (the student view lives there: it is a
//        property of the WINDOW, not of the browser)
// lang   the browser's language ("fr"): a persona's saved language is
//        "the browser's", so `quiz-locale` alone holds on public pages only
// act    what to open once the page settled (a sheet, a menu, a dialog)
// battery what `navigator.getBattery` answers (issue #1151), for the player
//        in a confined session: headless Chromium reports no battery. A time
//        left out is the API's Infinity, "unknown" (the init script's
//        argument goes through JSON, which has no Infinity).
// fold   viewport only, whatever --fold says. For a scene whose layer is
//        `fixed`: full-page, the backdrop covers the viewport and everything
//        below the fold comes out undimmed, which reads as a bug and is not
//        what anyone sees.

/**
 * The live dashboard with names, answers and results on. They start OFF on a
 * first visit (#227), which is right in front of a class and says nothing in
 * a user guide: the scenes about what the grid shows turn them on, as a
 * teacher who flipped the switches would have.
 */
const ALL_ON = JSON.stringify({ names: true, answers: true, results: true });
/** ADR-153: the mock's surveys on (`?surveys=1`), and an impersonation session beside them (`?impersonating=1`). */
const SURVEYS = { "quiz-mock-surveys": "1" };
const SURVEYS_IMPERSONATING = { ...SURVEYS, "quiz-mock-impersonating": "1" };
/** ADR-153 §22 (2026-12-13): the closed survey shows six texts and its class synthesis; a failed run; the setting `never`. */
const SYNTHESIS = { ...SURVEYS, "quiz-mock-synthesis": "1" };
const SYNTHESIS_FAIL = { ...SURVEYS, "quiz-mock-synthesisfail": "1" };
const SYNTHESIS_NEVER = { ...SURVEYS, "quiz-mock-synthesisnever": "1" };
/** A free text's chip in the closed survey's Results, by the text's words. */
const textChip = (p, words) => p.getByRole("listitem").filter({ hasText: words }).getByRole("button", { name: /^(shown to the class|montré à la classe)$/i });
/** The class synthesis's section. */
const synthesisSection = (p) => p.getByRole("region", { name: /^(class synthesis|synthèse pour la classe)$/i });
/**
 * An exam ignores the browser's Answers and Results (#796): they are the
 * tab's, per evaluation (`examTogglesKey` in src/live/toggles.ts), so the
 * scene stores them there too, for the evaluation it opens.
 */
const liveAllOn = (evaluationId) => ({
  ls: { "quiz-live-toggles-v2": ALL_ON },
  ss: { [`quiz-live-toggles-exam:${evaluationId}`]: JSON.stringify({ answers: true, results: true }) },
});

/** The mock's connected assistant, as an unlock link names it (ADR-151, `MOCK_ASSISTANT` of `mock/insights.ts`). */
const UNLOCK_REF = "o.0a000000-0000-4000-8000-000000000151";
/** The mock's running exam that prints (ADR-125, `mock/paper.ts`): the paper copy's scenes. */
const PAPER_EXAM = "eeeeeeee-0000-4000-8000-000000000125";
/** ADR-139 §14: the categorize question of the released exam, where a proposal accepts an answer for everyone. */
const CATEGORIZE_ITEM = "00000000-0000-4000-8000-000000000067";

/** ADR-139 §13: the released criteria project of the mock (`?pjcriteria=1`). */
const PJ_RELEASED = "0190d3c4-0000-7000-8000-0000000000c3";
/** The mock's evaluation, taken by the student persona (WP9). */
const TAKE = "/take/11111111-1111-4111-8111-111111111111";
/**
 * The student persona's two attempts (WP9 + WP10). The first is pinned on the
 * evaluation the mock leaves CLOSED and unreleased — its feedback page is the
 * "not published yet" state — and the second on the RELEASED one.
 */
const ATTEMPT_OPEN = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_PAST = "22222222-2222-4222-8222-222222222223";
/** Targeted revision in the student persona's first classroom (ADR-115). */
const REVISE = "/drill/classrooms/r1/revise";
/** The mock's draft made from a template that has moved since (F-EVAL-26). */
const TEMPLATE_INSTANCE = "eeeeeeee-0000-4000-8000-000000000026";
/** The mock's Scheduled draft exercise, its window to come (ADR-086). */
const SCHEDULED_DRAFT = "eeeeeeee-0000-4000-8000-000000000016";
/** The journal page the editor scenes open (M4-06). */
const JOURNAL_EDIT = "/classrooms/r1/journal/10-semaine-1/10-pointeurs.md";
/** The student persona's projects (M3-13, `STUDENT_PROJECT_*` of `mock/student.ts`), one per state. */
const SPROJ = {
  open: "77777777-7777-4777-8777-777777777701",
  past: "77777777-7777-4777-8777-777777777703",
  frozen: "77777777-7777-4777-8777-777777777708",
  accept: "77777777-7777-4777-8777-777777777704",
  invited: "77777777-7777-4777-8777-777777777705",
  deleted: "77777777-7777-4777-8777-777777777707",
};

/** A pending pairing of the mock's station n° 7, code BCDF-GHJK (ADR-051 §7). */
const KIOSK_PAIRING = {
  "quiz-mock-kiosk-pairing": JSON.stringify({
    deviceCode: "mock-device",
    userCode: "BCDF-GHJK",
    expiresAt: Date.now() + 3_600_000,
    state: "pending",
    evaluationId: null,
  }),
};

/** The new project's three fields (M3-11): a name, the newest source, a deadline in a fortnight. */
async function fillProject(p) {
  await p.getByLabel(/^(name|nom)$/i).fill("Labo 4 — arbres binaires");
  await p.getByLabel(/^(source repository|dépôt source)$/i).selectOption("prg1-labo-04-arbres");
  // The deadline on the inline calendar (ADR-086, amendment 2026-12-17): the 15th of next month.
  await p.getByRole("button", { name: /^(next month|mois suivant)$/i }).click();
  await calendarDay(p, 15).click();
  await p.getByText(/^(Default branch|Branche par défaut)/).waitFor();
}

/** A day of the inline calendar's month, by its number. */
const calendarDay = (p, day) => p.getByRole("grid").getByRole("button", { name: new RegExp(`\\b${day} \\p{L}+\\.? \\d{4}`, "u") });

/** A new multiple-choice question of the pool on view, its editor open (ADR-082 scenes). */
async function newMcq(p) {
  await p.getByRole("button", { name: /nouvelle question|new question/i }).first().click();
  await p.getByRole("button", { name: /^(multiple choice|choix multiple)\b/i }).first().click();
  await p.getByLabel(/internal name|nom interne/i).fill("sizeof-int-64");
  await p.keyboard.press("Enter");
  await p.waitForURL(/\/questions\//);
  await p.waitForTimeout(2000);
  await skipCoach(p); // the editor's first-visit tour
}

/** The group sets of `mock/groups.ts` (`?groups=1`, M3-16a). */
const SET_PAIRS = "/classrooms/r1/groups/5e7a0000-0000-4000-8000-000000000001";
const SET_FINAL = "/classrooms/r1/groups/5e7a0000-0000-4000-8000-000000000002";
const SET_EMPTY = "/classrooms/r1/groups/5e7a0000-0000-4000-8000-000000000003";
const SET_ARCHIVED = "/classrooms/r6/groups/5e7a0000-0000-4000-8000-000000000004";
/** The published group projects on the pairs (M3-16b): following, and stopped with a drift. */
const PJ_GROUP_LIVE = "0190d3c4-0000-7000-8000-0000000000b5";
const PJ_GROUP_STOPPED = "0190d3c4-0000-7000-8000-0000000000b6";

const scenes = [
  // The Activities section (#190): the three views, the states.
  { name: "activities", role: "teacher", path: "/activities" },
  { name: "activities-cards", role: "teacher", path: "/activities", ls: { "quiz-activities-view": "cards" } },
  // The drafts, a make-up among them with its person icon and count (ADR-152).
  { name: "activities-drafts", role: "teacher", path: "/activities", act: (p) => p.getByRole("tab", { name: /^(drafts|brouillons)/i }).click() },
  { name: "activities-schedule", role: "teacher", path: "/activities", ls: { "quiz-activities-view": "schedule" } },
  { name: "activities-empty", role: "teacher", path: "/activities?empty=1" },
  { name: "activities-error", role: "teacher", path: "/activities?fail=1", settle: 2500 },
  // M3-10: the projects among the activities (`?projects=1`: five on r1, a graded and a released one among them, ADR-104).
  { name: "activities-projects", role: "teacher", path: "/activities?projects=1" },
  { name: "activities-projects-schedule", role: "teacher", path: "/activities?projects=1", ls: { "quiz-activities-view": "schedule" } },
  // #787: the current tab narrowed to what is scheduled, a scheduled project among them.
  { name: "activities-scheduled", role: "teacher", path: "/activities?projects=1", act: (p) => p.getByRole("button", { name: /^(scheduled|planifiées)$/i }).click() },
  // ADR-153: the surveys (the mock's `surveys` flag: one per state on PRG1-2026), the list, the editor and the open page's Close.
  // The flag goes in through localStorage, which the init script sets again on every load: a `?surveys=1`
  // is read once, so a reload (Vite optimizing a dependency on a first visit) used to drop it and the survey.
  { name: "survey-activities", role: "teacher", ls: SURVEYS, path: "/activities" },
  { name: "survey-classroom", role: "teacher", ls: SURVEYS, path: "/classrooms/r1" },
  // The guide's first step (docs/guide/surveys.md): the classroom's New menu, Survey among the kinds.
  { name: "survey-new-menu", role: "teacher", ls: SURVEYS, path: "/classrooms/r1", fold: true, act: (p) => p.getByRole("button", { name: /^(new|nouveau)$/i }).first().click() },
  { name: "survey-editor-empty", role: "teacher", ls: SURVEYS, path: "/surveys/s1" },
  { name: "survey-editor", role: "teacher", ls: SURVEYS, path: "/surveys/s2" },
  { name: "survey-editor-incomplete", role: "teacher", ls: SURVEYS, path: "/surveys/s2", act: async (p) => {
    await p.getByRole("button", { name: /^(add|ajouter)$/i }).last().click();
    await p.getByRole("menuitem", { name: /^(choice|choix)/i }).click();
  } },
  { name: "survey-classroom-menu", role: "teacher", ls: SURVEYS, path: "/classrooms/r1", fold: true, act: async (p) => {
    await p.getByRole("button", { name: /^(actions for|actions pour) .*(rythme|retour)/i }).first().click();
  } },
  { name: "survey-open", role: "teacher", ls: SURVEYS, path: "/surveys/s3" },
  { name: "survey-close-confirm", role: "teacher", ls: SURVEYS, path: "/surveys/s3", fold: true, act: (p) => p.getByRole("button", { name: /^(close survey|clôturer)$/i }).click() },
  { name: "survey-closed", role: "teacher", ls: SURVEYS, path: "/surveys/s4" },
  // ADR-153 §8 (amended 2026-12-13): the staff's Preview, the student's open face under the preview's banner,
  // a scheduled survey's (a point picked) and a draft's with no close date yet (the notice without its date).
  { name: "survey-preview", role: "teacher", ls: SURVEYS, path: "/surveys/s2/preview", act: (p) => p.locator("label:has(input[type=radio])").nth(2).click() },
  { name: "survey-preview-draft", role: "teacher", ls: SURVEYS, path: "/surveys/s1/preview" },
  // ADR-153 §16–§21: the results of the closed survey (comments "picked"), its export menu, a survey under the
  // minimum, and the projection: its first screen, then a question with the texts the class sees.
  { name: "survey-results-export", role: "teacher", ls: SURVEYS, path: "/surveys/s4", fold: true, act: (p) => p.getByRole("button", { name: /^(export|exporter)$/i }).click() },
  { name: "survey-results-under", role: "teacher", ls: SURVEYS, path: "/surveys/s6" },
  // ADR-153 §22: the AI analysis of the closed survey — stored (in `survey-closed` too), its edit in place,
  // the confirmation before it is replaced, and a new one running.
  { name: "survey-analysis-edit", role: "teacher", ls: SURVEYS, path: "/surveys/s4", act: async (p) => {
    await p.getByRole("region", { name: /^(ai analysis|analyse par ia)$/i }).getByRole("button", { name: /^(edit|modifier)$/i }).click();
  } },
  { name: "survey-analysis-replace", role: "teacher", ls: SURVEYS, path: "/surveys/s4", fold: true, act: async (p) => {
    await p.getByRole("button", { name: /^(analyse again|relancer l'analyse)$/i }).click();
  } },
  { name: "survey-analysis-running", role: "teacher", ls: SURVEYS, path: "/surveys/s4", act: async (p) => {
    await p.getByRole("button", { name: /^(analyse again|relancer l'analyse)$/i }).click();
    await p.getByRole("dialog").getByRole("button", { name: /^(analyse again|relancer l'analyse)$/i }).click();
    await p.getByText(/^(analysis in progress|analyse en cours)/i).waitFor();
  } },
  // ADR-153 §22 (2026-12-13): the class synthesis — too few texts shown (the default), the setting `never`,
  // offered once three more texts are shown, a failed run, shown, read but not shown, withdrawn by a text
  // hidden, not covering a text shown since, the confirmation before a new one, a new one running, and the
  // presentation's last screen.
  { name: "survey-synthesis-few", role: "teacher", ls: SURVEYS, path: "/surveys/s4" },
  { name: "survey-synthesis-never", role: "teacher", ls: SYNTHESIS_NEVER, path: "/surveys/s4" },
  { name: "survey-synthesis-offered", role: "teacher", ls: SURVEYS, path: "/surveys/s4", act: async (p) => {
    for (const words of ["Bien.", "Les pauses arrivent", "La salle est froide"]) await textChip(p, words).click();
    await synthesisSection(p).getByRole("button", { name: /^(write with ai|rédiger avec l'ia)$/i }).waitFor();
  } },
  { name: "survey-synthesis-failed", role: "teacher", ls: SYNTHESIS_FAIL, path: "/surveys/s4" },
  { name: "survey-synthesis-shown", role: "teacher", ls: SYNTHESIS, path: "/surveys/s4" },
  { name: "survey-synthesis-off", role: "teacher", ls: SYNTHESIS, path: "/surveys/s4", act: async (p) => {
    await synthesisSection(p).getByRole("switch").click();
    await synthesisSection(p).getByRole("switch", { checked: false }).waitFor();
  } },
  { name: "survey-synthesis-withdrawn", role: "teacher", ls: SYNTHESIS, path: "/surveys/s4", act: async (p) => {
    await textChip(p, "Le rythme convient").click();
    await synthesisSection(p).getByRole("status").filter({ hasText: /presentation|présentation/i }).waitFor();
  } },
  { name: "survey-synthesis-uncovered", role: "teacher", ls: SYNTHESIS, path: "/surveys/s4", act: async (p) => {
    await textChip(p, "Bien.").click();
    await synthesisSection(p).getByText(/^(comments shown since|commentaires montrés depuis)/i).waitFor();
  } },
  { name: "survey-synthesis-replace", role: "teacher", ls: SYNTHESIS, path: "/surveys/s4", fold: true, act: async (p) => {
    await synthesisSection(p).getByRole("button", { name: /^(write again|rédiger à nouveau)$/i }).click();
  } },
  { name: "survey-synthesis-running", role: "teacher", ls: SYNTHESIS, path: "/surveys/s4", act: async (p) => {
    await synthesisSection(p).getByRole("button", { name: /^(write again|rédiger à nouveau)$/i }).click();
    await p.getByRole("dialog").getByRole("button", { name: /^(write again|rédiger à nouveau)$/i }).click();
    await p.getByText(/^(synthesis in progress|synthèse en cours)/i).waitFor();
  } },
  // The guide's figures: the synthesis section shown (scrolled to it, the viewport only), and the presentation's last
  // screen, its wall light in the light run as `survey-presentation-comment`'s.
  { name: "survey-synthesis-section", role: "teacher", ls: SYNTHESIS, path: "/surveys/s4", fold: true, act: async (p) => {
    await synthesisSection(p).evaluate((e) => e.scrollIntoView({ block: "start" }));
    await p.evaluate(() => window.scrollBy(0, -96));
  } },
  { name: "survey-presentation-synthesis", role: "teacher", ls: SYNTHESIS, path: "/surveys/s4/present", fold: true, act: async (p) => {
    const [wanted, shown] = await p.evaluate(() => [matchMedia("(prefers-color-scheme: dark)").matches, document.documentElement.classList.contains("dark")]);
    if (wanted !== shown) await p.keyboard.press("t");
    for (const n of [1, 2, 3, 4, 5]) await p.keyboard.press("ArrowDown");
    await p.waitForTimeout(600);
  } },
  { name: "survey-presentation", role: "teacher", ls: SURVEYS, path: "/surveys/s4/present", fold: true },
  { name: "survey-presentation-question", role: "teacher", ls: SURVEYS, path: "/surveys/s4/present", fold: true, act: async (p) => {
    for (const n of [1, 2, 3]) await p.keyboard.press("ArrowDown");
    await p.waitForTimeout(600);
  } },
  // The guide's figure: the first question, its tally and the one comment the class sees (a taller
  // window, so the comment's answer is not cut by the fold). The wall is dark unless the theme chosen
  // is light: T gives the light run its light wall, as the guide's light figure needs.
  { name: "survey-presentation-comment", role: "teacher", ls: SURVEYS, path: "/surveys/s4/present", fold: true, act: async (p) => {
    await p.setViewportSize({ width: p.viewportSize()?.width ?? 1440, height: 1020 });
    const [wanted, shown] = await p.evaluate(() => [matchMedia("(prefers-color-scheme: dark)").matches, document.documentElement.classList.contains("dark")]);
    if (wanted !== shown) await p.keyboard.press("t");
    await p.keyboard.press("ArrowDown");
    await p.waitForTimeout(600);
  } },
  // ADR-153, F-SURV-15/16: the student's side — the cards in each state, the notice, an answer under way,
  // a required item missing on Send, sent, a staff seat's preview, an impersonation, scheduled and closed.
  { name: "survey-student-classroom", role: "student", ls: SURVEYS, path: "/classrooms/r1" },
  { name: "survey-student-home", role: "student", ls: SURVEYS, path: "/" },
  { name: "survey-student-notice", role: "student", ls: SURVEYS, path: "/surveys/s3", fold: true },
  { name: "survey-student-answering", role: "student", ls: SURVEYS, path: "/surveys/s3", act: async (p) => {
    // The answer cards: the native input is hidden, its label takes the click.
    await p.locator("label:has(input[type=radio])").nth(3).click();
    // The first statement of the agreement grid (a réglette of its own on a phone).
    await p.locator("label:has(input[type=radio])").nth(8).click();
    await p.getByRole("textbox").first().fill("Les pointeurs sont allés un peu vite.");
    await p.locator("label:has(input[type=checkbox].sr-only)").nth(0).click();
    await p.waitForTimeout(900);
    // Back to the top: a full-page capture of a scrolled page draws a grid's sticky head mid-card.
    await p.evaluate(() => window.scrollTo(0, 0));
  } },
  { name: "survey-student-required", role: "student", ls: SURVEYS, path: "/surveys/s3", act: async (p) => {
    await p.getByRole("button", { name: /^(send|envoyer)$/i }).click();
    await p.waitForTimeout(600);
    await p.evaluate(() => window.scrollTo(0, 0));
  } },
  { name: "survey-student-sent", role: "student", ls: SURVEYS, path: "/surveys/s5" },
  { name: "survey-student-preview", role: "teacher", ls: SURVEYS, path: "/surveys/s3", ss: { "quiz-view-as": "student", "quiz-view-as-return": "/surveys/s3" } },
  { name: "survey-student-impersonation", role: "student", ls: SURVEYS_IMPERSONATING, path: "/surveys/s5", fold: true },
  { name: "survey-student-scheduled", role: "student", ls: SURVEYS, path: "/surveys/s2" },
  { name: "survey-student-closed", role: "student", ls: SURVEYS, path: "/surveys/s4" },
  // Teacher home (the courses)
  { name: "teacher-home", role: "teacher", path: "/" },
  { name: "teacher-home-empty", role: "teacher", path: "/?empty=1" },
  // ADR-105: the training course — the empty home's line (above), the
  // account menu's entry, the classroom's card with its missions to do and
  // once the three required ones are done.
  { name: "training-menu", role: "teacher", path: "/", fold: true, act: (p) => p.getByRole("button", { name: /^user menu/i }).first().click() },
  { name: "training-classroom", role: "teacher", path: "/classrooms/r1?training=1" },
  { name: "training-classroom-done", role: "teacher", path: "/classrooms/r1?trainingdone=1" },
  { name: "teacher-home-error", role: "teacher", path: "/?fail=1", settle: 2500 },
  { name: "teacher-home-loading", role: "teacher", path: "/?slow=1", settle: 300 },
  { name: "teacher-home-many", role: "teacher", path: "/?many=1" },
  // The same list as a table; the choice lives in localStorage.
  { name: "teacher-home-list", role: "teacher", path: "/", ls: { "quiz-courses-view": "list" } },
  { name: "teacher-home-list-many", role: "teacher", path: "/?many=1", ls: { "quiz-courses-view": "list" } },
  // The staff lives on the title line as a row of discs; the card behind one
  // of them is where a colleague's address and their seat are.
  { name: "teacher-home-staff", role: "teacher", path: "/", fold: true, act: (p) => p.getByRole("button", { name: "Prof Démo", exact: true }).first().click() },
  { name: "course-link-pool", role: "teacher", path: "/", fold: true, act: (p) => p.getByRole("button", { name: /link a pool|lier une banque/i }).first().click() },
  { name: "course-new", role: "teacher", path: "/", act: async (p) => {
    await p.getByRole("button", { name: /new course/i }).first().click();
    await p.getByRole("textbox", { name: /^Name/ }).fill("Introduction to physics");
    await p.getByRole("textbox", { name: /^Course code/ }).fill("phys-101");
  } },
  { name: "classroom-new", role: "teacher", path: "/", act: (p) => p.getByRole("button", { name: /new classroom/i }).first().click() },
  // F-ORG-12: the page of one course, in tabs. PRG1 holds the mock's two
  // templates, EMB none (the empty state), and an id nobody reaches is the
  // not-found state.
  { name: "course-page", role: "teacher", path: "/courses/c1" },
  // The classroom rows' signals (#805), with PRG1-2026's journal.
  { name: "course-page-signals", role: "teacher", path: "/courses/c1?journal=1" },
  { name: "classrooms-signals", role: "teacher", path: "/classrooms?journal=1" },
  { name: "course-page-templates", role: "teacher", path: "/courses/c1/templates" },
  { name: "course-page-no-templates", role: "teacher", path: "/courses/c2/templates" },
  { name: "course-page-pools", role: "teacher", path: "/courses/c1/pools" },
  { name: "course-page-link-pool", role: "teacher", path: "/courses/c1/pools", fold: true, act: (p) => p.getByRole("button", { name: /link a pool|lier une banque/i }).first().click() },
  { name: "course-page-members", role: "teacher", path: "/courses/c1/members" },
  // ADR-144: the course's documents — PRG1's (a Markdown sheet with its
  // warnings, a colleague's datasheet, a file gone missing), an empty
  // library, a full one, and the quota an administrator types in.
  { name: "course-documents", role: "teacher", path: "/courses/c1/documents" },
  { name: "course-documents-empty", role: "teacher", path: "/courses/c2/documents" },
  { name: "course-documents-full", role: "teacher", path: "/courses/c1/documents?many=1" },
  { name: "course-documents-admin", role: "admin", path: "/courses/c1/documents" },
  // ADR-146 §4 (`?codespace=1`): PRG1's workspace images — ready, in flight,
  // a refused Refresh still running its previous version, obsolete — an empty
  // list, an assistant who reads, the Add dialog and a row's menu.
  { name: "course-images", role: "teacher", path: "/courses/c1/images?codespace=1&projects=1" },
  { name: "course-images-empty", role: "teacher", path: "/courses/c2/images?codespace=1&projects=1" },
  { name: "course-images-assistant", role: "teacher", path: "/courses/c1/images?codespace=1&projects=1&assistant=1" },
  { name: "course-images-add", role: "teacher", path: "/courses/c1/images?codespace=1&projects=1", fold: true, act: (p) => p.getByRole("button", { name: /^(add image|ajouter une image)$/i }).first().click() },
  { name: "course-images-menu", role: "teacher", path: "/courses/c1/images?codespace=1&projects=1", act: (p) => p.getByTestId("workspace-image").nth(2).getByRole("button", { name: /^actions$/i }).click() },
  // ADR-144 §6: a document's preview, the viewer in the expand layer; the
  // title opens it. A PDF (the mock's sample, searched for "résistance") and
  // a Markdown document (its outline open).
  { name: "course-documents-preview", role: "teacher", path: "/courses/c1/documents", fold: true, act: async (p) => {
    await p.getByRole("button", { name: /^(formulaire d'électronique)$/i }).first().click();
    await p.locator(".doc-pdf .page canvas").first().waitFor();
    await p.getByRole("dialog").getByRole("searchbox").fill("résistance");
    await p.locator(".doc-pdf .textLayer .highlight.selected").first().waitFor();
  } },
  { name: "course-documents-preview-md", role: "teacher", path: "/courses/c1/documents", fold: true, act: async (p) => {
    await p.getByRole("button", { name: /^(aide-mémoire du langage c)$/i }).first().click();
    await p.locator("article.doc-md h2").first().waitFor();
    await p.getByRole("dialog").getByRole("button", { name: /^(outline|sommaire)$/i }).click();
  } },
  // F-ORG-16: the catalog of conditions, a section of the settings, its
  // archived entries shown, its Add dialog, and an empty one. The editor's
  // picker is `eval-config-timing`.
  { name: "course-settings-conditions", role: "teacher", path: "/courses/c1/settings", act: (p) => p.getByRole("button", { name: /show archived|afficher les archivées/i }).click() },
  { name: "course-settings-add-condition", role: "teacher", path: "/courses/c1/settings", fold: true, act: (p) => p.getByRole("button", { name: /^(add condition|ajouter une condition)$/i }).first().click() },
  { name: "course-settings-no-conditions", role: "teacher", path: "/courses/c2/settings" },
  // An assistant reads the catalog without its controls (owner-only writes).
  { name: "course-settings-assistant", role: "teacher", path: "/courses/c1/settings?assistant=1" },
  // ADR-131: the components of the mean, a section of the settings — PRG1's
  // two (`?components=1`), their Add dialog, the first one's question, and
  // an assistant's reading; PRG1 without any is `course-page-settings`.
  { name: "course-settings-components", role: "teacher", path: "/courses/c1/settings?components=1" },
  { name: "course-settings-add-component", role: "teacher", path: "/courses/c1/settings?components=1", fold: true, act: (p) => p.getByRole("button", { name: /^(add component|ajouter une composante)$/i }).first().click() },
  { name: "course-settings-first-component", role: "teacher", path: "/courses/c1/settings", fold: true, act: async (p) => {
    await p.getByRole("button", { name: /^(add component|ajouter une composante)$/i }).first().click();
    await p.getByRole("dialog").getByRole("textbox").first().fill("Labo");
    await p.getByRole("dialog").getByRole("button", { name: /^(create|créer)$/i }).click();
    await p.getByRole("dialog", { name: /components of the mean|des composantes/i }).waitFor();
  } },
  { name: "course-settings-components-assistant", role: "teacher", path: "/courses/c1/settings?components=1&assistant=1" },
  { name: "course-page-settings", role: "teacher", path: "/courses/c1/settings" },
  { name: "course-page-edit", role: "teacher", path: "/courses/c1/settings", act: (p) => p.getByRole("button", { name: /^(edit|modifier)$/i }).first().click() },
  { name: "course-page-not-found", role: "teacher", path: "/courses/nope" },
  { name: "course-page-error", role: "teacher", path: "/courses/c1?fail=1", settle: 2500 },
  { name: "course-page-loading", role: "teacher", path: "/courses/c1?slow=1", settle: 300 },
  // ADR-068: the Add-staff dialog with its role and its picker's list of
  // colleagues open, and the same course read by
  // an assistant (`?assistant=1`): no owner action in the headers, only
  // leaving on their own row, and Settings down to their own navigation.
  { name: "course-add-staff", role: "teacher", path: "/courses/c1/members", fold: true, act: async (p) => {
    await p.getByRole("button", { name: /add a staff member|ajouter une personne/i }).first().click();
    await p.getByRole("dialog").getByRole("combobox").pressSequentially("a");
  } },
  { name: "course-page-assistant", role: "teacher", path: "/courses/c1?assistant=1" },
  { name: "course-page-assistant-pools", role: "teacher", path: "/courses/c1/pools?assistant=1" },
  { name: "course-page-assistant-members", role: "teacher", path: "/courses/c1/members?assistant=1" },
  { name: "course-page-assistant-settings", role: "teacher", path: "/courses/c1/settings?assistant=1" },
  // ADR-031: the course's evaluation templates, on its page, and the dialog
  // that makes a classroom's evaluation from one.
  { name: "course-template-use", role: "teacher", path: "/courses/c1", fold: true, act: (p) => p.getByRole("button", { name: /use in a classroom|utiliser dans une classe/i }).first().click() },
  // F-EVAL-24 / F-EVAL-25: "New template" on the course page, and a
  // template's editor — the mock's exam template carries a stale item, and a
  // circuit question from a pool the course does not link — its settings tab
  // with the advanced options open, a new (empty) one, and an unknown id.
  { name: "template-new", role: "teacher", path: "/courses/c1", fold: true, act: async (p) => { await p.getByRole("button", { name: /^(new template|nouveau modèle)$/i }).first().click(); } },
  { name: "template-editor", role: "teacher", path: "/courses/c1/templates", act: openTemplate },
  // The header's Preview opens the evaluation's full walk, of the template
  // (its ids are the mock's sequence, so the reload finds it again).
  { name: "template-preview", role: "teacher", path: "/courses/c1/templates", act: async (p) => {
      await openTemplate(p);
      await p.goto(`${p.url().split("?")[0]}/preview`);
      await p.getByRole("button", { name: /^(back to the template|retour au modèle)$/i }).first().waitFor();
    } },
  // A click on a row docks its student preview beside the list, which
  // drops its concepts, difficulty and version columns to make room.
  { name: "template-editor-preview", role: "teacher", path: "/courses/c1/templates", fold: true, act: async (p) => {
      await openTemplate(p);
      await p.getByRole("button", { name: /^(preview|aperçu) /i }).first().click();
      await p.waitForTimeout(600);
    } },
  { name: "template-editor-settings", role: "teacher", path: "/courses/c1/templates", act: async (p) => {
      await openTemplate(p);
      await p.getByRole("tab", { name: /^(settings|réglages)$/i }).click();
      await p.getByRole("button", { name: /^(advanced options|options avancées)$/i }).click();
    } },
  // ADR-131 §15: the template's Gradebook row, on a course with components, and its dialog.
  { name: "template-editor-gradebook", role: "teacher", path: "/courses/c1/templates?components=1", act: async (p) => {
      await openTemplate(p);
      await p.getByRole("tab", { name: /^(settings|réglages)$/i }).click();
    } },
  { name: "template-editor-gradebook-edit", role: "teacher", path: "/courses/c1/templates?components=1", fold: true, act: async (p) => {
      await openTemplate(p);
      await p.getByRole("tab", { name: /^(settings|réglages)$/i }).click();
      await p.getByRole("button", { name: /^(edit|modifier)$/i }).first().click();
    } },
  { name: "template-editor-picker", role: "teacher", path: "/courses/c1/templates", fold: true, act: async (p) => {
      await openTemplate(p);
      await p.getByRole("button", { name: /^(add questions|ajouter des questions)$/i }).first().click();
      // The question looked at (issue #207), docked beside the list at 1440.
      await p.getByRole("dialog").getByRole("button", { name: /^(Preview|Aperçu de) / }).nth(1).click();
      await p.waitForTimeout(800);
    } },
  { name: "template-editor-empty", role: "teacher", path: "/courses/c1", act: async (p) => {
      await p.getByRole("button", { name: /^(new template|nouveau modèle)$/i }).first().click();
      await p.getByRole("dialog").getByRole("textbox").first().fill("Examen de rattrapage");
      await p.getByRole("button", { name: /^(create template|créer le modèle)$/i }).click();
      await p.waitForURL(/\/templates\//);
      await p.waitForTimeout(600);
    } },
  { name: "template-editor-not-found", role: "teacher", path: "/templates/nope" },
  { name: "eval-new-from-template", role: "teacher", path: "/classrooms/r1", fold: true, act: (p) => p.getByRole("button", { name: /new evaluation|nouvelle évaluation/i }).first().click() },
  // F-EVAL-26: an instance behind its template — the list's badge, the
  // confirmation it opens, and the launch checklist's warning.
  { name: "classroom-template-behind", role: "teacher", path: "/classrooms/r1" },
  { name: "template-pull-confirm", role: "teacher", path: "/classrooms/r1", fold: true, act: async (p) => { await p.getByRole("button", { name: /from its template|depuis son modèle/i }).first().click(); } },
  { name: "launch-template-behind", role: "teacher", path: `/evaluations/${TEMPLATE_INSTANCE}?step=launch` },
  { name: "launch-template-pull-confirm", role: "teacher", path: `/evaluations/${TEMPLATE_INSTANCE}?step=launch`, fold: true, act: async (p) => { await p.getByRole("button", { name: /^(update…|mettre à jour…)$/i }).first().click(); } },
  { name: "eval-export", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: async (p) => { await p.getByRole("button", { name: /^actions$/i }).first().click(); await p.getByRole("menuitem", { name: /^(export|exporter)…$/i }).click(); } },
  // ADR-148: three variants set on the draft, then the running exam's, held since its opening.
  { name: "eval-export-variants", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^actions$/i }).first().click();
      await p.getByRole("menuitem", { name: /^(export|exporter)…$/i }).click();
      for (let i = 0; i < 2; i += 1) {
        await p.getByRole("button", { name: /one variant more|une variante de plus/i }).click();
        await p.waitForTimeout(300);
      }
    } },
  { name: "eval-export-locked", role: "teacher", path: `/evaluations/${PAPER_EXAM}?step=questions`, fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^actions$/i }).first().click();
      await p.getByRole("menuitem", { name: /^(export|exporter)…$/i }).click();
    } },
  { name: "eval-save-template", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: async (p) => { await p.getByRole("button", { name: /^actions$/i }).first().click(); await p.getByRole("menuitem", { name: /save as template|enregistrer comme modèle/i }).click(); } },
  { name: "teacher-home-hidden", role: "teacher", path: "/", act: (p) => p.getByRole("button", { name: /show hidden|afficher les masqués/i }).first().click() },
  // Keep the scene name for callers. "Hide for me" is now a single action
  // on the course card. Focus it to show its label without hiding the course.
  { name: "course-menu", role: "teacher", path: "/", fold: true, act: async (p) => {
      await gotIt(p);
      const name = /^(hide for me|masquer pour moi|für mich ausblenden|nascondi per me)$/i;
      await p.getByRole("button", { name }).first().focus();
      await p.getByText(name).first().waitFor();
    } },
  { name: "course-archived", role: "teacher", path: "/", act: (p) => p.getByRole("button", { name: /show archived|afficher les archivées/i }).first().click() },

  // Classroom. Two tabs: the roster and the evaluations. Without `?tab=` the
  // page opens on the evaluations, which is where the work is once the
  // classroom has students, so every roster scene names its tab.
  { name: "classroom", role: "teacher", path: "/classrooms/r1" },
  // The Activities tab, Grouped (one table per kind) and All (one table), projects included.
  { name: "classroom-grouped", role: "teacher", path: "/classrooms/r1?projects=1", ls: { "quiz-activities-layout": "grouped" }, act: async (p) => { await skipCoach(p); await gotIt(p); } },
  { name: "classroom-all", role: "teacher", path: "/classrooms/r1?projects=1", ls: { "quiz-activities-layout": "all" }, act: async (p) => { await skipCoach(p); await gotIt(p); } },
  // #787: the Activities tab's "Scheduled" filter, evaluations and projects at once.
  { name: "classroom-scheduled", role: "teacher", path: "/classrooms/r1?projects=1", act: async (p) => {
      // The classroom's tour and coach bubble would sit over the chip.
      await skipCoach(p);
      await gotIt(p);
      await p.getByRole("button", { name: /^(scheduled|planifiées)$/i }).click();
    } },
  // #864: the archived projects, behind "Show archived" at the foot of the tab.
  { name: "classroom-archived-projects", role: "teacher", path: "/classrooms/r1?projects=1&pjstates=1", act: async (p) => {
      await skipCoach(p);
      await gotIt(p);
      await p.getByRole("button", { name: /^(show archived|afficher les archivés)/i }).click();
    } },
  // #804: "Rename" from an evaluation row's menu, its one-field dialog.
  { name: "classroom-rename-evaluation", role: "teacher", path: "/classrooms/r1", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(actions for|actions pour)/i }).first().click();
      await p.getByRole("menuitem", { name: /^(rename|renommer)$/i }).click();
    } },
  // #153: the sidebar's Classrooms section, one label per row, on the
  // classroom whose name outgrows 240 px — and that row's tip.
  { name: "sidebar-classrooms", role: "teacher", path: "/classrooms/r4", fold: true },
  { name: "sidebar-classroom-tip", role: "teacher", path: "/classrooms/r4", fold: true, act: async (p) => {
      await p.getByRole("button", { name: "Prog-C-2026-2027-test", exact: true }).first().hover();
      await p.getByLabel(/internal name|nom interne/i).waitFor();
    await p.waitForTimeout(250); // the slide
    } },
  // #154: the course → classroom tree under "Courses", in its two states,
  // and a second course's row in "all" with its code's tip. The rows open the
  // course page (F-ORG-12), so the tip is hovered, not clicked.
  ...["active", "all"].map((state) => ({
    name: `sidebar-courses-${state}`, role: "teacher", path: "/classrooms/r4", fold: true,
    ls: { "quiz-courses-nav": state },
  })),
  { name: "sidebar-courses-all-tip", role: "teacher", path: "/classrooms/r4", fold: true, ls: { "quiz-courses-nav": "all" }, act: async (p) => {
      await p.getByRole("button", { name: "EMB", exact: true }).first().hover();
      await p.getByLabel(/internal name|nom interne/i).waitFor();
    await p.waitForTimeout(250); // the slide
    } },
  { name: "classroom-roster", role: "teacher", path: "/classrooms/r1?tab=roster" },
  { name: "classroom-empty", role: "teacher", path: "/classrooms/r1?empty=1&tab=roster", settle: 800 },
  { name: "classroom-error", role: "teacher", path: "/classrooms/r1?fail=1", settle: 2500 },
  { name: "classroom-loading", role: "teacher", path: "/classrooms/r1?slow=1", settle: 300 },
  { name: "classroom-roster-many", role: "teacher", path: "/classrooms/r1?tab=roster&many=1" },
  // ADR-041 (#317, slice 4): the classroom's Drill tab — the students'
  // activity and the mastery per concept, a student's weekly progression, the
  // drill on with nothing yet (r2) and the drill off (r3).
  { name: "classroom-drill", role: "teacher", path: "/classrooms/r1?tab=drill" },
  { name: "classroom-drill-student", role: "teacher", path: "/classrooms/r1?tab=drill", fold: true, act: async (p) => { await p.getByRole("button", { name: /^(Progression of|Progression de)/ }).first().click(); await p.getByText(/^(Reviews per week|Révisions par semaine)$/).first().waitFor(); } },
  // ADR-041 §8 amendment of 2026-10-14: the student's hours of the week, below the weekly charts of the sheet.
  { name: "classroom-drill-student-hours", role: "teacher", path: "/classrooms/r1?tab=drill", fold: true, act: async (p) => { await p.getByRole("button", { name: /^(Progression of|Progression de)/ }).first().click(); const h = p.getByText(/^(Hours of practice|Heures de révision)$/).first(); await h.waitFor(); const grid = p.getByRole("table", { name: /^(Hours of practice|Heures de révision)$/ }); await grid.waitFor(); await grid.evaluate((el) => el.scrollIntoView({ block: "center" })); } },
  { name: "classroom-drill-outside", role: "teacher", path: "/classrooms/r1?tab=drill", act: async (p) => { await p.getByRole("button", { name: /(Outside the course|Hors de la liste)/ }).click(); await p.getByText(/^(Without a concept|Sans notion)$/).first().waitFor(); } },
  // ADR-115: who revised which concept, and one student's rounds in their sheet.
  { name: "classroom-drill-revision", role: "teacher", path: "/classrooms/r1?tab=drill", fold: true, act: (p) => p.getByRole("heading", { name: /^(Targeted revision|Révision ciblée)$/ }).scrollIntoViewIfNeeded() },
  { name: "classroom-drill-student-revision", role: "teacher", path: "/classrooms/r1?tab=drill", fold: true, act: async (p) => { const most = p.getByRole("button", { name: /^(Targeted|Ciblée)$/ }); await most.click(); await most.click(); await p.getByRole("button", { name: /^(Progression of|Progression de)/ }).first().click(); const block = p.getByRole("dialog").getByText(/^(Targeted revision|Révision ciblée)$/); await block.waitFor(); await block.scrollIntoViewIfNeeded(); await p.waitForTimeout(400); } },
  { name: "classroom-drill-none", role: "teacher", path: "/classrooms/r2?tab=drill" },
  { name: "classroom-drill-off", role: "teacher", path: "/classrooms/r3?tab=drill" },
  // ADR-085 §8: the 2×2 per question is on `classroom-drill`; here no question has ten students yet.
  { name: "classroom-drill-unstated", role: "teacher", path: "/classrooms/r1?tab=drill&unstated=1" },
  { name: "classroom-import", role: "teacher", path: "/classrooms/r1?tab=roster", act: (p) => p.getByRole("button", { name: /add students/i }).first().click() },
  // ADR-133: the student search of the sheet, its list open on a name; then
  // a line added by its address alone, named by it on the roster.
  { name: "classroom-import-search", role: "teacher", path: "/classrooms/r1?tab=roster", fold: true, act: async (p) => { await p.getByRole("button", { name: /add students|ajouter des étudiants/i }).first().click(); await p.getByRole("combobox").fill("roch"); await p.getByRole("option").first().waitFor(); } },
  { name: "classroom-import-nameless", role: "teacher", path: "/classrooms/r1?tab=roster", fold: true, act: async (p) => { await p.getByRole("button", { name: /add students|ajouter des étudiants/i }).first().click(); await p.getByRole("combobox").fill("aaa.new@heig-vd.ch"); await p.getByText(/^(One student|Un étudiant)$/).click(); await p.waitForTimeout(400); await p.getByRole("button", { name: /^(Add|Ajouter)$/ }).click(); await p.waitForTimeout(600); await p.keyboard.press("Escape"); await p.waitForTimeout(1000); } },
  // #156: the period dialog — the months, the two semester presets, the label
  // — opened from the period beside the title (the header's overflow menu
  // left for the Settings tab, D24).
  { name: "classroom-period", role: "teacher", path: "/classrooms/r1", fold: true, act: (p) => p.getByRole("button", { name: /^(change period|changer la période)/i }).first().click() },
  // M3-10: the Projects group under the evaluations, and "New ▾" on a
  // connected classroom (r1) and on one that is not (r2: Project says so).
  { name: "classroom-projects", role: "teacher", path: "/classrooms/r1?projects=1" },
  { name: "classroom-new-menu", role: "teacher", path: "/classrooms/r1", fold: true, act: (p) => p.getByRole("button", { name: /^(new|nouveau)$/i }).first().click() },
  { name: "classroom-new-menu-unconnected", role: "teacher", path: "/classrooms/r2", fold: true, act: (p) => p.getByRole("button", { name: /^(new|nouveau)$/i }).first().click() },
  // F-PROJ-01 (M3-11): the new project, its three fields filled; with the
  // advanced options open; refused, the source gone (`?srcmissing=1`); and
  // on a classroom that is not connected (r2).
  { name: "project-new", role: "teacher", path: "/classrooms/r1/projects/new?projects=1", act: fillProject },
  {
    name: "project-new-advanced",
    role: "teacher",
    path: "/classrooms/r1/projects/new?projects=1",
    act: async (p) => {
      await fillProject(p);
      await p.getByRole("button", { name: /^(advanced options|options avancées)$/i }).click();
    },
  },
  // A scheduled publication: the start and the deadline on one calendar.
  {
    name: "project-new-scheduled",
    role: "teacher",
    path: "/classrooms/r1/projects/new?projects=1",
    act: async (p) => {
      await fillProject(p);
      await p.getByRole("button", { name: /^(advanced options|options avancées)$/i }).click();
      await p.getByText(/^(At a date|À une date)$/).click();
      await calendarDay(p, 8).click();
    },
  },
  {
    name: "project-new-refusal",
    role: "teacher",
    path: "/classrooms/r1/projects/new?projects=1&srcmissing=1",
    act: async (p) => {
      await fillProject(p);
      await p.getByRole("button", { name: /^(create|créer)$/i }).click();
      await p.getByText(/(can no longer be handed out|ne peut plus être distribué)/).waitFor();
    },
  },
  { name: "project-new-unconnected", role: "teacher", path: "/classrooms/r2/projects/new" },
  // F-PROJ-13 (M3-12): the project page. The published project, its rows in
  // every state; a row's sheet (runs, deadline and lock); the draft, Publish
  // its one action; Publish refused over students in no group
  // (`?unassigned=1`); the locked project, every repository frozen, released
  // with one score changed since (Release said in the header), the scale's
  // warning. `--width=390` gives the phone layout of each. A published
  // project's page is tabbed (F-PROJ-13 as amended 2026-10-13): `project` is
  // its Summary, `project-repos` and `project-settings` its other tabs,
  // `project-filter` a figure of the Summary opening Repositories filtered.
  { name: "project", role: "teacher", path: "/projects/pj-published?projects=1", settle: 2500 },
  { name: "project-repos", role: "teacher", path: "/projects/pj-published?projects=1&tab=repositories", settle: 2500 },
  { name: "project-settings", role: "teacher", path: "/projects/pj-published?projects=1&tab=settings", settle: 2500 },
  {
    name: "project-filter",
    role: "teacher",
    path: "/projects/pj-published?projects=1",
    settle: 2500,
    act: (p) => p.getByTestId("project-tiles").getByRole("button", { name: /(no commit|sans commit)/i }).click(),
  },
  { name: "project-staff-repo", role: "teacher", path: "/projects/pj-published?projects=1&staffrepo=1&tab=repositories", settle: 2500 },
  // #1147: Close project's confirmation (the deadline now, the lock, the grace).
  {
    name: "project-close",
    role: "teacher",
    path: "/projects/pj-published?projects=1",
    settle: 2500,
    fold: true,
    act: (p) => p.getByRole("button", { name: /^(Close project|Clôturer le projet)$/ }).click(),
  },
  // Beside the server's primary (Sync, the source ahead): red ink, no second fill.
  { name: "project-close-beside-sync", role: "teacher", path: "/projects/pj-published?projects=1&ahead=1", settle: 2500, fold: true },
  // ADR-132 §10: the Sync dialog — the list (the source ahead), nothing to
  // send, a refusal —, and the criteria project synced with a message after
  // its grading (the staff's notice and the message on the Source tile).
  ...[
    ["project-sync-dialog-criteria", `/projects/0190d3c4-0000-7000-8000-0000000000c2?projects=1&pjcriteria=1&ahead=1`],
    ["project-sync-dialog-empty", "/projects/pj-published?projects=1&ahead=1&syncempty=1"],
    ["project-sync-dialog-error", "/projects/pj-published?projects=1&ahead=1&distfail=1"],
  ].map(([name, path]) => ({
    name,
    role: "teacher",
    path,
    settle: 2500,
    fold: true,
    act: (p) => p.getByRole("button", { name: /^(Sync|Synchroniser)$/ }).first().click(),
  })),
  { name: "project-synced-criteria", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000c1?projects=1&pjcriteria=1", settle: 2500, fold: true },
  // ADR-137: a row opens its repository's page. The Repositories tab; a group's page during the project (no
  // primary, Open in workspace secondary, a member whose invitation expired, unattributed commits); a
  // frozen repository of the criteria project (Grade the primary); a student who has not accepted (members only).
  { name: "project-repos", role: "teacher", path: "/projects/pj-published?projects=1&tab=repositories", settle: 2500 },
  {
    name: "project-repo-open",
    role: "teacher",
    path: `/projects/${PJ_GROUP_LIVE}?projects=1&groups=1&codespace=1&tab=repositories`,
    settle: 2500,
    act: async (p) => {
      await p.locator("tbody tr").filter({ hasText: /Groupe 7/ }).first().locator("td").first().click();
      await p.getByRole("heading", { level: 1, name: /Groupe 7/ }).waitFor();
      await p.waitForTimeout(800);
    },
  },
  {
    name: "project-repo-criteria",
    role: "teacher",
    path: "/projects/0190d3c4-0000-7000-8000-0000000000c1?projects=1&pjcriteria=1&tab=repositories",
    settle: 2500,
    act: async (p) => {
      await p.locator("tbody tr").filter({ hasText: /\d+\/\d+/ }).first().locator("td").first().click();
      await p.getByRole("region", { name: /^(Members|Membres)/ }).waitFor();
      await p.waitForTimeout(800);
    },
  },
  {
    name: "project-repo-not-accepted",
    role: "teacher",
    path: "/projects/pj-published?projects=1&tab=repositories",
    settle: 2500,
    act: async (p) => {
      await p.locator("tbody tr").filter({ hasText: /(not accepted|non accepté)/ }).first().locator("td").first().click();
      await p.getByRole("region", { name: /^(Members|Membres)/ }).waitFor();
    },
  },
  // ADR-086 amendment 2026-12-17b: a live deadline changes in a dialog, written on Apply.
  {
    name: "project-deadline-dialog",
    role: "teacher",
    path: "/projects/pj-published?projects=1",
    settle: 2500,
    fold: true,
    act: (p) => p.getByRole("button", { name: /^(change the deadline|changer l'échéance)$/i }).click(),
  },
  {
    name: "project-checkpoint-date",
    role: "teacher",
    path: "/projects/pj-published?projects=1",
    settle: 2500,
    fold: true,
    act: async (p) => {
      await p.getByRole("region", { name: /^(lifecycle|cycle de vie)$/i }).getByRole("button", { name: /^(add|ajouter)$/i }).click();
      await p.getByRole("dialog").getByText(/^(A date|Une date)$/).click();
    },
  },
  // ADR-127: the draft holds a date to come, so its one button is Schedule.
  { name: "project-draft", role: "teacher", path: "/projects/pj-draft?projects=1" },
  // A manual publication's deadline alone, one instant on the same calendar.
  { name: "project-draft-manual", role: "teacher", path: "/projects/pj-draft?projects=1", act: (p) => p.getByText(/^(Now|Maintenant)$/).click() },
  // ADR-131 §13: the draft's Gradebook row on a course with components, and its dialog.
  { name: "project-draft-gradebook-edit", role: "teacher", path: "/projects/pj-draft?projects=1&components=1", fold: true, act: (p) => p.getByRole("button", { name: /^(edit|modifier)$/i }).first().click() },
  // ADR-127: the scheduled project, its form kept, no primary, Publish now and Cancel schedule beside the title.
  { name: "project-scheduled", role: "teacher", path: "/projects/pj-scheduled?projects=1" },
  // ADR-106 §8: the grading screen of a project graded by criteria
  // (`?pjcriteria=1`), on the first repository to validate, its second
  // criterion's rationale unfolded, the tests' CI output and the repository's
  // history (ADR-119 §8: a merge, two declared authors) unfolded too (the
  // guide's `mock-project-grading-{light,dark}`); the open project's empty state.
  {
    name: "project-grading",
    role: "teacher",
    path: "/projects/0190d3c4-0000-7000-8000-0000000000c1/grading?projects=1&pjcriteria=1",
    settle: 1500,
    act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /^(Rationale|Justification)$/ }).nth(1).click();
      await p.getByRole("button", { name: /^(CI output|Sortie de la CI)$/ }).first().click();
      await p.locator("pre").first().waitFor();
      await p.getByRole("button", { name: /(Repository history|Historique du dépôt)/ }).click();
      await p.getByTestId("commit-graph").waitFor();
      await p.evaluate(() => window.scrollTo(0, 0));
    },
  },
  // ADR-132 §5, §6: the latest CI pass's line, its replaced files unfolded; then a Regrade's confirmation (schema 3).
  {
    name: "project-grading-regrade",
    role: "teacher",
    path: "/projects/0190d3c4-0000-7000-8000-0000000000c1/grading?projects=1&pjcriteria=1",
    settle: 1500,
    act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /(replaced by the distribution's version|remplacés? par la version de la distribution)/ }).click();
      await p.getByRole("button", { name: /^(More actions|Plus d'actions)$/ }).click();
      await p.getByRole("menuitem", { name: /^(Regrade this repository|Recorriger ce dépôt)$/ }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  // #1145: a Regrade under way (`?regrading=1`): the rail flags the repositories whose CI or AI is not back,
  // the one on screen says what it waits for, Validate held.
  {
    name: "project-grading-in-flight",
    role: "teacher",
    path: "/projects/0190d3c4-0000-7000-8000-0000000000c1/grading?projects=1&pjcriteria=1&regrading=1",
    settle: 1500,
    act: async (p) => {
      await skipCoach(p);
      await p.getByRole("navigation", { name: /^(Repositories|Dépôts)$/ }).getByRole("button", { name: /(grading in progress|correction en cours)/ }).first().click();
      await p.getByTestId("grading-in-flight").waitFor();
    },
  },
  { name: "project-grading-empty", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000c2/grading?projects=1&pjcriteria=1" },
  // Its project page: Grade, the primary action while a repository is to
  // validate; its Grading tab (the statistics of the validated repositories
  // over the matrix, folded by section; then `code` unfolded) and its
  // Settings tab (the criteria's rows).
  { name: "project-criteria", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000c1?projects=1&pjcriteria=1", settle: 2500, fold: true },
  { name: "project-matrix", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000c1?projects=1&pjcriteria=1&tab=grading", settle: 2500 },
  // Its Repositories tab (owner, 2026-11-18): the CI's rate as a ring and no grade while the CI alone scored
  // (open; frozen, not validated), the grade once validated.
  { name: "project-repos-criteria-live", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000c2?projects=1&pjcriteria=1&tab=repositories", settle: 2500 },
  { name: "project-repos-criteria-final", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000c1?projects=1&pjcriteria=1&tab=repositories", settle: 2500 },
  {
    name: "project-matrix-open",
    role: "teacher",
    path: "/projects/0190d3c4-0000-7000-8000-0000000000c1?projects=1&pjcriteria=1&tab=grading",
    settle: 2500,
    act: (p) => p.getByRole("table").getByRole("button", { name: /^code/ }).click(),
  },
  // ADR-135: the grade adjustment, opened from the mark of an adjusted row (a delta), then of a pin whose base moved.
  ...[0, 1].map((n) => ({
    name: n === 0 ? "project-grade-adjust" : "project-grade-adjust-moved",
    role: "teacher",
    path: "/projects/0190d3c4-0000-7000-8000-0000000000c1?projects=1&pjcriteria=1&tab=grading",
    settle: 2500,
    fold: true,
    act: (p) => p.getByTestId("matrix-mark").filter({ has: p.getByTestId("grade-adjusted") }).nth(n).click(),
  })),
  { name: "project-criteria-settings", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000c1?projects=1&pjcriteria=1&tab=settings", settle: 2500 },
  // ADR-139 §13: a released project graded by criteria, contested — the Grading tab's window line, the
  // contested filter and the marks; the grading screen on a contested repository, the owner's answer
  // with new points (and in French, not kept), an assistant's held writes; the window's days in Settings.
  { name: "project-contest-matrix", role: "teacher", path: `/projects/${PJ_RELEASED}?projects=1&pjcriteria=1&tab=grading&filter=contested`, settle: 2500 },
  { name: "project-contest-answer", role: "teacher", path: `/projects/${PJ_RELEASED}/grading?projects=1&pjcriteria=1`, settle: 2500, fold: true, act: (p) => answerProjectContestation(p) },
  { name: "project-contest-answer-fr", role: "teacher", lang: "fr", path: `/projects/${PJ_RELEASED}/grading?projects=1&pjcriteria=1`, settle: 2500, fold: true, act: (p) => answerProjectContestation(p) },
  { name: "project-contest-removed", role: "teacher", path: `/projects/${PJ_RELEASED}/grading?projects=1&pjcriteria=1`, settle: 2500, fold: true, act: (p) => scrollToContestations(p) },
  { name: "project-contest-assistant", role: "teacher", path: `/projects/${PJ_RELEASED}/grading?projects=1&pjcriteria=1&assistant=1`, settle: 2500, act: (p) => walkToContestation(p, () => p.getByText(/(Teacher role's|rôle Enseignant)/).first()) },
  // ADR-139 §14: an AI assistant's proposal on a criterion (points and rationale), and the batch's dialog.
  { name: "project-contest-proposal", role: "teacher", path: `/projects/${PJ_RELEASED}/grading?projects=1&pjcriteria=1`, settle: 2500, fold: true, act: (p) => walkToProposal(p) },
  { name: "project-contest-proposal-fr", role: "teacher", lang: "fr", path: `/projects/${PJ_RELEASED}/grading?projects=1&pjcriteria=1`, settle: 2500, fold: true, act: (p) => walkToProposal(p) },
  { name: "project-contest-batch", role: "teacher", path: `/projects/${PJ_RELEASED}?projects=1&pjcriteria=1&tab=grading&filter=contested`, settle: 2500, fold: true, act: (p) => p.getByRole("button", { name: /^(Confirm the proposals|Confirmer les propositions)/ }).click() },
  { name: "project-contest-settings", role: "teacher", path: `/projects/${PJ_RELEASED}?projects=1&pjcriteria=1&tab=settings`, settle: 2500, fold: true },
  { name: "project-contest-draft-days", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000c2?projects=1&pjcriteria=1&tab=settings", settle: 2500, fold: true },
  {
    name: "project-unassigned",
    role: "teacher",
    path: "/projects/pj-draft?projects=1&unassigned=1",
    act: async (p) => {
      await p.getByRole("button", { name: /^(publish|publier)$/i }).click();
      await p.getByText(/(Cannot publish|Publication impossible)/).waitFor();
    },
  },
  // F-PROJ-12 (M3-07): the source ahead — Sync the header's one button, the last sync's counts,
  // the rows' pull requests.
  { name: "project-sync-banner", role: "teacher", path: "/projects/pj-published?projects=1&ahead=1", settle: 2500 },
  { name: "project-locked", role: "teacher", path: "/projects/pj-locked?projects=1", settle: 2500 },
  // Frozen, every score final, the release awaited: the `graded` badge and Release as the one action (ADR-104).
  { name: "project-graded", role: "teacher", path: "/projects/pj-graded?projects=1", settle: 2500 },
  // F-PROJ-13, the states nobody else can look at (`?pjstates=1`): archived (writes withheld), published and
  // nobody accepted, graded `none` (no Score, no checkpoints, no Release), a draft with no distribution.
  { name: "project-archived", role: "teacher", path: "/projects/pj-archived?projects=1&pjstates=1", settle: 2500 },
  { name: "project-nobody", role: "teacher", path: "/projects/pj-nobody?projects=1&pjstates=1&tab=repositories", settle: 2500 },
  { name: "project-ungraded", role: "teacher", path: "/projects/pj-ungraded?projects=1&pjstates=1", settle: 2500 },
  { name: "project-draft-nodist", role: "teacher", path: "/projects/pj-nodist?projects=1&pjstates=1" },
  // ADR-047 (M6-06, `?codespace=1`): the workspace section — an online project
  // whose mode a launch froze, with its open workspaces; a draft whose mode the
  // owner with the grant may set; the same draft for an assistant (refused).
  { name: "project-workspace", role: "teacher", path: "/projects/pj-published?projects=1&codespace=1", settle: 2500 },
  { name: "project-workspace-draft", role: "teacher", path: "/projects/pj-draft?projects=1&codespace=1" },
  // ADR-119 §9: the Settings tab with the work mode, its control aligned right like the other options'.
  { name: "project-settings-workspace", role: "teacher", path: "/projects/pj-published?projects=1&codespace=1&tab=settings", settle: 2500 },
  { name: "project-workspace-assistant", role: "teacher", path: "/projects/pj-draft?projects=1&codespace=1&assistant=1" },
  // ADR-149 (`?hybrid=1`): Own tools | Either | Online workspace — Either picked on a draft (no device level, the
  // image kept), and the published project at Either, frozen by a launch, with its open workspaces.
  {
    name: "project-workspace-either",
    role: "teacher",
    path: "/projects/pj-draft?projects=1&codespace=1",
    act: async (p) => {
      await p.getByRole("button", { name: /^(advanced options|options avancées)/i }).first().click();
      await p.getByText(/^(either|au choix)$/i).first().click();
      await p.waitForTimeout(500);
    },
  },
  { name: "project-settings-workspace-either", role: "teacher", path: "/projects/pj-published?projects=1&codespace=1&hybrid=1&tab=settings", settle: 2500 },
  // ADR-147: an owner's Open in workspace beside the distribution's link, its tooltip shown.
  {
    name: "project-distribution-workspace",
    role: "teacher",
    path: "/projects/pj-draft?projects=1&codespace=1",
    fold: true,
    act: (p) => p.getByRole("button", { name: /read-only|lecture seule/i }).hover(),
  },
  // D21 (M6-07): a project under Safe Exam Browser, synced like an online one.
  { name: "project-workspace-seb", role: "teacher", path: "/projects/pj-draft-manual?projects=1&codespace=1" },
  // ADR-089 (M6-11e): Own tools | Online workspace, and under it the exam's Allowed devices. At Any (picked on
  // screen) and at Kiosk only (`?pjkiosk=1`), with the station levels offered (`?kioskprojects=1`) and not.
  ...[
    ["project-devices-any", "", true],
    ["project-devices-any-nokiosk", "", false],
    ["project-devices-kiosk", "&pjkiosk=1", true],
    ["project-devices-kiosk-nokiosk", "&pjkiosk=1", false],
  ].map(([name, level, offered]) => ({
    name,
    role: "teacher",
    path: `/projects/pj-draft-manual?projects=1&codespace=1${level}${offered ? "&kioskprojects=1" : ""}`,
    // The draft's setting is under its Advanced options.
    act: async (p) => {
      await p.getByRole("button", { name: /^(advanced options|options avancées)/i }).first().click();
      if (!level) await p.getByText(/^(any device|tout appareil)$/i).first().click();
      await p.waitForTimeout(500);
    },
  })),
  // ADR-129 §11 (`?codespace=1`): the staff's *Open in workspace* — the rows' last column (none on a repository
  // being created or deleted) and the repository page's secondary button (ADR-137). The column is a desktop one:
  // under `@2xl` it is dropped and the action is the page's, which a 390 px run of the table scene shows.
  { name: "project-open-in-workspace", role: "teacher", path: "/projects/pj-published?projects=1&codespace=1&tab=repositories", settle: 2500 },
  {
    name: "project-open-in-workspace-page",
    role: "teacher",
    path: "/projects/pj-published?projects=1&codespace=1&tab=repositories",
    fold: true,
    settle: 2500,
    act: async (p) => {
      await p.locator("tbody tr").filter({ hasText: /\d+\/\d+/ }).first().locator("td").first().click();
      await p.getByRole("region", { name: /^(Members|Membres)/ }).waitFor();
    },
  },
  // M3-12b: the page of the repository whose score is the teacher's (the
  // final review received); M3-12c: the locked project not
  // yet released (`?unreleased=1`), Release its one action and its
  // confirmation, then the header once released.
  {
    name: "project-grades",
    role: "teacher",
    path: "/projects/pj-locked?projects=1&tab=repositories",
    fold: true,
    settle: 2500,
    act: (p) => p.locator("tbody tr").filter({ hasText: /(teacher|enseignant)/ }).first().locator("td").first().click(),
  },
  {
    name: "project-release",
    role: "teacher",
    path: "/projects/pj-locked?projects=1&unreleased=1",
    settle: 2500,
    act: async (p) => {
      await p.getByRole("button", { name: /^(release scores|publier les scores)$/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  // ADR-145: a lab test sat under SEB, released, its repositories still closed — the primary, its
  // confirmation, then the Repositories tab once open (the line and Close access, "nothing to open").
  { name: "project-seb-closed", role: "teacher", path: "/projects/pj-seb?projects=1", settle: 2500, fold: true },
  {
    name: "project-seb-open-confirm",
    role: "teacher",
    path: "/projects/pj-seb?projects=1",
    settle: 2500,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(open repositories|ouvrir les dépôts)$/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  {
    name: "project-seb-opened",
    role: "teacher",
    path: "/projects/pj-seb?projects=1&tab=repositories",
    settle: 2500,
    act: async (p) => {
      await p.getByRole("button", { name: /^(open repositories|ouvrir les dépôts)$/i }).click();
      await p.getByRole("dialog").getByRole("button", { name: /^(open repositories|ouvrir les dépôts)$/i }).click();
      await p.getByTestId("repos-access").waitFor();
    },
  },
  {
    name: "project-seb-close-confirm",
    role: "teacher",
    path: "/projects/pj-seb?projects=1&tab=repositories",
    settle: 2500,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(open repositories|ouvrir les dépôts)$/i }).click();
      await p.getByRole("dialog").getByRole("button", { name: /^(open repositories|ouvrir les dépôts)$/i }).click();
      await p.getByRole("button", { name: /^(close access|refermer l'accès)$/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  {
    name: "project-released",
    role: "teacher",
    path: "/projects/pj-locked?projects=1&unreleased=1",
    settle: 2500,
    act: async (p) => {
      await p.getByRole("button", { name: /^(release scores|publier les scores)$/i }).click();
      await p.getByRole("dialog").getByRole("button", { name: /^(release|publier)$/i }).click();
      await p.getByText(/^(Scores released on|Scores publiés le)/).waitFor();
    },
  },
  // F-PROJ-21 (M3-09c): the notices of a re-read — the fake stream moves the
  // repositories 2.5 s in and hints `projects`; the toasts stand six seconds.
  { name: "project-notices", role: "teacher", path: "/projects/pj-published?projects=1&notices=1", settle: 4500 },
  // ADR-070 (M3-16a): the classroom's Groups tab — empty, then three sets,
  // one named by a project —, a set's page in each state (some students in
  // no group and a group above its maximum, everyone placed, empty, an
  // archived classroom's, a class of 120), a student selected for click
  // then click, the Undo toast after a move, the random formation; the new
  // project's group work, and a draft group project with and without its set.
  { name: "classroom-groups-empty", role: "teacher", path: "/classrooms/r1/groups" },
  { name: "classroom-groups", role: "teacher", path: "/classrooms/r1/groups?groups=1&projects=1" },
  // The French words of the sets (2026-11-17): « Nouveau groupe », never « répartition ».
  { name: "classroom-groups-fr", role: "teacher", path: "/classrooms/r1/groups?groups=1&projects=1", lang: "fr" },
  { name: "group-set-fr", role: "teacher", path: `${SET_FINAL}?groups=1&projects=1`, lang: "fr" },
  // M5-04 (F-GBOOK): the classroom's Grades tab. The teacher's matrix (an a1.0
  // cell, a column not released, the mean), a cell's menu, a column's menu,
  // a classroom without a gradebook (the empty state); the student's own cells
  // (grade, a1.0, indicative, grade not shared, the published mean).
  { name: "classroom-grades", role: "teacher", path: "/classrooms/r1/grades" },
  {
    name: "classroom-grades-cell-menu",
    role: "teacher",
    path: "/classrooms/r1/grades",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(marks for|marques pour) /i }).first().click();
      await p.getByRole("menu").waitFor();
    },
  },
  {
    name: "classroom-grades-column-menu",
    role: "teacher",
    path: "/classrooms/r1/grades",
    fold: true,
    act: async (p) => {
      await p.getByRole("columnheader").nth(1).getByRole("button").click();
      await p.getByRole("menu").waitFor();
    },
  },
  {
    name: "classroom-grades-weight",
    role: "teacher",
    path: "/classrooms/r1/grades",
    fold: true,
    act: async (p) => {
      await p.getByRole("columnheader").nth(1).getByRole("button").click();
      await p.getByRole("menuitem", { name: /weight|poids|pondération/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  { name: "classroom-grades-empty", role: "teacher", path: "/classrooms/r2/grades" },
  // ADR-150: the class insights, a page of the Grades tab, in its states. The
  // first-visit coach would sit over the first tile: dismissed in each.
  { name: "classroom-insights", role: "teacher", path: "/classrooms/r1/grades/insights", act: calm },
  { name: "classroom-insights-components", role: "teacher", path: "/classrooms/r1/grades/insights?components=1", act: calm },
  {
    name: "classroom-insights-student",
    role: "teacher",
    path: "/classrooms/r1/grades/insights?components=1",
    act: async (p) => {
      await calm(p);
      // The students table is last on the page (the charts' hidden tables name her too).
      await p.getByRole("row", { name: /Emma Ducret/ }).last().click();
    },
  },
  {
    name: "classroom-insights-cell",
    role: "teacher",
    path: "/classrooms/r1/grades/insights",
    act: async (p) => {
      await calm(p);
      await p.getByRole("button", { name: /^(retakes and mean|nouv\. tentatives et moyenne)/i }).click();
    },
  },
  { name: "classroom-insights-hidden", role: "teacher", path: "/classrooms/r1/grades/insights", ls: { "quiz-insights-names": "hidden" }, act: calm },
  { name: "classroom-insights-partial", role: "teacher", path: "/classrooms/r3/grades/insights", act: calm },
  { name: "classroom-insights-empty", role: "teacher", path: "/classrooms/r1/grades/insights?empty=1", act: calm },
  { name: "classroom-insights-failed", role: "teacher", path: "/classrooms/r1/grades/insights?fail=1", act: calm },
  { name: "classroom-insights-many", role: "teacher", path: "/classrooms/r1/grades/insights?many=1", act: calm },
  // ADR-151: the course owner's unlock of the rows for one assistant (the mock's `MOCK_ASSISTANT`), and the standing unlocks.
  { name: "classroom-insights-unlock", role: "teacher", path: `/classrooms/r1/grades/insights/unlock?connection=${UNLOCK_REF}`, act: calm },
  {
    name: "classroom-insights-unlock-granted",
    role: "teacher",
    path: `/classrooms/r1/grades/insights/unlock?connection=${UNLOCK_REF}`,
    act: async (p) => {
      await calm(p);
      await p.getByRole("button", { name: /^(unlock|débloquer)$/i }).click();
    },
  },
  { name: "classroom-insights-unlock-notfound", role: "teacher", path: "/classrooms/r1/grades/insights/unlock?connection=o.00000000-0000-4000-8000-000000000404", act: calm },
  { name: "classroom-insights-unlock-notowner", role: "teacher", path: `/classrooms/r1/grades/insights/unlock?connection=${UNLOCK_REF}&assistant=1`, act: calm },
  { name: "classroom-insights-unlocked", role: "teacher", path: "/classrooms/r1/grades/insights?unlocked=1", act: calm },
  { name: "classroom-grades-student", role: "student", path: "/classrooms/r1/grades" },
  // ADR-131: the same tab on a course with components of the mean
  // (`?components=1`): each head names its component, a counted column in
  // none wears the warning (and the line above counts it), a mean per
  // component before the mean; a column's settings, "Counts in" and the
  // weight; the student's tab by component, the mean published and not.
  { name: "classroom-grades-components", role: "teacher", path: "/classrooms/r1/grades?components=1" },
  {
    name: "classroom-grades-column-settings",
    role: "teacher",
    path: "/classrooms/r1/grades?components=1",
    fold: true,
    act: async (p) => {
      await p.getByRole("columnheader").nth(1).getByRole("button").click();
      await p.getByRole("dialog").waitFor();
    },
  },
  {
    name: "classroom-grades-column-no-component",
    role: "teacher",
    path: "/classrooms/r1/grades?components=1",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^Test éclair/ }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  { name: "classroom-grades-student-components", role: "student", path: "/classrooms/r1/grades?components=1" },
  { name: "classroom-grades-student-components-unpublished", role: "student", path: "/classrooms/r1/grades?components=1&unpublished=1" },
  { name: "group-set", role: "teacher", path: `${SET_FINAL}?groups=1&projects=1` },
  { name: "group-set-placed", role: "teacher", path: `${SET_PAIRS}?groups=1&projects=1` },
  { name: "group-set-empty", role: "teacher", path: `${SET_EMPTY}?groups=1` },
  { name: "group-set-archived", role: "teacher", path: `${SET_ARCHIVED}?groups=1` },
  { name: "group-set-many", role: "teacher", path: `${SET_PAIRS}?groups=1&many=1` },
  // ADR-086 amendment 2026-12-17b: the opening's date on the calendar, the maximum beside it.
  {
    name: "group-set-open-dialog",
    role: "teacher",
    path: `${SET_FINAL}?groups=1`,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(more actions|plus d'actions)$/i }).click();
      // The set is open already: its opening is changed in the same dialog.
      await p.getByRole("menuitem", { name: /^(change the opening|modifier l'ouverture)/i }).click();
    },
  },
  {
    name: "group-set-selected",
    role: "teacher",
    path: `${SET_FINAL}?groups=1`,
    fold: true,
    act: (p) => p.getByRole("region", { name: /^(no group|sans groupe)$/i }).getByRole("button", { pressed: false }).first().click(),
  },
  {
    name: "group-set-undo",
    role: "teacher",
    path: `${SET_FINAL}?groups=1`,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(move|déplacer) .+(to|vers)…$/i }).first().click();
      await p.getByRole("menuitem", { name: /^(Group|Groupe) 5$/ }).click();
      await p.getByRole("button", { name: /^(undo|annuler)$/i }).waitFor();
    },
  },
  {
    name: "group-set-random",
    role: "teacher",
    path: `${SET_FINAL}?groups=1`,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(form at random|répartir au hasard)$/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  // F-PROJ-22 (M3-17): the set opened to its students — the banner, the
  // dialog that opens it.
  {
    name: "group-set-open-dialog",
    role: "teacher",
    path: `${SET_PAIRS}?groups=1`,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(more actions|plus d'actions)$/i }).click();
      await p.getByRole("menuitem", { name: /^(open to students|ouvrir aux étudiants)…$/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  {
    name: "project-new-groups",
    role: "teacher",
    path: "/classrooms/r1/projects/new?projects=1&groups=1",
    act: async (p) => {
      await fillProject(p);
      await p.getByRole("button", { name: /^(advanced options|options avancées)$/i }).click();
      await p.getByRole("switch", { name: /^(groups|groupes)$/i }).click();
      await p.getByLabel(/^(group set|groupes)$/i).selectOption({ index: 1 });
    },
  },
  {
    name: "project-group-noset",
    role: "teacher",
    path: "/projects/pj-draft?projects=1&groups=1",
    act: async (p) => {
      await p.getByRole("button", { name: /^(publish|publier)$/i }).click();
      await p.getByText(/(Choose a group set first|Choisissez d'abord les groupes)/).first().waitFor();
    },
  },
  { name: "project-group", role: "teacher", path: "/projects/0190d3c4-0000-7000-8000-0000000000b4?projects=1&groups=1" },
  // M3-16b: a move reaching a following project's repositories, confirmed
  // first; a published group project's rows per group (an access to
  // revoke); a stopped one drifted from its set, and its resync's dialog.
  {
    name: "group-set-confirm",
    role: "teacher",
    path: `${SET_PAIRS}?groups=1&projects=1`,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(move|déplacer) .+(to|vers)…$/i }).first().click();
      await p.getByRole("menuitem", { name: /^(Group|Groupe) 2$/ }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  { name: "project-group-rows", role: "teacher", path: `/projects/${PJ_GROUP_LIVE}?projects=1&groups=1&tab=repositories` },
  // The former group sheet is now the repository page (ADR-137). Show the
  // expired invitation and the action that resends it to the missing member.
  {
    name: "project-group-sheet",
    role: "teacher",
    path: `/projects/${PJ_GROUP_LIVE}?projects=1&groups=1&tab=repositories`,
    fold: true,
    act: async (p) => {
      await p.getByText(/^Groupe 7$/).first().click();
      const members = p.locator('section[aria-labelledby="repo-members"]');
      await members.getByRole("button", { name: /^(resend|renvoyer|erneut senden|invia di nuovo)$/i }).waitFor();
      await members.getByText(/^(invitation expired|invitation expirée|einladung abgelaufen|invito scaduto)$/i)
        .filter({ visible: true }).waitFor();
      // Keep the invitation above the fixed bottom navigation on a phone.
      await members.evaluate((section) => section.scrollIntoView({ block: "center", behavior: "instant" }));
    },
  },
  { name: "project-group-drift", role: "teacher", path: `/projects/${PJ_GROUP_STOPPED}?projects=1&groups=1` },
  {
    name: "project-group-resync-confirm",
    role: "teacher",
    path: `/projects/${PJ_GROUP_STOPPED}?projects=1&groups=1`,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(resync with the set|réappliquer les groupes)$/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  {
    name: "project-group-unassigned",
    role: "teacher",
    path: "/projects/0190d3c4-0000-7000-8000-0000000000b4?projects=1&groups=1&unassigned=1",
    act: async (p) => {
      await p.getByRole("button", { name: /^(publish|publier)$/i }).click();
      await p.getByRole("link", { name: /^(place these students|placer ces étudiants)$/i }).waitFor();
    },
  },
  // F-ORG-13 (D24, M2-07): the Settings tab. A classroom that is not
  // connected (r2, its course's organization suggested): "Connect to GitHub"
  // is the one accent, and the connect sheet it opens; PRG1-2026 connected,
  // every check green, then with the warning (free plan) and
  // with its organization gone from GitHub; the rename dialog.
  { name: "classroom-settings", role: "teacher", path: "/classrooms/r2/settings" },
  { name: "classroom-settings-github-connect", role: "teacher", path: "/classrooms/r2/settings?connect=1", fold: true },
  { name: "classroom-settings-github-connect-installed", role: "teacher", path: "/classrooms/r2/settings?connect=1&installed=0190d3c4-0000-7000-8000-00000000a002", fold: true },
  // ADR-100: no organization open to the course, the sheet says who opens one.
  { name: "classroom-settings-github-connect-not-granted", role: "teacher", path: "/classrooms/r2/settings?ghnogrant=1&connect=1", fold: true },
  // ADR-068: an assistant of the course keeps Archive and has no Delete.
  { name: "classroom-settings-assistant", role: "teacher", path: "/classrooms/r1/settings?assistant=1" },
  { name: "classroom-settings-github-installed", role: "teacher", path: "/classrooms/r1/settings" },
  { name: "classroom-settings-github-checks-warn", role: "teacher", path: "/classrooms/r1/settings?ghwarn=1" },
  { name: "classroom-settings-github-org-missing", role: "teacher", path: "/classrooms/r1/settings?ghmissing=1" },
  { name: "classroom-settings-rename", role: "teacher", path: "/classrooms/r1/settings", fold: true, act: (p) => p.getByRole("button", { name: /^(rename|renommer)$/i }).first().click() },
  // ADR-141: deleting what holds students' work is refused, the archive
  // offered — a classroom (Archive), a course (Close only), a project
  // (Archive), and an evaluation's Delete greyed out with its reason.
  {
    name: "delete-refused-classroom",
    role: "teacher",
    path: "/classrooms/r1/settings",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(delete classroom|supprimer la classe)$/i }).click();
      await p.getByRole("dialog").getByRole("button", { name: /^(delete|supprimer)$/i }).click();
      await p.getByRole("dialog", { name: /deletion refused|suppression refusée/i }).waitFor();
    },
  },
  {
    name: "delete-refused-course",
    role: "teacher",
    path: "/courses/c1/settings",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(delete course|supprimer le cours)$/i }).click();
      await p.getByRole("dialog").getByRole("button", { name: /^(delete|supprimer)$/i }).click();
      await p.getByRole("dialog", { name: /deletion refused|suppression refusée/i }).waitFor();
    },
  },
  {
    name: "delete-refused-project",
    role: "teacher",
    path: "/projects/pj-graded?projects=1",
    settle: 2500,
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(more actions|plus d'actions)$/i }).first().click();
      await p.getByRole("menuitem", { name: /^(delete project|supprimer le projet)$/i }).click();
      const dialog = p.getByRole("dialog");
      await dialog.getByRole("textbox").fill("Labo 0 — prise en main");
      await dialog.getByRole("button", { name: /^(delete|supprimer)$/i }).click();
      await p.getByRole("dialog", { name: /deletion refused|suppression refusée/i }).waitFor();
    },
  },
  {
    name: "delete-refused-evaluation",
    role: "teacher",
    path: "/classrooms/r1",
    fold: true,
    act: (p) => p.getByRole("button", { name: /^(actions|more actions|plus d'actions)/i }).first().click(),
  },
  // F-JRN-01 to F-JRN-05 (M4-05, M4-09): the Journal section. PRG1-2026
  // (r1) is connected and has no journal by default: the mode's segmented
  // control, In Quiz chosen (`journal-settings-mode`), In a GitHub
  // repository chosen, and chosen on r2, not connected (the "needs the
  // GitHub connection" line). `?journal=1` gives r1 a Quiz-mode journal,
  // `?journalgithub=1` a GitHub-mode one, `?journalerror=1` a GitHub-mode
  // one whose last synchronisation failed. Removing a Quiz-mode journal
  // with pages asks for the classroom's name (`journal-remove-quiz`).
  { name: "journal-settings-mode", role: "teacher", path: "/classrooms/r1/settings" },
  { name: "classroom-settings-journal-none", role: "teacher", path: "/classrooms/r1/settings", act: chooseGithubMode },
  { name: "journal-settings-mode-not-connected", role: "teacher", path: "/classrooms/r2/settings", act: chooseGithubMode },
  { name: "classroom-settings-journal-create", role: "teacher", path: "/classrooms/r1/settings", fold: true, act: async (p) => { await chooseGithubMode(p); await p.getByRole("button", { name: /^(create…|créer…)$/i }).click(); } },
  { name: "classroom-settings-journal-name-taken", role: "teacher", path: "/classrooms/r1/settings", fold: true, act: journalNameTaken },
  { name: "classroom-settings-journal-use", role: "teacher", path: "/classrooms/r1/settings", fold: true, act: journalUse },
  { name: "classroom-settings-journal-set", role: "teacher", path: "/classrooms/r1/settings?journal=1" },
  { name: "classroom-settings-journal-set-github", role: "teacher", path: "/classrooms/r1/settings?journal=1&journalgithub=1" },
  { name: "classroom-settings-journal-sync-error", role: "teacher", path: "/classrooms/r1/settings?journal=1&journalerror=1" },
  { name: "journal-remove-quiz", role: "teacher", path: "/classrooms/r1/settings?journal=1", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(remove…|retirer…)$/i }).click();
      await p.getByLabel(/^(type|tapez) PRG1-2026/i).fill("PRG1-20");
    } },
  { name: "classroom-settings-journal-remove", role: "teacher", path: "/classrooms/r1/settings?journal=1&journalgithub=1", fold: true, act: (p) => p.getByRole("button", { name: /^(remove…|retirer…)$/i }).click() },
  { name: "classroom-settings-delete-journal", role: "teacher", path: "/classrooms/r1/settings?journal=1", fold: true, act: async (p) => {
      await p.getByText(/pages, written and kept in Quiz|pages, écrites et conservées dans Quiz/).waitFor();
      await p.getByRole("button", { name: /^(delete classroom|supprimer la classe)/i }).click();
    } },
  // F-JRN-07 (M4-05, M4-09): the teacher's Journal tab, its staff bar: Quiz
  // mode (Edit, the Pages menu opened), GitHub mode (Edit on GitHub, Refresh
  // just clicked).
  { name: "classroom-journal-teacher", role: "teacher", path: "/classrooms/r1/journal?journal=1" },
  { name: "journal-quiz-pages-menu", role: "teacher", path: `${JOURNAL_EDIT}?journal=1`, fold: true, act: (p) => p.getByRole("button", { name: /^(pages)$/i }).click() },
  { name: "journal-github-readonly", role: "teacher", path: `${JOURNAL_EDIT}?journal=1&journalgithub=1` },
  { name: "classroom-journal-teacher-refreshing", role: "teacher", path: "/classrooms/r1/journal?journal=1&journalgithub=1", fold: true, act: (p) => p.getByRole("button", { name: /^(refresh|actualiser)$/i }).click() },
  { name: "classroom-row-menu", role: "teacher", path: "/classrooms/r1?tab=roster", fold: true, act: (p) => openRowMenu(p, /^Actions for /) },
  // ADR-034: an admin's row menu offers the impersonation link — with Super
  // Powers on (ADR-054); the private window it opens shows the student's
  // portal under the mode banner.
  { name: "classroom-row-menu-admin", role: "admin", path: "/classrooms/r1?tab=roster&superpowers=1", fold: true, act: (p) => openRowMenu(p, /^Actions for /) },
  { name: "impersonation-link", role: "admin", path: "/classrooms/r1?tab=roster&superpowers=1", fold: true, act: async (p) => {
      await openRowMenu(p, /^Actions for /);
      await p.getByRole("menuitem", { name: /as this student|en tant que cet étudiant/ }).first().click();
      await p.getByRole("dialog").waitFor();
    } },
  { name: "impersonation-banner", role: "student", path: "/?impersonating=1", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(Got it|Compris)$/ }).first().click({ timeout: 3000 }).catch(() => {});
      await p.evaluate(() => window.scrollTo(0, 0));
    } },

  // WP8: evaluation + dashboard. The mock addresses an evaluation by its
  // state as well as by its id, so these URLs are stable across reloads.
  { name: "eval-list", role: "teacher", path: "/classrooms/r1" },
  { name: "eval-config-questions", role: "teacher", path: "/evaluations/draft?step=questions" },
  // Issue #79: once opened, the list is frozen — in the lobby nobody has
  // entered yet, while running somebody has an attempt; two messages.
  { name: "eval-config-questions-opened", role: "teacher", path: "/evaluations/lobby?step=questions" },
  { name: "eval-config-questions-locked", role: "teacher", path: "/evaluations/running?step=questions" },
  // Issue #127: one item as the student sees it, at its frozen version, and
  // the editor opened from a row with its way back to the evaluation.
  { name: "eval-config-item-preview", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: (p) => p.getByRole("button", { name: /^preview /i }).first().click() },
  { name: "eval-config-item-preview-answers", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: async (p) => { await p.getByRole("button", { name: /^preview /i }).nth(1).click(); await p.getByRole("button", { name: /show answers|afficher les réponses/i }).click(); await p.waitForTimeout(600); } },
  // A cloze with its key: each expected answer sits inside its own field.
  // A cloze with its key: each expected answer sits inside its own field.
  { name: "eval-config-picker-preview-cloze-answers", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: async (p) => { await p.getByRole("button", { name: /add questions/i }).first().click(); await p.getByRole("dialog").getByRole("button", { name: /^(Preview|Aperçu de) malloc-tableau/ }).first().click(); await p.getByRole("button", { name: /show answers|afficher les réponses/i }).click(); await p.waitForTimeout(600); } },
  { name: "eval-config-item-edit", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: (p) => p.getByRole("button", { name: /^edit (?!the text)/i }).first().click() },
  // ADR-084: a hovered row reveals its gap's "+ Milestone" and "+ Text", and
  // the text before an item is written in a dialog from its band.
  { name: "eval-config-intro-gap", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: (p) => p.getByText("filtre-capteur-rc", { exact: true }).first().hover() },
  { name: "eval-config-intro-editor", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: (p) => p.getByRole("button", { name: /^edit the text before/i }).first().click() },
  // The band folded to its title and first paragraph, then unfolded to the
  // text as the student reads it (its code included).
  { name: "eval-config-intro-band", role: "teacher", path: "/evaluations/draft?step=questions", act: (p) => p.getByText("Partie 2 : le code").first().scrollIntoViewIfNeeded() },
  { name: "eval-config-intro-band-open", role: "teacher", path: "/evaluations/draft?step=questions", act: (p) => p.getByRole("button", { expanded: false }).filter({ hasText: "Partie 2 : le code" }).click() },
  // ADR-143: a shared text, its band naming its questions, a rule beside the
  // rows it covers; then its editor, the switch on.
  { name: "eval-config-sections", role: "teacher", path: "/evaluations/draft?step=questions", act: (p) => p.getByText(/^Shared text, questions/).first().scrollIntoViewIfNeeded() },
  { name: "eval-config-intro-shared", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: (p) => p.getByRole("button", { name: /^edit the text before/i }).nth(1).click() },
  { name: "eval-config-picker", role: "teacher", path: "/evaluations/draft?step=questions", act: (p) => p.getByRole("button", { name: /add questions/i }).first().click() },
  // The picker with a question looked at (issue #207): docked beside the list
  // from 1280 px, in place of the list below.
  { name: "eval-config-picker-preview", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: async (p) => { await p.getByRole("button", { name: /add questions/i }).first().click(); await p.getByRole("dialog").getByRole("button", { name: /^(Preview|Aperçu de) / }).nth(1).click(); await p.waitForTimeout(800); } },
  // "Add favourites" (F-POOL-10): what it added and skipped, and the offer to unstar.
  { name: "eval-config-picker-favourites", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: async (p) => { await p.getByRole("button", { name: /add questions/i }).first().click(); await p.getByRole("button", { name: /^(Add favourites|Ajouter les favoris)$/ }).click(); await p.waitForTimeout(600); } },
  { name: "eval-config-milestone-gap", role: "teacher", path: "/evaluations/draft?step=questions", act: (p) => p.getByRole("button", { name: /^reorder /i }).first().hover() },
  { name: "eval-config-timing", role: "teacher", path: "/evaluations/draft?step=timing" },
  { name: "eval-config-advanced", role: "teacher", path: "/evaluations/draft?step=timing", act: (p) => p.getByRole("button", { name: /^advanced options$/i }).first().click() },
  // ADR-144 §7: the documents the draft provides, under the advanced options, and their picker;
  // the conditions' line that counts them, in the editor's preview.
  { name: "eval-config-documents", role: "teacher", path: "/evaluations/draft?step=timing", fold: true, act: async (p) => { await p.getByRole("button", { name: /^advanced options$/i }).first().click(); await p.getByText(/^Documents provided$/).first().scrollIntoViewIfNeeded(); } },
  { name: "eval-config-documents-choose", role: "teacher", path: "/evaluations/draft?step=timing", fold: true, act: async (p) => { await p.getByRole("button", { name: /^advanced options$/i }).first().click(); await p.getByRole("button", { name: /^choose$/i }).click(); } },
  { name: "eval-config-conditions-documents", role: "teacher", path: "/evaluations/draft?step=timing", fold: true, act: async (p) => { await p.getByRole("button", { name: /^conditions/i }).first().click(); await p.getByText(/^2 documents provided$/).first().scrollIntoViewIfNeeded(); } },
  // Issue #86: running, the configuration is locked in the editor but for the title and the feedback.
  { name: "eval-config-timing-running", role: "teacher", path: "/evaluations/running?step=timing" },
  // ADR-152: "Organise a make-up" from the released exam's menu, an absent
  // student ticked (its warning); the make-up's Students concerned in the
  // advanced options; "Some students" on a draft; and the released source's
  // key and practice switches warning of the open make-up.
  { name: "eval-makeup", role: "teacher", path: "/evaluations/released?step=questions", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^actions$/i }).first().click();
      await p.getByRole("menuitem", { name: /^(organise a make-up|organiser un rattrapage)$/i }).click();
      const absent = p.getByRole("dialog").getByText(/^(Absent|Absence)$/).first();
      await absent.waitFor();
      await absent.locator("xpath=ancestor::div[contains(@class,'px-3')][1]").getByRole("checkbox").click();
    } },
  { name: "eval-audience", role: "teacher", path: "/classrooms/r1", act: async (p) => {
      await p.getByText(/– rattrapage$/).first().click();
      await p.getByRole("tab", { name: /^(format|modalité)$/i }).first().click();
      await p.getByRole("button", { name: /^(advanced options|options avancées)$/i }).click();
      await p.getByRole("searchbox").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
      await p.waitForTimeout(300);
    } },
  { name: "eval-audience-some", role: "teacher", path: "/evaluations/draft?step=timing", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(advanced options|options avancées)$/i }).click();
      await p.getByText(/^(Some students|Certains étudiants)$/).click();
      await p.getByRole("searchbox").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
      await p.waitForTimeout(300);
    } },
  { name: "eval-makeup-leak", role: "teacher", path: "/evaluations/released?step=timing", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(advanced options|options avancées)$/i }).click();
      await p.getByText(/^(Show the expected answer|Montrer la réponse attendue)$/).first().scrollIntoViewIfNeeded();
    } },
  // ADR-131 §13: the Gradebook row under the timing, from the draft on — on a
  // course with components of the mean, and its dialog (the matrix's own).
  { name: "eval-config-gradebook-components", role: "teacher", path: "/evaluations/draft?step=timing&components=1" },
  { name: "eval-config-gradebook-edit", role: "teacher", path: "/evaluations/draft?step=timing&components=1", fold: true, act: (p) => p.getByRole("button", { name: /^(edit|modifier)$/i }).first().click() },
  {
    name: "eval-config-gradebook-filed",
    role: "teacher",
    path: "/evaluations/draft?step=timing&components=1",
    act: async (p) => {
      await p.getByRole("button", { name: /^(edit|modifier)$/i }).first().click();
      await p.getByLabel(/^(component|composante)$/i).selectOption({ label: "Cours" });
      await p.getByRole("button", { name: /^(save|enregistrer)$/i }).click();
    },
  },
  // F-EVAL-15: the retake rule of an exercise, editable (a draft) and frozen
  // (the paused exercise, which students are sitting).
  { name: "eval-config-retakes", role: "teacher", path: "/evaluations/eeeeeeee-0000-4000-8000-000000000015?step=timing" },
  { name: "eval-config-retakes-locked", role: "teacher", path: "/evaluations/paused?step=timing" },
  // ADR-122: practice after the due date, an exercise's switch under the advanced options.
  { name: "eval-config-after-due", role: "teacher", path: "/evaluations/eeeeeeee-0000-4000-8000-000000000015?step=timing", act: (p) => p.getByRole("button", { name: /^advanced options$/i }).first().click() },
  // ADR-142: the same switch on a released exam, disabled or not by its feedback policy.
  { name: "eval-config-after-due-exam", role: "teacher", path: "/evaluations/released?step=timing", act: (p) => p.getByRole("button", { name: /^advanced options$/i }).first().click() },
  { name: "eval-config-advanced-running", role: "teacher", path: "/evaluations/running?step=timing", act: (p) => p.getByRole("button", { name: /^advanced options$/i }).first().click() },
  // #152: the pre-flight checklist — ready with warnings (the draft exam),
  // scheduled, no waiting room (the retake exercise opens straight into
  // `running`), blocked (an empty classroom has no question), and the
  // one-field Schedule dialog. `fold`: on a phone the dock is sticky, and a
  // full-page capture would pin it to the very bottom of the page.
  { name: "eval-config-launch", role: "teacher", path: "/evaluations/draft?step=launch" },
  { name: "eval-config-launch-fold", role: "teacher", path: "/evaluations/draft?step=launch", fold: true },
  // The end of the launch step on a phone (#450): the sticky dock comes to
  // rest over the page's end spacer, never under the assistant's button.
  { name: "eval-config-launch-end", role: "teacher", path: "/evaluations/draft?step=launch", fold: true, act: (p) => p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)) },
  { name: "eval-config-launch-scheduled", role: "teacher", path: "/evaluations/scheduled?step=launch" },
  { name: "eval-config-launch-skip", role: "teacher", path: "/evaluations/eeeeeeee-0000-4000-8000-000000000015?step=launch" },
  {
    name: "eval-config-launch-blocked", role: "teacher", path: "/evaluations/eeeeeeee-0000-4000-8000-000000000015?step=questions", fold: true,
    act: async (p) => {
      // A draft emptied of its questions: the one blocker a click can make.
      // By its id, not the `draft` alias: the item routes invalidate the
      // query of the real id, which an alias-keyed page never refetches.
      await skipCoach(p);
      const remove = p.getByRole("button", { name: /^remove .* from the evaluation$|^retirer .* de l'évaluation$/i });
      await remove.first().waitFor({ timeout: 5000 });
      for (let i = 0; i < 20 && (await remove.count()) > 0; i++) {
        await remove.first().click({ timeout: 2000 }).catch(() => {});
        await p.getByLabel(/internal name|nom interne/i).waitFor();
    await p.waitForTimeout(250); // the slide
      }
      await p.getByRole("tab", { name: /^(launch|lancement)$/i }).click();
      await p.waitForTimeout(300);
    },
  },
  // ADR-086: a Scheduled exercise with a limit, its window to come — the
  // timing step's two dates and minutes, and Schedule as the launch action.
  { name: "eval-config-timing-scheduled", role: "teacher", path: `/evaluations/${SCHEDULED_DRAFT}?step=timing` },
  // The window of a Scheduled evaluation, picked on one calendar.
  { name: "eval-config-range", role: "teacher", path: `/evaluations/${SCHEDULED_DRAFT}?step=timing`, act: (p) => p.getByRole("button", { name: /^(opens at|ouverture)/i }).first().click() },
  { name: "eval-config-launch-schedule", role: "teacher", path: `/evaluations/${SCHEDULED_DRAFT}?step=launch` },
  // The waiting-room preview: a side column from `lg` up (in the scenes
  // above), a row opening a sheet on a phone.
  { name: "eval-config-launch-preview-sheet", role: "teacher", path: "/evaluations/draft?step=launch", fold: true, act: async (p) => {
      const name = /^(student preview|aperçu étudiant|vorschau für studierende|anteprima studente)/i;
      const column = p.getByRole("complementary", { name });
      const open = p.getByRole("button", { name });
      await column.or(open).waitFor();
      if (await open.isVisible()) {
        await open.click();
        await p.getByRole("dialog", { name }).waitFor();
      }
    } },
  { name: "eval-config-loading", role: "teacher", path: "/evaluations/draft?slow=1", settle: 300 },
  { name: "eval-config-error", role: "teacher", path: "/evaluations/draft?fail=1", settle: 2500 },
  // Issue #75: the stateless preview of the whole evaluation — the player
  // under its banner, then the full correction after "Hand in".
  { name: "eval-preview", role: "teacher", path: "/evaluations/draft/preview" },
  {
    name: "eval-preview-correction",
    role: "teacher",
    path: "/evaluations/draft/preview",
    act: async (p) => {
      await p.getByRole("radio").first().click({ timeout: 2000 }).catch(() => {});
      await p.getByRole("button", { name: /^(hand in|rendre)$/i }).first().click();
      await p.getByRole("dialog").getByRole("button", { name: /^(hand in|rendre)$/i }).click();
      await p.getByRole("heading", { name: /preview correction|correction de l'aperçu/i }).waitFor();
    },
  },
  // The heading renames itself in place: closed, then open on the input.
  { name: "eval-rename", role: "teacher", path: "/evaluations/draft?step=questions", fold: true },
  { name: "eval-rename-editing", role: "teacher", path: "/evaluations/draft?step=questions", fold: true, act: (p) => p.getByRole("button", { name: /^(rename evaluation|renommer l'évaluation)/i }).first().click() },
  // ADR-018: the overflow of a teacher who already walked it (`?mytest=1`).
  { name: "eval-reset-attempt-menu", role: "teacher", path: "/evaluations/closed?mytest=1", fold: true, act: (p) => p.getByRole("button", { name: /^actions$/i }).first().click() },
  { name: "eval-reset-attempt-confirm", role: "teacher", path: "/evaluations/closed?mytest=1", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^actions$/i }).first().click();
      await p.getByRole("menuitem", { name: /reset my test attempt|réinitialiser ma tentative/i }).click();
    } },
  // The staff row, badged, in the three places attempts are listed.
  { name: "live-running-staff", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live?mytest=1" },
  { name: "grading-staff", role: "teacher", path: "/evaluations/closed/grading?mytest=1" },
  { name: "results-staff", role: "teacher", path: "/evaluations/closed/results?mytest=1" },
  // ADR-018, amended 2026-11-17: "Show staff attempts", per screen, hidden by
  // default on the results and the gradebook; the gradebook's staff row; the
  // teacher's own copy, and the way from it to the class's results.
  { name: "results-staff-shown", role: "teacher", path: "/evaluations/closed/results?mytest=1", ls: { "quiz-staff-rows-results": "shown" } },
  { name: "classroom-grades-staff", role: "teacher", path: "/classrooms/r1/grades?mytest=1", ls: { "quiz-staff-rows-gradebook": "shown" } },
  { name: "live-running-staff-hidden", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live?mytest=1", ls: { "quiz-live-toggles-v2": ALL_ON, "quiz-staff-rows-live": "hidden" } },
  { name: "eval-open-my-copy", role: "teacher", path: "/evaluations/closed?mytest=1", fold: true },
  { name: "feedback-class-results", role: "teacher", path: `/attempts/${ATTEMPT_PAST}/feedback`, ss: { "quiz-view-as": "student", "quiz-view-as-return": "/evaluations/closed" } },
  // The banner the walk comes back through: the student view, entered from an
  // evaluation, with "Back to teacher view" pointing at it.
  { name: "student-view-banner", role: "teacher", path: "/", ss: { "quiz-view-as": "student", "quiz-view-as-return": "/evaluations/closed" } },
  // The same banner above the full-screen attempt, which has no frame (#200):
  // it sticks over the player's own top bar, and the fold shows both.
  { name: "student-view-attempt", role: "teacher", path: `${TAKE}?scene=running`, fold: true, ss: { "quiz-view-as": "student", "quiz-view-as-return": "/evaluations/running/live" } },
  // The frame's teacher/student switch (ADR-018 addendum), both ways round.
  { name: "view-switch-teacher", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, settle: 3000 },
  { name: "view-switch-student", role: "teacher", path: "/", fold: true, settle: 3000, ss: { "quiz-view-as": "student", "quiz-view-as-return": "/evaluations/running/live" } },
  { name: "live-running", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live" },
  { name: "live-running-many", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live?many=1" },
  // F-LIVE-11, ADR-086 amendment 2026-12-17b: "Until a date…" on the calendar.
  {
    name: "live-extend-until",
    role: "teacher",
    ...liveAllOn("running"),
    // The mock's running weekly series closes at a date (`deadline` timing), where the item is offered.
    path: "/classrooms/r3",
    fold: true,
    act: async (p) => {
      const id = await p.evaluate(async () => {
        const list = await (await fetch("/app/api/classrooms/r3/evaluations")).json();
        return list.find((e) => e.state === "running").id;
      });
      await p.goto(new URL(`/evaluations/${id}/live`, p.url()).href);
      await p.waitForTimeout(1500);
      await p.getByRole("button", { name: /^(extend|prolonger)$/i }).click();
      await p.getByRole("menuitem", { name: /^(until a date|jusqu'à une date)/i }).click();
    },
  },
  // ADR-051 §8: stations (one suspended, one not attested) and a SEB row, and the supervisor's fallback.
  { name: "live-kiosk", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live?kiosk=1&seb=1" },
  { name: "live-kiosk-assign", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live?kiosk=1&seb=1", fold: true, act: (p) => p.getByRole("button", { name: "Assign a station" }).first().dispatchEvent("click") },
  { name: "live-lobby", role: "teacher", path: "/evaluations/lobby/live" },
  { name: "live-closed", role: "teacher", ...liveAllOn("closed"), path: "/evaluations/closed/live" },
  // #353: what a click opens is what was clicked — the row's eye the whole
  // paper, a cell that one answer, a column header the question for the class.
  { name: "live-inspect", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: "Open the whole paper" }).first().click() },
  // ADR-088 §7: the row's integrity badge, the paper's Journal section it
  // opens, and the evaluation's list behind "Journal" in the status line.
  { name: "live-integrity-badge", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true },
  { name: "live-integrity-inspect", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: /open the journal$/ }).first().click() },
  { name: "live-integrity-list", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: /^Journal/ }).click() },
  { name: "live-answer", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: /· Question 1$/ }).first().click() },
  { name: "live-question", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: "Open question 6 for every student" }).click() },
  { name: "live-question-hidden", role: "teacher", path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: "Open question 1 for every student" }).click() },
  // #94: the complete answer of one cell, on hover (fetched on demand).
  { name: "live-tip-code", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: /^Rochat, Louis · Question 1( · flagged.*)?$/ }).hover() },
  { name: "live-tip-cloze", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: /^Favre, Ethan · Question 5$/ }).hover() },
  { name: "live-tip-mcq", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: /^Gauthier, Samuel · Question 6$/ }).hover() },
  { name: "live-extend-menu", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: /^extend$/i }).first().click() },
  { name: "live-fullscreen", role: "teacher", ...liveAllOn("running"), path: "/evaluations/running/live", fold: true, act: (p) => p.getByRole("button", { name: /^full screen$/i }).first().click() },
  { name: "live-empty", role: "teacher", path: "/evaluations/running/live?empty=1", settle: 900 },
  { name: "live-loading", role: "teacher", path: "/evaluations/running/live?slow=1", settle: 300 },
  { name: "live-error", role: "teacher", path: "/evaluations/running/live?fail=1", settle: 2500 },
  // F-EVAL-15: an exercise with retakes — attempt badges, no Reopen.
  { name: "live-retakes", role: "teacher", ...liveAllOn("paused"), path: "/evaluations/paused/live" },
  // ADR-050: an exercise's correction, published without closing it — the
  // overflow item, its confirmation, the header once done, and the projection.
  { name: "live-correction-menu", role: "teacher", ...liveAllOn("paused"), path: "/evaluations/paused/live", fold: true, act: (p) => p.getByRole("button", { name: /^(actions)$/i }).first().click() },
  { name: "live-correction-confirm", role: "teacher", ...liveAllOn("paused"), path: "/evaluations/paused/live", fold: true, act: correctionAsk },
  { name: "live-correction-published", role: "teacher", ...liveAllOn("paused"), path: "/evaluations/paused/live", fold: true, act: correctionPublish },
  { name: "correction-open-exercise", role: "teacher", path: "/evaluations/paused/live", fold: true, act: correctionPresent },

  // The drill (ADR-041, #317): the student's tab, and the teacher's switches.
  { name: "drill-today", role: "student", path: "/drill" },
  { name: "drill-card", role: "student", path: "/drill", act: drillStart },
  { name: "drill-feedback", role: "student", path: "/drill", act: drillAnswer },
  // How sure the student is (ADR-085): the scale picked, then a confident error's correction.
  { name: "drill-confidence", role: "student", path: "/drill", act: drillConfidence },
  { name: "drill-confident-error", role: "student", path: "/drill", act: drillConfidentError },
  { name: "drill-done", role: "student", path: "/drill", act: drillWalk },
  // ADR-085 §8: the calibration under the classrooms (also on `drill-today`, full page).
  { name: "drill-calibration", role: "student", path: "/drill", fold: true, act: (p) => p.getByRole("heading", { name: /^(How sure, how right|Certitude et réussite)$/ }).scrollIntoViewIfNeeded() },
  // ADR-098: the student's level on the course's concepts, one section per classroom.
  { name: "drill-concepts", role: "student", path: "/drill", fold: true, act: (p) => p.getByRole("heading", { name: /^(Concepts|Notions)$/ }).first().scrollIntoViewIfNeeded() },
  { name: "drill-empty", role: "student", path: "/drill?reviewed=1" },
  // ADR-041 §6, amendment of 2026-10-27: new cards held back by the cap, then revision open nowhere.
  { name: "drill-more", role: "student", path: "/drill?reviewed=1&held=1" },
  { name: "drill-empty-closed", role: "student", path: "/drill?reviewed=1&reviseoff=1" },
  { name: "drill-off", role: "student", path: "/drill?empty=1" },
  { name: "drill-error", role: "student", path: "/drill?fail=1", settle: 2500 },
  { name: "drill-optout", role: "student", path: "/drill", fold: true, act: (p) => p.getByRole("switch", { name: /PRG1-2026/ }).click() },
  // ADR-115: targeted revision of one concept, reached from the Concepts section (`drill-concepts`).
  // Take the student's scenes at --width=390 too: the round is answered on a phone first.
  { name: "drill-revise-pick", role: "student", path: REVISE },
  { name: "drill-revise-card", role: "student", path: REVISE, act: reviseStart },
  { name: "drill-revise-requeued", role: "student", path: REVISE, act: reviseWrong },
  { name: "drill-revise-done", role: "student", path: REVISE, act: reviseWalk },
  { name: "drill-revise-empty", role: "student", path: `${REVISE}?reviseempty=1`, act: reviseStart },
  { name: "drill-revise-off", role: "student", path: `${REVISE}?reviseoff=1` },
  { name: "drill-classroom", role: "teacher", path: "/classrooms/r1?tab=evaluations" },
  // Turned on where it was off: the backfill says how many cards it made.
  { name: "drill-classroom-on", role: "teacher", path: "/classrooms/r3/settings", act: (p) => p.getByRole("switch", { name: /^(drill|entraînement)$/i }).click() },
  { name: "drill-eval-draft", role: "teacher", path: "/evaluations/draft?step=timing" },
  { name: "drill-eval-released", role: "teacher", path: "/evaluations/released?step=timing" },
  { name: "drill-eval-remove", role: "teacher", path: "/evaluations/released?step=timing", fold: true, act: (p) => p.getByRole("button", { name: /remove these questions|retirer ces questions/i }).click() },

  // Student
  { name: "student-home", role: "student", path: "/" },
  // ADR-122: the Past series, the practice's ready screen, player and results.
  { name: "practice-ready", role: "student", path: "/take/11111111-1111-4111-8111-111111111131/practice" },
  { name: "practice-player", role: "student", path: "/take/11111111-1111-4111-8111-111111111132/practice" },
  { name: "practice-feedback", role: "student", path: "/attempts/22222222-2222-4222-8222-222222222231/feedback" },
  { name: "student-empty", role: "student", path: "/?empty=1" },
  { name: "student-error", role: "student", path: "/?fail=1", settle: 2500 },
  { name: "student-loading", role: "student", path: "/?slow=1", settle: 300 },
  { name: "student-settings", role: "student", path: "/settings" },
  // M5-02 (F-ORG-14, F-ORG-15, D07): the student's Courses, and the page of a
  // classroom — PRG1-2026 (`r1`) holds the home's activities, PRG1-2025
  // (`r2`) none; `?journal=1` gives `r1` its Journal tab.
  { name: "student-courses", role: "student", path: "/courses" },
  { name: "student-courses-empty", role: "student", path: "/courses?empty=1" },
  { name: "student-courses-error", role: "student", path: "/courses?fail=1", settle: 2500 },
  { name: "student-classroom", role: "student", path: "/classrooms/r1" },
  { name: "student-classroom-journal", role: "student", path: "/classrooms/r1/journal?journal=1" },
  { name: "student-classroom-empty", role: "student", path: "/classrooms/r2" },
  { name: "student-classroom-error", role: "student", path: "/classrooms/r1?fail=1", settle: 2500 },
  { name: "student-classroom-notfound", role: "student", path: "/classrooms/nope" },
  { name: "student-classroom-loading", role: "student", path: "/classrooms/r1?slow=1", settle: 300 },
  // F-PROJ-22 (M3-17): "Projet final" open to the students (`?groups=1`): the
  // row in Open now on the home and the classroom page, the Groups tab —
  // in no group (Create the primary), then in the group they created —, a
  // teacher in the student view (no control), and the create dialog.
  { name: "student-home-groups", role: "student", path: "/?groups=1" },
  { name: "student-classroom-groups-row", role: "student", path: "/classrooms/r1?groups=1" },
  { name: "student-groups", role: "student", path: "/classrooms/r1/groups?groups=1" },
  {
    name: "student-groups-create",
    role: "student",
    path: "/classrooms/r1/groups?groups=1",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /^(create a group|créer un groupe)$/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  {
    name: "student-groups-mine",
    role: "student",
    path: "/classrooms/r1/groups?groups=1",
    act: async (p) => {
      await p.getByRole("button", { name: /^(create a group|créer un groupe)$/i }).click();
      await p.getByRole("dialog").getByRole("button", { name: /^(create a group|créer un groupe)$/i }).click();
      await p.getByText(/^(your group|votre groupe)$/i).waitFor();
    },
  },
  { name: "student-view-groups", role: "teacher", path: "/classrooms/r1/groups?groups=1", ss: { "quiz-view-as": "student", "quiz-view-as-return": "/classrooms/r1/groups" } },
  // M3-13 (F-PROJ-04, F-PROJ-15): the student's projects (`?projects=1`,
  // `mock/student.ts`): a row in each state on the home and the classroom
  // page, the rows without a GitHub account, a teacher in the student view
  // (no button), and the student's project page — ready with its indicative
  // score, to accept, without a linked account, invitation pending,
  // repository deleted, released; Accept under way (`?provisioning=1`) and
  // refused on a stale account (`?stale=1`, Relink GitHub).
  { name: "student-home-projects", role: "student", path: "/?projects=1" },
  { name: "student-home-projects-unlinked", role: "student", path: "/?projects=1&unlinked=1" },
  // ADR-047: an online project's card opens the workspace, the repository an icon beside it; a SEB one leads to its page.
  { name: "student-home-projects-workspace", role: "student", path: "/?projects=1&codespace=1" },
  { name: "student-classroom-projects", role: "student", path: "/classrooms/r1?projects=1" },
  { name: "student-view-classroom-projects", role: "teacher", path: "/classrooms/r1?projects=1", ss: { "quiz-view-as": "student", "quiz-view-as-return": "/classrooms/r1" } },
  // ADR-018 (2026-11-17): the student view knows its seat. Without one, Join as
  // student is the page's primary; once joined, the staff seat is badged; on
  // `/take/:id`, the no-seat screen joins in one click.
  { name: "student-view-classroom-noseat", role: "teacher", path: "/classrooms/r1?scene=noseat", ss: { "quiz-view-as": "student", "quiz-view-as-return": "/classrooms/r1" } },
  { name: "student-view-classroom-staffseat", role: "teacher", path: "/classrooms/r1?scene=noseat", ss: { "quiz-view-as": "student", "quiz-view-as-return": "/classrooms/r1" }, act: async (p) => {
    await p.getByRole("button", { name: /^(Join as student|S'inscrire à la classe)$/ }).click();
    await p.getByText(/^(staff|enseignant)$/).waitFor();
  } },
  { name: "student-view-take-noseat", role: "teacher", path: "/take/running?scene=noseat", fold: true, ss: { "quiz-view-as": "student", "quiz-view-as-return": "/evaluations/running" } },
  { name: "student-project", role: "student", path: `/projects/${SPROJ.open}?projects=1` },
  // ADR-132 §10: the frozen project carries the teacher's message of the last sync too.
  { name: "student-project-teacher-update", role: "student", path: `/projects/${SPROJ.frozen}?projects=1`, fold: true },
  // ADR-047 (M6-06): Open workspace; a Safe Exam Browser project; the start route's refusal sent back.
  { name: "student-project-workspace", role: "student", path: `/projects/${SPROJ.open}?projects=1&codespace=1` },
  { name: "student-project-workspace-seb", role: "student", path: `/projects/${SPROJ.invited}?projects=1&codespace=1` },
  { name: "student-project-workspace-refused", role: "student", path: `/projects/${SPROJ.open}?projects=1&codespace=1&workspace=closed` },
  // D21 (M6-07): the project's `.seb`, through its steps; inside SEB, the project page and its Open workspace.
  {
    name: "student-project-workspace-seb-launch",
    role: "student",
    path: `/projects/${SPROJ.invited}?projects=1&codespace=1`,
    fold: true,
    act: (p) => p.getByRole("button", { name: /open in safe exam browser|ouvrir dans safe exam browser/i }).first().click(),
  },
  { name: "student-project-in-seb", role: "student", path: `/projects/${SPROJ.invited}?projects=1&codespace=1&sebproject=1` },
  // ADR-089 (M6-11e, `?pjkiosk=1`): Kiosk only (no `.seb`, sent to a station) and SEB or kiosk (both said).
  { name: "student-project-workspace-kiosk", role: "student", path: `/projects/${SPROJ.invited}?projects=1&codespace=1&pjkiosk=1` },
  { name: "student-project-workspace-either", role: "student", path: `/projects/${SPROJ.open}?projects=1&codespace=1&pjkiosk=1` },
  // ADR-149 (`?hybrid=1`): at the students' choice, GitHub is the page's accent, the workspace its fallback.
  { name: "student-project-workspace-hybrid", role: "student", path: `/projects/${SPROJ.open}?projects=1&codespace=1&hybrid=1` },
  // ADR-089 §3: the station page of a project, the mock's stand-in in the frame.
  { name: "station-project", role: "student", path: `/projects/${SPROJ.invited}/station?projects=1&codespace=1&stationproject=1`, settle: 2500, fold: true },
  { name: "station-project-leave", role: "student", path: `/projects/${SPROJ.invited}/station?projects=1&codespace=1&stationproject=1`, settle: 2500, fold: true, act: (p) => p.getByRole("button", { name: "Leave this station" }).dispatchEvent("click") },
  { name: "student-project-accept", role: "student", path: `/projects/${SPROJ.accept}?projects=1` },
  { name: "student-project-unlinked", role: "student", path: `/projects/${SPROJ.accept}?projects=1&unlinked=1` },
  { name: "student-project-invited", role: "student", path: `/projects/${SPROJ.invited}?projects=1` },
  { name: "student-project-deleted", role: "student", path: `/projects/${SPROJ.deleted}?projects=1` },
  { name: "student-project-released", role: "student", path: `/projects/${SPROJ.past}?projects=1` },
  { name: "student-project-frozen", role: "student", path: `/projects/${SPROJ.frozen}?projects=1` },
  // ADR-130 §7 (`?collected=1`): the frozen project's online workspace collected at its deadline, on its page and its card.
  { name: "student-collected-project", role: "student", path: `/projects/${SPROJ.frozen}?projects=1&collected=1` },
  { name: "student-collected-card", role: "student", path: "/classrooms/r1?projects=1&collected=1" },
  // Inside SEB, where the repository card is hidden: the sentence beside Open workspace.
  { name: "student-collected-in-seb", role: "student", path: `/projects/${SPROJ.invited}?projects=1&codespace=1&sebproject=1&collected=1` },
  // ADR-106 §9 (L-02f, `?pjcriteria=1`): the criteria table after the definitive freeze (the provisional
  // rationales, one unfolded) and released (final); the open project keeps the state before the freeze.
  {
    name: "student-project-criteria",
    role: "student",
    path: `/projects/${SPROJ.frozen}?projects=1&pjcriteria=1`,
    act: (p) => p.getByRole("button", { name: /^(rationale|justification)$/i }).locator("visible=true").first().click(),
  },
  { name: "student-project-criteria-released", role: "student", path: `/projects/${SPROJ.past}?projects=1&pjcriteria=1` },
  // ADR-139 §13: the released project's contestations (awaiting, accepted, refused, one on a removed
  // criterion) and the form on the one criterion still offered; the French form in place (not kept).
  { name: "student-project-contest-dialog", role: "student", path: `/projects/${SPROJ.past}?projects=1&pjcriteria=1`, fold: true, act: (p) => openProjectContestDialog(p) },
  { name: "student-project-contest-dialog-fr", role: "student", lang: "fr", path: `/projects/${SPROJ.past}?projects=1&pjcriteria=1`, fold: true, act: (p) => openProjectContestDialog(p) },
  // The CI's share before the release (owner, 2026-11-18): awarded, missed, graded by the AI or the teacher; no grade.
  { name: "student-project-criteria-share", role: "student", path: `/projects/${SPROJ.open}?projects=1&pjcriteria=1` },
  // ADR-077: a teacher on a staff seat tests the project: the real actions, their own repository.
  { name: "student-project-staff-seat", role: "student", path: `/projects/${SPROJ.accept}?projects=1&staffseat=1` },
  { name: "student-project-staff-seat-repo", role: "student", path: `/projects/${SPROJ.open}?projects=1&staffseat=1` },
  { name: "student-project-provisioning", role: "student", path: `/projects/${SPROJ.accept}?projects=1&provisioning=1`, act: async (p) => { await p.getByRole("button", { name: /^(accept|accepter)$/i }).click(); await p.getByRole("button", { name: /up to a minute|jusqu'à une minute/i }).waitFor(); } },
  { name: "student-project-relink", role: "student", path: `/projects/${SPROJ.accept}?projects=1&stale=1`, fold: true, act: async (p) => { await p.getByRole("button", { name: /^(accept|accepter)$/i }).click(); await p.getByRole("link", { name: /relink github|relier github/i }).waitFor(); } },
  // F-PROJ-21 (M3-09c): a push and its score noticed on the open project (`?notices=1`, the stream's `projects` hint 2.5 s in).
  { name: "student-project-notices", role: "student", path: `/projects/${SPROJ.open}?projects=1&notices=1`, settle: 4500 },
  // F-ORG-14, F-RES-04: the student's Grades, by classroom — every status
  // once, PRG1-2024 archived; `?many=1` a term of weekly series.
  { name: "student-grades", role: "student", path: "/grades" },
  // A released project's row and an excused one (`?projects=1`), each opening the project's page.
  { name: "student-grades-projects", role: "student", path: "/grades?projects=1" },
  // ADR-131: a row that counts names its component of the mean (`?components=1`).
  { name: "student-grades-components", role: "student", path: "/grades?projects=1&components=1" },
  { name: "student-grades-empty", role: "student", path: "/grades?empty=1" },
  { name: "student-grades-error", role: "student", path: "/grades?fail=1", settle: 2500 },
  { name: "student-grades-many", role: "student", path: "/grades?many=1" },
  { name: "student-grades-loading", role: "student", path: "/grades?slow=1", settle: 300 },
  // F-EVAL-15: the exercise card with its kept score and the Retake button,
  // and the score-only feedback between two attempts.
  { name: "student-home-retake", role: "student", path: "/" },
  { name: "student-feedback-retake", role: "student", path: "/attempts/22222222-2222-4222-8222-222222222224/feedback" },
  // F-RES-04: an exercise read before its release, two questions still
  // waiting for a grading — points and the pending count, no grade.
  { name: "student-feedback-early", role: "student", path: "/attempts/22222222-2222-4222-8222-222222222226/feedback" },

  // WP9: student player. `TAKE` is the mock's evaluation; `?scene=` picks the
  // state the fake backend serves (see the WP9 block of src/mock/student.ts).
  { name: "student-home-eval", role: "student", path: "/" },
  // Issue #270: an exam sat in Safe Exam Browser — its card opens the steps,
  // under the exam's conditions (ADR-079 §7); the dialog is fixed, so the fold.
  { name: "student-seb", role: "student", path: "/?seb=1", fold: true, act: (p) => p.getByRole("button", { name: /^(open in safe exam browser|ouvrir dans safe exam browser)$/i }).first().click() },
  { name: "student-lobby", role: "student", path: `${TAKE}?scene=lobby` },
  // ADR-076: a running evaluation not yet started: one Start, the clock said before it.
  { name: "student-ready", role: "student", path: `${TAKE}?scene=ready` },
  { name: "player-mcq", role: "student", path: `${TAKE}?scene=running` },
  // Issue #1151: in SEB, the battery and the time in the bar; collapsed, low, unfolded, no battery.
  { name: "player-seb-battery", role: "student", path: `${TAKE}?scene=running&sebexam=1`, fold: true, battery: { level: 0.64, dischargingTime: 7800 } },
  { name: "player-seb-battery-low", role: "student", path: `${TAKE}?scene=running&sebexam=1`, fold: true, battery: { level: 0.17, dischargingTime: 1500 } },
  { name: "player-seb-battery-open", role: "student", path: `${TAKE}?scene=running&sebexam=1`, fold: true, battery: { level: 0.64, dischargingTime: 7800 }, act: openBattery },
  { name: "player-seb-clock", role: "student", path: `${TAKE}?scene=running&sebexam=1`, fold: true, battery: { level: 1, charging: true, chargingTime: 0 }, act: openBattery },
  // ADR-079: the conditions read before the start, reopened from the bar.
  { name: "player-conditions", role: "student", path: `${TAKE}?scene=running`, fold: true, act: (p) => p.getByRole("button", { name: /^(show the conditions|voir les conditions)$/i }).click() },
  // ADR-144 §7: the documents panel beside the questions — on the PDF, on the
  // Markdown, the outline open, full screen, and ten documents in a 400 px panel.
  { name: "player-documents", role: "student", path: `${TAKE}?scene=running`, fold: true, act: openDocuments },
  { name: "player-documents-markdown", role: "student", path: `${TAKE}?scene=running`, fold: true, act: async (p) => { await openDocuments(p); await p.getByRole("tab").nth(1).click(); await p.waitForTimeout(800); } },
  { name: "player-documents-outline", role: "student", path: `${TAKE}?scene=running`, fold: true, act: async (p) => { await openDocuments(p); await p.getByRole("button", { name: /^(outline|sommaire)$/i }).click(); await p.waitForTimeout(500); } },
  { name: "player-documents-full", role: "student", path: `${TAKE}?scene=running`, fold: true, act: async (p) => { await openDocuments(p); await p.getByRole("button", { name: /^(full screen|plein écran)$/i }).click(); await p.mouse.move(2, 400); await p.waitForTimeout(800); } },
  { name: "player-documents-tabs", role: "student", path: `${TAKE}?scene=running&tendocs=1`, fold: true, ss: { "quiz.documents.22222222-2222-4222-8222-222222222222": JSON.stringify({ open: false, full: false, active: null, width: 400, docs: {} }) }, act: openDocuments },
  // F-EVAL-13: back on the page after leaving it, the integrity notice top right.
  { name: "player-left-notice", role: "student", path: `${TAKE}?scene=running`, fold: true, act: leaveAndReturn },
  // ADR-088 §4: a passage pasted from outside the page, the paste notice top right.
  { name: "player-paste-notice", role: "student", path: `${TAKE}?scene=running`, fold: true, act: pasteFromOutside },
  { name: "player-cloze", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 2) },
  { name: "player-short", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 3) },
  { name: "player-code", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 4) },
  // The run is REAL here: the mock's code question says `runtime: "runno"`,
  // so this clicks Run and waits for clang.wasm to compile the program and
  // for the three cases to execute in a Web Worker (ADR-015). The first run
  // of a browser fetches ~53 MB of runtime, hence the wait.
  { name: "player-run", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 4); await p.getByRole("button", { name: /^(run the tests|lancer les tests)$/i }).click(); await p.getByText(/^(Compiled|Compilé)$/).waitFor({ timeout: 60000 }); await p.waitForTimeout(500); } },
  // Issue #129: Compile has no cooldown, so the toolbar right after it is
  // all ready; after the tests, only Run the tests (and Free try) refill.
  { name: "player-compile", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 4); await p.getByRole("button", { name: /^(compile|compiler)$/i }).click(); await p.getByText(/^(Compiled|Compilé|Compilation failed|Compilation échouée)$/).waitFor({ timeout: 60000 }); await p.waitForTimeout(500); } },
  { name: "player-run-manual", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 4); await p.getByRole("button", { name: /^(free try|essai libre)$/i }).click(); await p.getByRole("button", { name: /^(run once|exécuter une fois)$/i }).click(); await p.getByLabel(/^(Output|Sortie)$/).waitFor({ timeout: 60000 }); await p.waitForTimeout(300); } },
  // `codeimage` (ADR-021): question 6. Its runtime is the server's, so Run
  // goes through the mock's `POST /attempts/:id/simulate`.
  { name: "player-circuit", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 5) },
  // ADR-155: an astable with no input, simulated: no v(in), and the measures under the plot.
  { name: "player-circuit-oscillator", role: "student", path: `${TAKE}?scene=running&oscillator=1`, act: async (p) => { await openQuestion(p, 5); await p.getByRole("button", { name: /^(Simulate|Simuler)$/ }).click(); await p.getByRole("table").last().waitFor(); await p.waitForTimeout(500); } },
  // The circuit in the attempt's expand layer (ADR-046, second addendum): the clock, the save state, the way back.
  { name: "player-circuit-expanded", role: "student", path: `${TAKE}?scene=running`, fold: true, act: async (p) => { await openQuestion(p, 5); await p.getByRole("button", { name: /^(Expand|Agrandir)$/ }).click(); await p.waitForTimeout(400); } },
  { name: "player-codeimage", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 6) },
  // The essay (issue #192): the formatted field and its counter, then past the limit.
  { name: "player-rich", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 7) },
  { name: "player-rich-over", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 7); await p.locator("[contenteditable=true]").first().click(); await p.keyboard.press("Control+End"); await p.keyboard.insertText(" écrire bien au-delà de la limite.".repeat(40)); await p.waitForTimeout(300); } },
  // The categorize item (docs/04 §4.13): the board empty, then three cards placed by click-then-click and a fourth selected.
  { name: "player-categorize", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 8) },
  { name: "player-categorize-placed", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 8); for (const [card, column] of [["int", "Entier"], ["double", "Virgule flottante"], ["char *", "Pointeur"]]) { await p.getByRole("button", { name: card, exact: true }).click(); await p.getByRole("button", { name: new RegExp(`${column}$`) }).click(); } await p.getByRole("button", { name: "void *", exact: true }).click(); await p.waitForTimeout(300); } },
  // The diagram item (docs/04 §4.14): the canvas inline under the prompt, then
  // expanded over the page, under the bar with the clock and the way back.
  { name: "player-diagram", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 9) },
  // The blocks item (docs/04 §4.17): the starter in the workspace, then every visible warehouse tested.
  { name: "player-blocks", role: "student", path: `${TAKE}?scene=running`, settle: 3000, act: (p) => openQuestion(p, 10) },
  { name: "player-blocks-tested", role: "student", path: `${TAKE}?scene=running`, settle: 3000, act: async (p) => { await openQuestion(p, 10); await p.getByRole("button", { name: /^(Test on every warehouse|Tester sur tous les entrepôts)$/ }).click(); await p.getByRole("button", { name: /Rayonnage sur l'allée/ }).click(); await p.getByRole("button", { name: /^(Step|Pas à pas)$/ }).click(); await p.getByRole("button", { name: /^(Step|Pas à pas)$/ }).click(); await p.waitForTimeout(500); } },
  // The logic item (docs/04 §4.18): the circuit to finish, then play mode with b and c on — the output the student's own circuit computes.
  { name: "player-logic", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 11) },
  { name: "player-logic-play", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 11); await p.getByRole("radio", { name: /^(Play|Simuler)$/ }).check({ force: true }); await p.getByRole("button", { name: "b = 0" }).click(); await p.getByRole("button", { name: "c = 0" }).click(); await p.waitForTimeout(300); } },
  // The sequential logic item (§4.18, phase 2): a D flip-flop dividing by two, then clocked three times in play mode.
  { name: "player-logic-seq", role: "student", path: `${TAKE}?scene=running`, act: (p) => openQuestion(p, 12) },
  { name: "player-logic-seq-play", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 12); await p.getByRole("radio", { name: /^(Play|Simuler)$/ }).check({ force: true }); for (let i = 0; i < 3; i++) await p.getByRole("button", { name: /^clk = / }).click(); await p.waitForTimeout(300); } },
  { name: "player-blocks-code", role: "student", path: `${TAKE}?scene=running`, settle: 3000, act: async (p) => { await openQuestion(p, 10); await p.getByText(/^Code$/).click(); await p.waitForTimeout(400); } },
  // The focused canvas lends its keys to the side column, under Alt + ← → (issue #549).
  { name: "player-circuit-shortcuts", role: "student", path: `${TAKE}?scene=running`, fold: true, act: async (p) => { await openQuestion(p, 5); await focusCanvas(p); } },
  { name: "player-diagram-expanded", role: "student", path: `${TAKE}?scene=running`, fold: true, act: async (p) => { await openQuestion(p, 9); await p.getByRole("button", { name: /^(Expand|Agrandir)$/ }).click(); await p.waitForTimeout(400); } },
  { name: "player-codeimage-run", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 6); await p.getByRole("button", { name: /^(run|exécuter)$/i }).click(); await p.getByText(/pixels (correct|corrects)/).waitFor(); } },
  { name: "player-codeimage-diff", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 6); await p.getByRole("button", { name: /^(run|exécuter)$/i }).click(); await p.getByText(/pixels (correct|corrects)/).waitFor(); await p.getByRole("radio", { name: /^(difference|différence)$/i }).check({ force: true }); } },
  { name: "player-codeimage-single", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await openQuestion(p, 6); await p.getByRole("button", { name: /^(run|exécuter)$/i }).click(); await p.getByText(/pixels (correct|corrects)/).waitFor(); await p.getByRole("radio", { name: /^(single|seule)$/i }).check({ force: true }); await p.getByRole("radio", { name: /^(difference|différence)$/i }).check({ force: true }); } },
  { name: "player-submit", role: "student", path: `${TAKE}?scene=running`, fold: true, act: (p) => p.getByRole("button", { name: /hand in/i }).first().click() },
  // Issue #203: the Handed-in screen of an `on_release` exam — Back to home
  // alone, since the results page would only say "not published yet".
  { name: "player-handed-in", role: "student", path: `${TAKE}?scene=running`, act: async (p) => { await p.getByRole("button", { name: /hand in/i }).first().click(); await p.getByRole("dialog").getByRole("button", { name: /hand in/i }).click(); await p.getByRole("heading", { name: /handed in/i }).waitFor(); } },
  // A ONE-question evaluation: no progress strip and no previous / next,
  // and, once the question holds an answer, "Hand in" takes the accent
  // (issue #89: answered with no click). "Clear my selection" takes it back.
  { name: "player-single", role: "student", path: `${TAKE}?scene=single` },
  { name: "player-single-answered", role: "student", path: `${TAKE}?scene=single`, act: async (p) => { await p.getByRole("radio").first().check({ force: true }); await p.getByRole("button", { name: /clear my selection/i }).waitFor(); } },
  // ADR-124 §3: an exercise's question, answered, with Check as its primary;
  // then checked right and wrong (the correction in place of the question),
  // and the code question, whose verdict waits for the runner.
  { name: "player-check-ready", role: "student", path: `${TAKE}?scene=exercise`, act: async (p) => { await p.getByRole("radio").first().check({ force: true }); await p.getByRole("button", { name: /^(check|vérifier)$/i }).waitFor(); } },
  { name: "player-check-correct", role: "student", path: `${TAKE}?scene=exercise`, act: (p) => checkQuestion(p, 0) },
  { name: "player-check-wrong", role: "student", path: `${TAKE}?scene=exercise`, act: (p) => checkQuestion(p, 1) },
  { name: "player-check-pending", role: "student", path: `${TAKE}?scene=exercise`, act: async (p) => { await openQuestion(p, 4); await p.getByRole("button", { name: /^(check|vérifier)$/i }).click(); await p.getByText(/^(Submitted code|Code rendu)$/).waitFor(); await p.waitForTimeout(400); } },
  // Issue #89: the question list with its four states at once — answered,
  // left unanswered, flagged, nothing yet — on the flagged empty question.
  { name: "player-marks", role: "student", path: `${TAKE}?scene=marks` },
  // ADR-084: the teacher's text before question 1, its entry current in the
  // list, then the question (free navigation: the entry reopens the text).
  // Under forward_only, the entry of a text passed is closed.
  { name: "player-intro", role: "student", path: `${TAKE}?scene=intro` },
  { name: "player-intro-continued", role: "student", path: `${TAKE}?scene=intro`, act: (p) => p.getByRole("button", { name: /^continue$/i }).click() },
  { name: "player-intro-forward", role: "student", path: `${TAKE}?scene=intro-forward`, act: (p) => p.getByRole("button", { name: /^continue$/i }).click() },
  // ADR-143: straight to question 6, inside the section of question 4: its
  // text first, naming the questions it applies to; then the question, the
  // section's entries set in under its text in the list.
  { name: "player-section", role: "student", path: `${TAKE}?scene=section`, act: async (p) => { await p.getByRole("button", { name: /^continue$/i }).click(); await p.getByRole("button", { name: /^Question 6,/ }).first().click(); await p.getByText(/^Questions 4 to 7$/).waitFor(); } },
  { name: "player-section-continued", role: "student", path: `${TAKE}?scene=section`, act: async (p) => { await p.getByRole("button", { name: /^continue$/i }).click(); await p.getByRole("button", { name: /^Question 6,/ }).first().click(); await p.getByRole("button", { name: /^continue$/i }).click(); } },
  // The same list, the student having left the question unanswered: the flag
  // in the card's corner and "Leave unanswered" under it, both pressed.
  { name: "player-marks-skipped", role: "student", path: `${TAKE}?scene=marks`, act: async (p) => { await p.getByRole("button", { name: /^leave unanswered$/i }).click(); await p.getByRole("button", { name: /^leave unanswered$/i, pressed: true }).waitFor(); } },
  // Issue #125: an exercise opens its bar with a Home button; an exam never.
  { name: "player-exercise", role: "student", path: `${TAKE}?scene=exercise`, fold: true },
  // ADR-091: a partial retake — the question acquired in the previous
  // attempt, read-only and marked "Acquired".
  { name: "player-partial-retake", role: "student", path: `${TAKE}?scene=partial`, fold: true },
  // `forward_only`: the first question validated and closed, the explicit
  // "Validate and continue" step as the primary, and its confirmation.
  { name: "player-forward", role: "student", path: `${TAKE}?scene=forward` },
  { name: "player-forward-confirm", role: "student", path: `${TAKE}?scene=forward`, fold: true, act: async (p) => { await p.getByRole("button", { name: /^(validate|leave blank) and continue$/i }).first().click(); await p.getByRole("dialog").waitFor(); } },
  { name: "player-paused", role: "student", path: `${TAKE}?scene=paused`, fold: true },
  { name: "player-timeup", role: "student", path: `${TAKE}?scene=closed` },

  // Command palette (Ctrl+K from anywhere; the mock persona decides the groups)
  { name: "palette", role: "teacher", path: "/", fold: true, act: (p) => p.keyboard.press("Control+k") },
  { name: "palette-query", role: "teacher", path: "/", fold: true, act: async (p) => { await p.keyboard.press("Control+k"); await p.keyboard.type("set"); } },
  { name: "palette-no-result", role: "teacher", path: "/", fold: true, act: async (p) => { await p.keyboard.press("Control+k"); await p.keyboard.type("qqqq"); } },
  { name: "palette-many", role: "teacher", path: "/?many=1", fold: true, act: (p) => p.keyboard.press("Control+k") },
  { name: "palette-student", role: "student", path: "/", fold: true, act: (p) => p.keyboard.press("Control+k") },


  // Pools, the question editors and the try panel (WP7). The mock question
  // ids are stable: q1 code, q2 mcq, q3 short, q4 cloze.
  { name: "pools", role: "teacher", path: "/pools" },
  { name: "pools-admin-all", role: "admin", path: "/pools", act: (p) => p.getByRole("switch", { name: /other teachers/i }).click() },
  { name: "pools-list", role: "teacher", path: "/pools", ls: { "quiz-pools-view": "list" } },
  { name: "pools-explore", role: "teacher", path: "/pools?tab=explore", settle: 800 },
  { name: "pools-empty", role: "teacher", path: "/pools?empty=1" },
  { name: "pools-error", role: "teacher", path: "/pools?fail=1", settle: 2500 },
  // The icon picker, reached the way a teacher reaches it: the New pool form
  // first, then the round button beside the name.
  { name: "pool-new", role: "teacher", path: "/pools", fold: true, act: (p) => p.getByRole("button", { name: /^(new pool|nouvelle banque)$/i }).first().click() },
  { name: "pools-icon", role: "teacher", path: "/pools", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(new pool|nouvelle banque)$/i }).first().click();
      await p.waitForTimeout(300);
      await p.getByRole("button", { name: /^(change the icon|changer l'icône)$/i }).first().click();
      // The click leaves the pointer over whichever icon took that spot, and
      // its tooltip then sits in the middle of the grid.
      await p.mouse.move(0, 0);
    } },
  // #213: the same step with a colour picked — the swatch ringed, every tile
  // previewing its icon in it.
  { name: "pools-icon-color", role: "teacher", path: "/pools", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(new pool|nouvelle banque)$/i }).first().click();
      await p.waitForTimeout(300);
      await p.getByRole("button", { name: /^(change the icon|changer l'icône)$/i }).first().click();
      await p.waitForTimeout(300);
      // The radio is visually hidden: its swatch (the label) takes the click.
      await p.getByRole("radio", { name: /^(teal|sarcelle)$/i }).locator("..").click();
      await p.waitForTimeout(300);
      await p.mouse.move(0, 0);
    } },
  // The pool's Settings tab: its name, its icon, its sharing, the ways out.
  { name: "pool-share", role: "teacher", path: "/pools/p1?tab=settings" },
  // The invite picker with a few letters typed: the colleagues it offers.
  { name: "pool-share-pick", role: "teacher", path: "/pools/p1?tab=settings", fold: true, act: async (p) => {
      await p.getByRole("combobox", { name: /^(teacher|enseignant)$/i }).fill("ri");
    } },
  // ... and the field once a colleague is picked: the name in it, the address on the label line.
  { name: "pool-share-picked", role: "teacher", path: "/pools/p1?tab=settings", fold: true, act: async (p) => {
      await p.getByRole("combobox", { name: /^(teacher|enseignant)$/i }).fill("ri");
      await p.getByRole("option", { name: /Ritchie/ }).click();
    } },

  // The bell, and the same bell with more than nine unread ("9+").
  { name: "notifications", role: "teacher", path: "/", fold: true, act: async (p) => { await p.getByRole("button", { name: /^user menu/i }).first().click(); await p.getByRole("menuitem", { name: /^notifications/i }).click(); } },
  { name: "notifications-many", role: "teacher", path: "/?many=1", fold: true, act: async (p) => { await p.getByRole("button", { name: /^user menu/i }).first().click(); await p.getByRole("menuitem", { name: /^notifications/i }).click(); } },

  // WP: live polls. The launcher is the `/polls` page (the navigation's
  // "Poll" entry, hidden in the drawer on a phone); the projection is a page,
  // and the mock addresses its three polls by name.
  // It opens on "Ask a new question" (ADR-014, launcher): the type's own
  // editor, without marks, and saved nowhere. The second scene presses
  // "Start the poll" on the blank question, which the schema refuses.
  { name: "poll-launcher", role: "teacher", path: "/polls" },
  { name: "poll-launcher-recent", role: "teacher", path: "/polls", act: (p) => p.getByRole("tab", { name: /recent polls|derniers polls/i }).click() },
  {
    name: "poll-launcher-new-refused",
    role: "teacher",
    path: "/polls",
    act: (p) => p.getByRole("button", { name: /start the poll|lancer le sondage/i }).click(),
  },
  // ADR-014, amendment 2026-10-12: an opinion poll that allows several
  // answers, and a row of "Recent polls" opened in the editor, prefilled.
  {
    name: "poll-launcher-several",
    role: "teacher",
    path: "/polls",
    act: (p) => p.getByRole("checkbox", { name: /allow several answers|autoriser plusieurs réponses/i }).check(),
  },
  {
    name: "poll-launcher-reopened",
    role: "teacher",
    path: "/polls",
    act: async (p) => {
      await p.getByRole("tab", { name: /recent polls|derniers polls/i }).click();
      await p.locator("li > [role=button]").first().click();
      await p.getByRole("tab", { name: /ask a new question|poser une nouvelle question/i, selected: true }).waitFor();
    },
  },
  // "From pools" (#162): the pool screen's search over every pool; with a
  // classroom as the audience, the "Classroom pools | All pools" control.
  { name: "poll-launcher-pools", role: "teacher", path: "/polls", act: (p) => p.getByRole("tab", { name: /from pools|depuis les pools/i }).click() },
  {
    name: "poll-launcher-pools-room",
    role: "teacher",
    path: "/polls",
    act: async (p) => {
      await p.getByRole("combobox", { name: /who answers|qui répond/i }).selectOption("r1");
      await p.getByRole("tab", { name: /from pools|depuis les pools/i }).click();
    },
  },
  {
    name: "poll-launcher-pools-filters",
    role: "teacher",
    path: "/polls",
    fold: true,
    act: async (p) => {
      await p.getByRole("tab", { name: /from pools|depuis les pools/i }).click();
      await p.getByRole("button", { name: /^(filters|filtres)/i }).click();
    },
  },
  { name: "poll-projection", role: "teacher", path: "/evaluations/poll/poll", fold: true },
  // A brainstorm (issue #458, ADR-071): the bubble cloud, its moderation tab, the phone.
  { name: "poll-brainstorm", role: "teacher", path: "/evaluations/poll-brainstorm/poll", fold: true },
  { name: "poll-brainstorm-light", role: "teacher", path: "/evaluations/poll-brainstorm/poll", ls: { "quiz-theme": "light" }, fold: true },
  { name: "poll-brainstorm-moderate", role: "teacher", path: "/evaluations/poll-brainstorm/moderate" },
  { name: "poll-brainstorm-join", role: "student", path: "/p/BR4N5T?as=guest" },
  { name: "poll-projection-revealed", role: "teacher", path: "/evaluations/poll/poll?revealed=1", fold: true },
  { name: "poll-ended", role: "teacher", path: "/evaluations/poll-ended/poll", fold: true },
  // An ended mcq as one large donut (Space): the room's split, by choice.
  { name: "poll-ended-donut", role: "teacher", path: "/evaluations/poll-ended/poll", fold: true, act: async (p) => { await p.keyboard.press("v"); await p.keyboard.press("r"); await p.waitForTimeout(300); await p.keyboard.press("Space"); } },
  { name: "poll-ended-donut-light", role: "teacher", path: "/evaluations/poll-ended/poll", ls: { "quiz-theme": "light" }, fold: true, act: async (p) => { await p.keyboard.press("v"); await p.keyboard.press("r"); await p.waitForTimeout(300); await p.keyboard.press("Space"); } },
  { name: "poll-ended-donut-revealed", role: "teacher", path: "/evaluations/poll-ended/poll", fold: true, act: async (p) => { await p.keyboard.press("v"); await p.waitForTimeout(300); await p.keyboard.press("Space"); } },
  // "Keep this question" (ADR-014, addenda item 6): beside "Run again" once
  // the poll is over, then "Kept in Polls"; a bookmark icon while it runs.
  { name: "poll-kept", role: "teacher", path: "/evaluations/poll-ended/poll", fold: true, act: (p) => p.getByRole("button", { name: /keep this question|garder cette question/i }).click() },
  { name: "poll-projection-votes", role: "teacher", path: "/evaluations/poll/poll?votes=1", fold: true },
  // No question kept yet: where they come from, and the other tab.
  { name: "poll-launcher-empty", role: "teacher", path: "/polls?empty=1" },
  // The evaluation's picker on the Polls pool: the opinion question is out of reach.
  { name: "eval-config-picker-keyless", role: "teacher", path: "/evaluations/draft?step=questions", act: async (p) => { await p.getByRole("button", { name: /add questions/i }).first().click(); await p.getByLabel(/^pool$|^banque$/i).selectOption({ label: "Polls" }); } },
  // The same question in the editor: one muted line, nothing to fix to view it.
  { name: "question-reports", role: "teacher", path: "/questions/q1?tab=reports", settle: 3000 },
  { name: "pool-open-report", role: "teacher", path: "/pools/p1" },
  { name: "question-keyless", role: "teacher", path: "/pools/p0", act: (p) => p.getByRole("button", { name: /^(Edit|Modifier) Le rythme des laboratoires/ }).first().click() },
  // The worst case of the wall: a three-line question and eight choices that
  // wrap. It must come back with no scrollbar and nothing cut off — the band
  // shrinks itself (`fitScale`), so the fold IS the whole screen.
  { name: "poll-projection-long", role: "teacher", path: "/evaluations/poll-long/poll", fold: true },
  { name: "poll-projection-long-revealed", role: "teacher", path: "/evaluations/poll-long/poll?revealed=1", fold: true },
  // An opinion poll: no key, so the reveal marks nothing and says "Results
  // shown"; the phone gets the distribution instead of a verdict.
  { name: "poll-projection-opinion-revealed", role: "teacher", path: "/evaluations/poll-opinion/poll?votes=1", fold: true },
  // The participant's half, as a GUEST: no session at all, which is what a
  // phone in the room has (`?as=guest` in src/mock/poll.ts).
  // ADR-051 §7: the kiosk station's screen, and the phone that pairs it. The
  // mock keeps the one pending pairing in localStorage (mock/kiosk.ts), so
  // the phone's scenes seed it.
  { name: "kiosk-station", role: "student", path: "/kiosk", settle: 1500, fold: true },
  // ADR-089, amendment point 4: a station held while its previous project sitting closes.
  { name: "kiosk-station-held", role: "student", path: "/kiosk?stationheld=1", settle: 1500, fold: true },
  { name: "pair", role: "student", path: "/pair?code=BCDF-GHJK", ls: KIOSK_PAIRING },
  { name: "pair-code", role: "student", path: "/pair" },
  { name: "pair-invalid", role: "student", path: "/pair?code=CCCC-DDDD", ls: KIOSK_PAIRING },
  { name: "pair-none", role: "student", path: "/pair?code=BCDF-GHJK&empty=1", ls: KIOSK_PAIRING },
  // ADR-089 §5 (`?kioskprojects=1`): the phone's list with a supervised project beside the exam.
  { name: "pair-project", role: "student", path: "/pair?code=BCDF-GHJK&kioskprojects=1", ls: KIOSK_PAIRING },
  { name: "join-mcq", role: "teacher", path: "/p/QZ4F7K?as=guest" },
  { name: "join-revealed", role: "teacher", path: "/p/QZ4F7K?as=guest&revealed=1" },
  // Votes and key both shown while the poll runs: the question and Send stay
  // (ADR-014, addendum 2026-09-29).
  { name: "join-revealed-votes", role: "teacher", path: "/p/QZ4F7K?as=guest&revealed=1&votes=1" },
  { name: "join-ended", role: "teacher", path: "/p/EN6D3D?as=guest" },
  { name: "join-opinion-revealed", role: "teacher", path: "/p/AV3R8T?as=guest&votes=1" },
  // A classroom's poll, and this account is on neither its roster nor its staff
  // (ADR-014, addendum 2026-09-27): the refusal, and nothing of the question.
  { name: "join-not-on-roster", role: "student", path: "/p/CL5S9P" },
  { name: "pool", role: "teacher", path: "/pools/p1" },
  // The LLM review (ADR-060): the pool's tab, and its empty state.
  { name: "pool-review", role: "teacher", path: "/pools/p1?tab=review&empty=0" },
  { name: "pool-review-empty", role: "teacher", path: "/pools/p2?tab=review&empty=0" },
  // ADR-081 third addendum §6: the read-only Concepts tab, and a pool whose
  // questions have no concept (the personal pool's poll questions). ADR-116:
  // its concept map — the top concepts, Pointeur's level, Allocation
  // dynamique's (Itself and a proposed leaf), a search keeping one branch.
  // Take `-map` and `-map-deep` at --width=390 too.
  { name: "pool-concepts", role: "teacher", path: "/pools/p1?tab=concepts" },
  { name: "pool-concepts-map", role: "teacher", path: "/pools/p1?tab=concepts", ls: { "quiz-pool-concepts-view": "map" } },
  { name: "pool-concepts-map-level", role: "teacher", path: "/pools/p1?tab=concepts", ls: { "quiz-pool-concepts-view": "map" }, act: (p) => p.getByRole("button", { name: /^(pointeur|pointer)[:,]/i }).click() },
  { name: "pool-concepts-map-deep", role: "teacher", path: "/pools/p1?tab=concepts", ls: { "quiz-pool-concepts-view": "map" }, act: async (p) => {
      await p.getByRole("button", { name: /^(pointeur|pointer)[:,]/i }).click();
      await p.getByRole("button", { name: /^(allocation dynamique|dynamic allocation)[:,]/i }).click();
    } },
  { name: "pool-concepts-map-search", role: "teacher", path: "/pools/p1?tab=concepts", ls: { "quiz-pool-concepts-view": "map" }, act: (p) => p.getByRole("searchbox").last().fill("fuite") },
  { name: "pool-concepts-empty", role: "teacher", path: "/pools/p0?tab=concepts" },
  // §7: a typed `#word` filters on every concept it may name; one naming none says so and filters nothing.
  { name: "pool-search-concept", role: "teacher", path: "/pools/p1?q=%23pointer", fold: true, act: skipCoach },
  { name: "pool-course-filter", role: "teacher", path: "/pools/p1?q=course%3APRG1", fold: true, act: skipCoach },
  { name: "pool-course-filter-sheet", role: "teacher", path: "/pools/p1", fold: true, act: (p) => p.getByRole("button", { name: /^filtres|^filters/i }).first().click() },
  { name: "pool-search-concept-none", role: "teacher", path: "/pools/p1?q=%23inductance", fold: true, act: skipCoach },
  { name: "pool-search-concept-complete", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByLabel(/^(search a question|rechercher une question)$/i).first().fill("#po");
      await p.waitForTimeout(400);
    } },
  { name: "pool-bulk-concept", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByRole("checkbox", { name: /^(select|sélectionner) ptr-arith-01$/i }).check();
      await p.getByRole("button", { name: /^(add a concept|ajouter une notion)$/i }).first().click();
      await p.getByRole("dialog").getByLabel(/^(concepts|notions)$/i).fill("tab");
      await p.waitForTimeout(400);
    } },
  { name: "pool-empty", role: "teacher", path: "/pools/p1?empty=1", settle: 800 },
  { name: "pool-error", role: "teacher", path: "/pools/p1?fail=1", settle: 2500 },
  { name: "pool-loading", role: "teacher", path: "/pools/p1?slow=1", settle: 300 },
  { name: "pool-many", role: "teacher", path: "/pools/p1?many=1" },
  { name: "pool-filters", role: "teacher", path: "/pools/p1", fold: true, act: (p) => p.getByRole("button", { name: /^filtres|^filters/i }).first().click() },
  // F-STAT-03: the statistics block at the foot of the sheet, a bound typed,
  // then the list it leaves behind (the three questions of `p1` with stats).
  { name: "pool-filters-stats", role: "teacher", path: "/pools/p1", fold: true, act: statsBound },
  { name: "pool-stats-filtered", role: "teacher", path: "/pools/p1", act: async (p) => {
    await statsBound(p);
    await p.getByRole("button", { name: /^(Done|Terminé|OK)$/ }).first().click();
    await p.waitForTimeout(500);
  } },
  // A click on a row shows the question as a student reads it: docked beside
  // the list from 1280 px (the table drops concepts, difficulty and version), in the
  // list's place below. Run at 1920, 1440 and 1024 to see all three.
  { name: "pool-preview", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await p.getByRole("table").getByText("ptr-arith-01", { exact: true }).click();
      // The code player loads its editor lazily.
      await p.waitForTimeout(1500);
    } },
  { name: "pool-preview-cards", role: "teacher", path: "/pools/p1", ls: { "quiz-pool-view": "cards" }, fold: true, act: async (p) => {
      await p.getByText("ptr-arith-01", { exact: true }).first().click();
      await p.waitForTimeout(1500);
    } },
  // Favourites (F-POOL-10): the mock starts with three starred questions of
  // p1 — the stars on the cards, and the confirm of "Clear favourites".
  { name: "pool-stars-cards", role: "teacher", path: "/pools/p1", ls: { "quiz-pool-view": "cards" }, act: skipCoach },
  { name: "pool-stars-clear", role: "teacher", path: "/pools/p1", fold: true, act: (p) => p.getByRole("button", { name: /^(Clear favourites|Effacer les favoris)$/ }).first().click() },
  // The row's own three actions, and the confirm dialog the last one goes through.
  { name: "pool-row-delete", role: "teacher", path: "/pools/p1", fold: true, act: (p) => p.getByRole("button", { name: /^(Delete|Supprimer) ptr-arith-01$/ }).first().click() },
  // A question's statistics (ADR-038): the panel with its reset, the reset's
  // confirmation, and a pool this browser only reads (no reset).
  { name: "pool-stats", role: "teacher", path: "/pools/p1", fold: true, act: (p) => p.getByRole("button", { name: /^(Statistics of|Statistiques de) / }).first().click() },
  { name: "pool-stats-reset", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(Statistics of|Statistiques de) / }).first().click();
      await p.getByRole("button", { name: /^(Reset statistics|Réinitialiser les statistiques)$/ }).click();
    } },
  { name: "pool-stats-reader", role: "teacher", path: "/pools/p3", fold: true, act: (p) => p.getByRole("button", { name: /^(Statistics of|Statistiques de) / }).first().click() },
  // The cards, and the question the mock gives a NEGATIVE rate (ADR-026).
  { name: "pool-stats-negative", role: "teacher", path: "/pools/p1", ls: { "quiz-pool-view": "cards" }, fold: true, act: (p) => p.getByRole("button", { name: /^(Statistics of|Statistiques de) / }).nth(1).click() },
  // One block of the panel scrolled into view: the choices picked on a
  // multiple-choice question (ADR-043) — a strong distractor, a
  // multiple-answer question, too few answers yet — and the time in targeted
  // revision (ADR-039 §6b) — shown, not enough students yet, and a question
  // listed for it alone.
  ...[
    ["pool-stats-choices", "ptr-null-check", /^(Choices picked|Choix des étudiants)/],
    ["pool-stats-choices-multiple", "fopen-modes", /^(Choices picked|Choix des étudiants)/],
    ["pool-stats-choices-none", "array-decay", /^(Choices picked|Choix des étudiants)/],
    ["pool-stats-revision", "ptr-arith-01", /^(Time in targeted revision|Temps en révision ciblée)/],
    ["pool-stats-revision-none", "sizeof-ptr-64", /^(Time in targeted revision|Temps en révision ciblée)/],
    ["pool-stats-revision-only", "strcpy-overflow", /^(Time in targeted revision|Temps en révision ciblée)/],
  ].map(([name, question, section]) => ({ name, role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await p.getByRole("button", { name: new RegExp(`^(Statistics of|Statistiques de) ${question}$`) }).first().click();
      await p.getByRole("dialog").locator("section", { hasText: section }).evaluate((el) => el.scrollIntoView({ block: "end" }));
    } })),
  { name: "pool-bulk", role: "teacher", path: "/pools/p1", act: async (p) => {
      await p.getByLabel(/ptr-arith-01/).first().check();
      await p.getByLabel(/ptr-null-check/).first().check();
    } },
  // The bulk bar's move dialog, on its "New category…" branch: the option is
  // last in the select and reveals the name field.
  { name: "pool-bulk-move", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await p.getByLabel(/ptr-arith-01/).first().check();
      await p.getByRole("button", { name: /^(move to a category|déplacer)$/i }).first().click();
      // Scoped to the dialog: the toolbar's "Group by" has a Category pill too.
      const sheet = p.getByRole("dialog");
      await sheet.getByLabel(/^(Category|Catégorie)$/).selectOption("__new__");
      await sheet.getByLabel(/^(Category name|Nom de la catégorie)$/).fill("Tableaux");
    } },
  // The categories page of a pool: the tree, its counts, the row menu and a
  // name being renamed in place; and the sidebar's tooltip on a cut name.
  { name: "pool-categories", role: "teacher", path: "/pools/p1/categories" },
  { name: "pool-categories-error", role: "teacher", path: "/pools/p1/categories?fail=1", settle: 2500 },
  { name: "pool-categories-menu", role: "teacher", path: "/pools/p1/categories", fold: true, act: (p) => p.getByRole("button", { name: /^(Actions for|Actions pour) Tableaux$/ }).first().click() },
  { name: "pool-categories-rename", role: "teacher", path: "/pools/p1/categories", fold: true, act: (p) => p.getByRole("button", { name: /^(Rename|Renommer) Tableaux$/ }).first().click() },
  { name: "pool-categories-move", role: "teacher", path: "/pools/p1/categories", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(Actions for|Actions pour) Fichiers$/ }).first().click();
      await p.getByRole("menuitem", { name: /^(Move to…|Déplacer vers…)$/ }).click();
    } },
  { name: "pool-categories-tip", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      // The sidebar is a drawer on a phone, and a phone has no hover.
      if ((p.viewportSize()?.width ?? 1440) < 1024) return;
      await p.getByRole("button", { name: /^Numération et codage des entiers$/ }).first().hover();
    } },
  // ADR-017: the sidebar showing EVERY pool (the third state of the
  // "Question pools" row), which is what a question is dragged onto.
  { name: "pool-nav-all", role: "teacher", path: "/pools/p1", ls: { "quiz-pools-nav": "all" } },
  // The bulk bar's "Move to another pool", with a target picked so its
  // category select is on screen too.
  { name: "pool-move-pool", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await p.getByLabel(/ptr-null-check/).first().check();
      await p.getByRole("button", { name: /^(move to another pool|déplacer vers une autre banque)$/i }).first().click();
      await p.getByLabel(/^(Target pool|Banque de destination)$/).selectOption({ index: 1 });
    } },
  // The refusal that becomes a question: a classroom already plays this
  // question and the target pool is not one of its course's.
  { name: "pool-move-used", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await p.getByLabel(/ptr-arith-01/).first().check();
      await p.getByRole("button", { name: /^(move to another pool|déplacer vers une autre banque)$/i }).first().click();
      await p.getByLabel(/^(Target pool|Banque de destination)$/).selectOption({ index: 1 });
      await p.getByRole("button", { name: /^(move|déplacer)$/i }).first().click();
    } },
  { name: "pool-new-question", role: "teacher", path: "/pools/p1", fold: true, act: (p) => p.getByRole("button", { name: /nouvelle question|new question/i }).first().click() },
  // The second tab of a small screen (#991), remembered from a last visit.
  { name: "pool-new-question-engineering", role: "teacher", path: "/pools/p1", fold: true, ls: { "quiz-question-type-tab": "engineering" }, act: (p) => p.getByRole("button", { name: /nouvelle question|new question/i }).first().click() },
  // Its second step: a type chosen, the name field holding the focus.
  { name: "pool-new-question-name", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
    await p.getByRole("button", { name: /nouvelle question|new question/i }).first().click();
    // Under `tabs` (a small screen, #991) Code is on the second tab.
    const engineering = p.getByRole("tab", { name: /^(engineering|ingénierie)$/i });
    if (await engineering.count()) await engineering.click();
    await p.getByRole("button", { name: /^(code|code image)\b/i }).first().click();
    await p.getByLabel(/internal name|nom interne/i).waitFor();
    await p.waitForTimeout(250); // the slide
  } },
  // The categories live in the frame's sidebar now, so on a phone they are
  // inside the drawer: the scene opens it first when there is one.
  { name: "pool-category-menu", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      const drawer = p.getByRole("button", { name: /open menu|ouvrir le menu/i });
      if (await drawer.isVisible()) {
        await drawer.click();
        await p.getByLabel(/internal name|nom interne/i).waitFor();
    await p.waitForTimeout(250); // the slide
      }
      await openRowMenu(p, /^actions$/i);
    } },

  { name: "editor-mcq", role: "teacher", path: "/questions/q2" },
  { name: "editor-suggest-concepts", role: "teacher", path: "/questions/q2", fold: true, act: async (p) => { await p.getByRole("button", { name: /suggest concepts|suggérer des notions/i }).click(); await p.getByRole("dialog").getByRole("checkbox").first().check(); await p.waitForTimeout(600); } },
  { name: "editor-suggest-concepts-create", role: "teacher", path: "/questions/q2", act: async (p) => { await p.getByRole("button", { name: /suggest concepts|suggérer des notions/i }).click(); await p.getByRole("dialog").getByRole("button", { name: /^(Create…|Créer…)$/ }).click(); await p.waitForTimeout(600); } },
  // Opened from the grading screen: the trail is that page's own, then the question.
  { name: "editor-from-grading", role: "teacher", path: "/questions/q2?fromGrading=11111111-1111-4111-8111-111111111111" },
  // Opened from the evaluation preview (#959): the trail runs through the preview, and Back to the preview.
  { name: "editor-from-preview", role: "teacher", path: "/questions/q2?fromPreview=11111111-1111-4111-8111-111111111111" },
  // A choice emptied: the autosave's issue, on the field and named under the list.
  { name: "editor-mcq-issues", role: "teacher", path: "/questions/q2", settle: 3000, act: async (p) => { await p.getByRole("textbox", { name: "Text of choice B" }).fill(""); await p.waitForTimeout(2500); } },
  // "Generate answers" (ADR-059): the proposal merged, with its Undo; and the
  // wand of an empty choice.
  { name: "editor-mcq-generated", role: "teacher", path: "/questions/q2", settle: 1500, act: async (p) => { await p.getByRole("textbox", { name: "Text of choice D" }).fill(""); await p.waitForTimeout(800); await p.getByRole("button", { name: "Generate answers" }).click(); await p.getByText("Answers suggested by the AI").waitFor(); } },
  { name: "editor-mcq-wand", role: "teacher", path: "/questions/q2", settle: 1500, act: async (p) => { await p.getByRole("textbox", { name: "Text of choice B" }).fill(""); await p.getByRole("button", { name: "Suggest this choice B" }).hover(); await p.waitForTimeout(400); } },
  { name: "editor-code", role: "teacher", path: "/questions/q1", settle: 5000 },
  { name: "editor-code-generated", role: "teacher", path: "/questions/q1", settle: 5000, fold: true, act: async (p) => { await p.getByRole("button", { name: "Generate answers" }).click(); await p.getByText("Answers suggested by the AI").waitFor(); } },
  // The MCQ editor on a phone (#450), at --width=390: under `sm` a choice's
  // handle and actions go to a line under its text; the page's end clears the
  // assistant's button. `-end` is the bottom of the page, in the viewport.
  { name: "editor-mcq-phone", role: "teacher", path: "/questions/q2", settle: 2000 },
  { name: "editor-mcq-phone-end", role: "teacher", path: "/questions/q2", settle: 2000, fold: true, act: (p) => p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)) },
  // ADR-082, the AI card above Properties (run with --width=390 too: it
  // follows the explanation there). A new MCQ: no statement yet, so the card
  // says why there is no "Generate answers"; then a statement and no answers.
  { name: "editor-ai-no-statement", role: "teacher", path: "/pools/p1", settle: 2000, act: newMcq },
  { name: "editor-ai-statement", role: "teacher", path: "/pools/p1", settle: 2000, act: async (p) => {
      await newMcq(p);
      await p.getByRole("textbox", { name: "Statement" }).click();
      await p.keyboard.type("Que vaut sizeof(int) sur une machine 64 bits ?");
      await p.waitForTimeout(500);
    } },
  // Published, with the stored findings of its latest version (read-only), and
  // the clean line of another; then "Review now", whose result shows at once.
  { name: "editor-ai-findings", role: "teacher", path: "/questions/q2", settle: 2000 },
  { name: "editor-ai-review-now", role: "teacher", path: "/questions/q1", settle: 5000, act: async (p) => {
      await p.getByRole("button", { name: "Review now" }).click();
      await p.getByText("Remarks on version 3").waitFor();
    } },
  // No card: a reader (the pool p3 is only shared), and a platform without a model.
  { name: "editor-ai-reader", role: "teacher", path: "/questions/q12", settle: 2000 },
  { name: "editor-ai-nollm", role: "teacher", path: "/questions/q2?nollm=1", settle: 2000 },
  { name: "editor-short", role: "teacher", path: "/questions/q3" },
  // Issue #97: every field of an accepted answer labelled, and the sentence
  // saying what it accepts — a number with a tolerance, a date and a time.
  { name: "editor-short-matchers", role: "teacher", path: "/questions/q3", act: async (p) => {
      await p.getByLabel(/^(tolerance|tolérance) 1$/i).fill("0.5");
      await p.getByLabel(/^(unit required|unité obligatoire) 1$/i).check();
      const add = p.getByRole("button", { name: /add an accepted answer|ajouter une réponse acceptée/i });
      await add.click();
      await p.getByLabel(/^(matcher|critère) 2$/i).selectOption("date");
      await p.getByLabel(/^(value|valeur) 2$/i).fill("2026-09-20");
      await p.getByLabel(/^(tolerance|tolérance) \((days|jours)\) 2$/i).fill("2");
      await p.getByLabel(/^points 2$/i).fill("0.5");
      await add.click();
      await p.getByLabel(/^(matcher|critère) 3$/i).selectOption("time");
      await p.getByLabel(/^(value|valeur) 3$/i).fill("14:05");
      await p.getByLabel(/^(tolerance|tolérance) \(minutes\) 3$/i).fill("10");
      await p.getByLabel(/^(matcher|critère) 1$/i).scrollIntoViewIfNeeded();
    } },
  // ADR-056: a parameterized question opens on its variables and five draws;
  // one draw played with its key; a row's issue; the pool's pill.
  { name: "editor-parameterized", role: "teacher", path: "/questions/q-fall", settle: 3000 },
  { name: "editor-parameterized-draw", role: "teacher", path: "/questions/q-fall", settle: 3000, act: async (p) => {
      await p.getByRole("button", { name: /^(show draw|voir le tirage) 2$/i }).click();
      await p.getByRole("button", { name: /^(show answers|montrer les réponses|afficher les réponses)$/i }).click();
      await p.waitForTimeout(800);
    } },
  { name: "editor-parameterized-issue", role: "teacher", path: "/questions/q-fall", settle: 3000, act: async (p) => {
      await p.getByRole("button", { name: /^(add a variable|ajouter une variable)$/i }).click();
      // A valid name with no expression yet: its own issue, and the unused warning.
      await p.getByLabel(/^(name|nom) 4$/i).fill("v0");
      await p.getByLabel(/^format 4$/i).selectOption("figures");
      await p.waitForTimeout(2000);
    } },
  { name: "pool-parameterized", role: "teacher", path: "/pools/p2" },
  { name: "editor-cloze", role: "teacher", path: "/questions/q4" },
  // `codeimage` (ADR-021): the last question of the mock pool. The try runs
  // through the mock's `POST /try`, whose details carry the reference image.
  { name: "editor-codeimage", role: "teacher", path: "/questions/q16", settle: 5000 },
  { name: "editor-circuit", role: "teacher", path: "/questions/q8" },
  // The focused reference circuit adds its keys to the sidebar strip (issue #549).
  { name: "editor-circuit-shortcuts", role: "teacher", path: "/questions/q8", fold: true, settle: 2000, act: focusCanvas },
  // The teacher's expand layer over the reference circuit: its title, the save state, "Close".
  { name: "editor-circuit-expanded", role: "teacher", path: "/questions/q8", fold: true, settle: 2000, act: async (p) => { await p.getByRole("button", { name: /^(Expand|Agrandir)$/ }).first().click(); await p.waitForTimeout(400); } },
  // ADR-155: the first stimulus drives nothing and is judged by its period and levels; the grading shows the two periodic tolerances.
  { name: "editor-circuit-oscillator", role: "teacher", path: "/questions/q8", settle: 2000, act: async (p) => { await p.getByRole("radio", { name: /^(None|Aucune)$/ }).first().check({ force: true }); await p.getByLabel(/^(Comparison|Comparaison)$/).first().selectOption("periodic"); await p.getByRole("radio", { name: /^Simulation$/ }).first().check({ force: true }); await p.waitForTimeout(400); } },
  { name: "editor-rich", role: "teacher", path: "/questions/q17", settle: 3000 },
  // The weighting switched on (ADR-118, amendment of 2026-10-27): "Weight" columns, the total prefilled with their sum.
  { name: "editor-rich-weighted", role: "teacher", path: "/questions/q17", settle: 3000, act: async (p) => { await p.getByRole("switch", { name: /^Normali(z|s)er?$/ }).click(); await p.waitForTimeout(500); } },
  // An essay from before criteria (ADR-118): its barème in the rubric, "Convert to criteria"; then converted.
  { name: "editor-rich-legacy", role: "teacher", path: "/questions/q-rich-legacy", settle: 3000 },
  { name: "editor-rich-converted", role: "teacher", path: "/questions/q-rich-legacy", settle: 3000, act: async (p) => { await p.getByRole("button", { name: /^(Convert to criteria|Convertir en critères)$/ }).click(); await p.waitForTimeout(800); } },
  { name: "editor-categorize", role: "teacher", path: "/questions/q18", settle: 3000 },
  // The blocks editor (docs/04 §4.17): toolbox, starter, reference, warehouses on their grids; then the reference checked.
  { name: "editor-blocks", role: "teacher", path: "/questions/q-blocks", settle: 4000 },
  // The logic editor (docs/04 §4.18): the inputs, the expressions in KaTeX, the gates; then ANSI and the try tab drawn with it.
  { name: "editor-logic", role: "teacher", path: "/questions/q-logic", settle: 2000 },
  { name: "editor-logic-ansi", role: "teacher", path: "/questions/q-logic", settle: 2000, act: async (p) => { await p.getByRole("radio", { name: "ANSI" }).check({ force: true }); await p.waitForTimeout(300); } },
  { name: "try-logic-ansi", role: "teacher", path: "/questions/q-logic", settle: 2000, act: async (p) => { await p.getByRole("radio", { name: "ANSI" }).check({ force: true }); await p.getByRole("tab", { name: /^(Try|Essayer)$/ }).click(); await p.waitForTimeout(800); } },
  // The sequential editor (§4.18, phase 2): the vectors in their monospace field; then ANSI and a D flip-flop placed in the try tab.
  { name: "editor-logic-seq", role: "teacher", path: "/questions/q-logic-seq", settle: 2000 },
  // The reference circuit (ADR-123, amendment): `q-logic` is keyed by it, so this scene switches to the expressions; then the sequential stimulus filled by "Use as reference".
  { name: "editor-logic-expressions", role: "teacher", path: "/questions/q-logic", settle: 2000, act: async (p) => { await p.getByRole("radio", { name: /^(Expressions)$/ }).check({ force: true }); await p.waitForTimeout(500); } },
  { name: "editor-logic-seq-reference", role: "teacher", path: "/questions/q-logic-seq", settle: 2000, act: async (p) => { await p.getByRole("textbox", { name: /^(Test vectors|Vecteurs de test)$/ }).fill("clk q\n0\nC\nC\nC\nC\n"); await p.getByRole("button", { name: /^(Use as reference|Utiliser comme référence)$/ }).click(); await p.waitForTimeout(500); } },
  { name: "editor-logic-seq-error", role: "teacher", path: "/questions/q-logic-seq", settle: 2000, act: async (p) => { await p.getByRole("textbox", { name: /^(Test vectors|Vecteurs de test)$/ }).fill("clk q\n0 0\nC 2\n"); await p.waitForTimeout(300); } },
  { name: "try-logic-seq-ansi", role: "teacher", path: "/questions/q-logic-seq", settle: 2000, act: async (p) => { await p.getByRole("radio", { name: "ANSI" }).check({ force: true }); await p.getByRole("tab", { name: /^(Try|Essayer)$/ }).click(); await p.waitForTimeout(800); for (const [name, dx] of [[/^(D flip-flop|Bascule D)$/, 0], [/^(JK flip-flop|Bascule JK)$/, 140]]) { const tile = p.getByRole("button", { name }); if (await tile.count() === 0) continue; await tile.click(); const box = await p.getByRole("application").first().boundingBox().catch(() => null); if (box) await p.mouse.click(box.x + box.width / 2 - 140 + dx, box.y + box.height / 2); await p.waitForTimeout(200); } await p.waitForTimeout(400); } },
  { name: "editor-blocks-checked", role: "teacher", path: "/questions/q-blocks", settle: 4000, act: async (p) => { await p.getByRole("button", { name: /^(Check the reference|Vérifier la référence)$/ }).click(); await p.waitForTimeout(400); } },
  // The diagram (ADR-046): published, so its kind is shown locked; the new draft's grid is `editor-diagram-new`.
  { name: "editor-diagram", role: "teacher", path: "/questions/q19", settle: 3000 },
  // The reference diagram expanded, text tab and all (the starter has a button of its own).
  { name: "editor-diagram-expanded", role: "teacher", path: "/questions/q19", fold: true, settle: 3000, act: async (p) => { await p.getByRole("button", { name: /^(Expand|Agrandir)$/ }).first().click(); await p.waitForTimeout(400); } },
  { name: "editor-diagram-new", role: "teacher", path: "/pools/p1", settle: 3000, act: async (p) => { await p.getByRole("button", { name: /nouvelle question|new question/i }).first().click(); await p.getByRole("button", { name: /^(diagram|diagramme)\b/i }).first().click(); await p.getByLabel(/internal name|nom interne/i).fill("uml-demo"); await p.keyboard.press("Enter"); await p.waitForURL(/\/questions\//); await p.waitForTimeout(2500); } },
  // A column left unnamed and a card emptied: the autosave's issues, on the fields and under the board.
  // The tray emptied of its distractor: it takes no room above the "new card" field.
  { name: "editor-categorize-empty-tray", role: "teacher", path: "/questions/q18", settle: 3000, act: async (p) => { await p.locator("li", { hasText: "string" }).getByRole("button", { name: /^Remove card/ }).click(); await p.waitForTimeout(500); } },
  // ...and opens again while a card is dragged, to take it back (the pointer stays down).
  { name: "editor-categorize-empty-tray-drag", role: "teacher", path: "/questions/q18", settle: 3000, act: async (p) => { await p.locator("li", { hasText: "string" }).getByRole("button", { name: /^Remove card/ }).click(); const grip = p.locator("li", { hasText: "double" }).getByRole("button", { name: /^Move card/ }); const b = await grip.boundingBox(); await p.mouse.move(b.x + 5, b.y + 5); await p.mouse.down(); await p.mouse.move(b.x + 20, b.y - 20, { steps: 4 }); await p.mouse.move(b.x + 40, b.y - 110, { steps: 8 }); await p.waitForTimeout(300); } },
  { name: "editor-categorize-issues", role: "teacher", path: "/questions/q18", settle: 3000, act: async (p) => { await p.getByRole("textbox", { name: "Column name 2" }).fill(""); await p.getByRole("textbox", { name: "Text of card 1" }).fill(""); await p.waitForTimeout(2500); } },
  { name: "editor-codeimage-try", role: "teacher", path: "/questions/q16", settle: 5000, act: async (p) => { await p.getByRole("button", { name: /try the reference solution|essayer la solution de référence/i }).click(); await p.getByRole("button", { name: /use as target|utiliser comme cible/i }).waitFor(); await p.getByRole("button", { name: /use as target|utiliser comme cible/i }).scrollIntoViewIfNeeded(); } },
  // "Student preview": a page of its own, opened by the editor in a new tab.
  { name: "question-preview", role: "teacher", path: "/questions/q2/preview", settle: 3000 },
  // "Show answers": the key marked on the same player, the explanation under it (#554).
  { name: "question-preview-answers", role: "teacher", path: "/questions/q2/preview", settle: 1500, act: (p) => p.getByRole("button", { name: /show answers|afficher les réponses/i }).click() },
  { name: "question-preview-code", role: "teacher", path: "/questions/q1/preview", settle: 8000 },
  { name: "editor-publish", role: "teacher", path: "/questions/q2", fold: true, act: (p) => p.keyboard.press("Control+Shift+P") },
  { name: "editor-versions", role: "teacher", path: "/questions/q1?tab=versions", settle: 3000 },
  { name: "editor-loading", role: "teacher", path: "/questions/q2?slow=1", settle: 300 },
  { name: "editor-error", role: "teacher", path: "/questions/q2?fail=1", settle: 2500 },

  { name: "try-mcq", role: "teacher", path: "/questions/q2?tab=try" },
  { name: "try-mcq-graded", role: "teacher", path: "/questions/q2?tab=try", act: async (p) => {
      await p.getByRole("radio").first().check();
      await p.getByRole("button", { name: /corriger|grade/i }).first().click();
      // The verdict is a round trip away; 700 ms of grace is the act's own.
      await p.waitForTimeout(1200);
    } },
  { name: "try-code-runner", role: "teacher", path: "/questions/q1?tab=try", settle: 5000, act: async (p) => {
      // For `code`, grading is running every test: the button says so.
      await p.getByRole("button", { name: /lancer tous les tests|run all the tests/i }).first().click();
      await p.waitForTimeout(1200);
    } },
  // Issue #267: an essay's grade is a proposal, so the try shows no score.
  { name: "try-rich-graded", role: "teacher", path: "/questions/q17?tab=try", settle: 3000, act: async (p) => {
      await p.locator("[contenteditable=true]").last().click();
      await p.keyboard.insertText("Un pointeur contient l'adresse d'une variable.");
      await p.getByRole("button", { name: /corriger|grade/i }).first().click();
      await p.waitForTimeout(1200);
    } },
  { name: "palette-pool", role: "teacher", path: "/pools/p1", fold: true, act: (p) => p.keyboard.press("Control+k") },

  // The primitive gallery (development route, teacher only)
  { name: "dev-ui", role: "teacher", path: "/dev/ui" },
  // The segmented control hides real radios (sr-only), so the label is what a
  // pointer can reach — the same thing a mouse hits on the screen.
  { name: "dev-ui-preview", role: "teacher", path: "/dev/ui", act: (p) => p.locator("label").filter({ hasText: /^(Preview|Aper\u00e7u)$/ }).first().click() },

  // Grading panel, results and the student feedback (WP10). An evaluation is
  // addressable by its STATE in the mock: `closed` is the one still being
  // graded and `released` the published one, and both are the very
  // evaluations the classroom list shows.
  // One scene per question type of the table (ADR-044): the closed
  // evaluation holds, in order, code, mcq, circuit, short, rich, categorize,
  // codeimage and diagram (`itemSource` in src/mock/evaluation.ts), then the
  // parameterized question and the blocks one (`mock/grading.ts`).
  { name: "grading", role: "teacher", path: "/evaluations/closed/grading" },
  { name: "grading-code-expanded", role: "teacher", path: "/evaluations/closed/grading", act: async (p) => {
      await p.locator('[role="button"][aria-expanded="false"]').first().click();
    } },
  // ADR-108: how a question counts, the question bar's ⋯ menu and its confirmation.
  { name: "grading-counting-menu", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: (p) =>
      p.getByRole("button", { name: "How this question counts" }).click() },
  { name: "grading-counting-confirm", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await p.getByRole("button", { name: "How this question counts" }).click();
      await p.getByRole("menuitem", { name: "Count as bonus" }).click();
    } },
  { name: "grading-mcq", role: "teacher", path: "/evaluations/closed/grading", act: (p) => nextQuestion(p, 1) },
  { name: "grading-circuit", role: "teacher", path: "/evaluations/closed/grading", act: (p) => nextQuestion(p, 2) },
  { name: "grading-short", role: "teacher", path: "/evaluations/closed/grading", act: (p) => nextQuestion(p, 3) },
  { name: "grading-rich", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, act: (p) => nextQuestion(p, 4) },
  // ADR-118 §6: an essay graded by criteria, the AI's proposal and one pill per criterion.
  { name: "grading-rich-panel", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, fold: true, act: async (p) => {
      await nextQuestion(p, 4);
      // The first answer the AI proposed for.
      await p.locator("tbody tr", { hasText: /(AI|IA) · / }).first().click();
      await p.waitForTimeout(400);
      // Docked as a pane on a wide screen, a sheet on a phone: A adjusts in both.
      await p.keyboard.press("a");
      await p.waitForTimeout(400);
    } },
  { name: "grading-categorize", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, act: (p) => nextQuestion(p, 6) },
  // ADR-128: a card accepted where the class put it (`string` among the
  // pointers, the seal after its chip), a wrong card's acceptance card, and
  // the board past eight cards, appended last: one summary column ("1
  // accepted"), its cards accepted from the answer panel.
  { name: "grading-categorize-accept", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, fold: true, act: async (p) => {
      await nextQuestion(p, 6);
      const corner = p.getByRole("button", { name: /^(Accept this answer|Accepter cette réponse)$/, includeHidden: true }).first();
      await corner.locator("xpath=ancestor::td").hover();
      await corner.click();
      await p.waitForTimeout(300);
    } },
  { name: "grading-categorize-big", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, act: (p) => nextQuestion(p, 13) },
  { name: "grading-categorize-big-panel", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, fold: true, act: async (p) => {
      await nextQuestion(p, 13);
      await p.locator("tbody tr", { hasText: /(accepted|acceptées)/ }).first().click();
      await p.waitForTimeout(400);
      await p.getByRole("heading", { name: /^(Accept an answer|Accepter une réponse)$/ }).scrollIntoViewIfNeeded().catch(() => {});
      await p.waitForTimeout(200);
    } },
  // ADR-128: the cloze appended last (13th), one dropdown answer accepted for everyone
  // (the seal in its cells, the answer beside the key); a wrong cell's corner
  // card; the panel's section of the answers to accept.
  { name: "grading-cloze", role: "teacher", path: "/evaluations/closed/grading", act: (p) => nextQuestion(p, 12) },
  { name: "grading-cloze-accept", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await nextQuestion(p, 12);
      const corner = p.getByRole("button", { name: /^(Accept this answer|Accepter cette réponse)$/, includeHidden: true }).first();
      await corner.locator("xpath=ancestor::td").hover();
      await corner.click();
      await p.waitForTimeout(300);
    } },
  { name: "grading-cloze-panel", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await nextQuestion(p, 12);
      await p.locator("tbody tr", { has: p.getByRole("button", { name: /^(Accept this answer|Accepter cette réponse)$/, includeHidden: true }) }).first().click();
      await p.waitForTimeout(400);
    } },
  { name: "grading-codeimage", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, act: (p) => nextQuestion(p, 6) },
  { name: "grading-diagram", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, act: (p) => nextQuestion(p, 7) },
  { name: "grading-diagram-panel", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, fold: true, act: async (p) => { await nextQuestion(p, 7); await openRow(p, 1); } },
  // The blocks question, appended last after the parameterized one (docs/04 §4.17): the program column, then a review in the panel.
  { name: "grading-blocks", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, act: (p) => nextQuestion(p, 10) },
  { name: "grading-blocks-panel", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, fold: true, act: async (p) => { await nextQuestion(p, 10); await openRow(p, 1); } },
  // The logic question, appended after the blocks one (docs/04 §4.18): the rows column, then a review in the panel.
  { name: "grading-logic", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, act: (p) => nextQuestion(p, 11) },
  { name: "grading-logic-panel", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, fold: true, act: async (p) => { await nextQuestion(p, 11); await openRow(p, 1); } },
  { name: "grading-logic-failing", role: "teacher", path: "/evaluations/closed/grading", settle: 3000, fold: true, act: async (p) => { await nextQuestion(p, 11); await openRow(p, 7); await p.getByText(/^(Failing rows|Lignes fausses)$/).scrollIntoViewIfNeeded(); await p.waitForTimeout(300); } },
  // ADR-056 §9: the parameterized question, the closed evaluation's tenth —
  // the question as written on the key's row, the rows by verdict, an
  // answer's own values and key, and the variables on the key's panel.
  { name: "grading-param", role: "teacher", path: "/evaluations/closed/grading", act: (p) => nextQuestion(p, 9) },
  { name: "grading-param-panel", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => { await nextQuestion(p, 9); await openRow(p, 1); } },
  { name: "grading-param-expected", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => { await nextQuestion(p, 9); await openRow(p, 0); } },
  // ADR-044: the table and its layers — the question menu, the answer
  // panel (an answer, the key, the adjustment), the filters, a sort, names.
  { name: "grading-menu", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^Question 1 (of|sur) / }).first().click();
    } },
  { name: "grading-panel", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await openRow(p, 1);
    } },
  { name: "grading-panel-expected", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await openRow(p, 0);
    } },
  // Issue #553: a failed code answer whose first case differs by a leading
  // space only — the glyphs come on by themselves; then the diff view.
  { name: "grading-panel-output", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await openFailedCode(p);
    } },
  { name: "grading-panel-output-diff", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await openFailedCode(p);
      await p.getByRole("radio", { name: /^(Diff|Différences)$/ }).first().click({ force: true });
      await p.evaluate(() => localStorage.removeItem("quiz.outputMode"));
    } },
  { name: "grading-override", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await openRow(p, 1);
      await p.getByRole("dialog").getByRole("button", { name: /^(Adjust|Modifier)$/ }).click();
    } },
  { name: "grading-batch-confirm", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await nextQuestion(p, 3);
      await p.getByRole("button", { name: /^(Validate|Valider) \d+/ }).first().click();
    } },
  { name: "grading-todo", role: "teacher", path: "/evaluations/closed/grading", act: async (p) => {
      await nextQuestion(p, 3);
      await p.locator("label").filter({ hasText: /^(To validate|À valider)/ }).first().click();
    } },
  { name: "grading-ai", role: "teacher", path: "/evaluations/closed/grading", act: async (p) => {
      await nextQuestion(p, 3);
      await p.locator("label").filter({ hasText: /^(AI|IA)$/ }).first().click();
    } },
  { name: "grading-sorted", role: "teacher", path: "/evaluations/closed/grading", act: async (p) => {
      await p.getByRole("button", { name: /^(Points)$/ }).first().click();
    } },
  { name: "grading-names", role: "teacher", path: "/evaluations/closed/grading", act: async (p) => {
      await p.getByRole("switch", { name: /^(Anonymise|Anonymiser)$/ }).click();
      await p.waitForTimeout(500);
    } },
  { name: "grading-regrade", role: "teacher", path: "/evaluations/closed/grading", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(Re-grade|Re-corriger)/ }).first().click();
    } },
  { name: "grading-empty", role: "teacher", path: "/evaluations/closed/grading?empty=1", settle: 800 },
  { name: "grading-error", role: "teacher", path: "/evaluations/closed/grading?fail=1", settle: 2500 },
  { name: "grading-loading", role: "teacher", path: "/evaluations/closed/grading?slow=1", settle: 300 },
  // ADR-068 §3 (amended 2026-10-10): released, the panel is an owner's to
  // change; an assistant reads it, one line saying why, and an evaluation
  // students took offers them a greyed-out Delete.
  { name: "grading-released-assistant", role: "teacher", path: "/evaluations/released/grading?assistant=1" },
  { name: "eval-list-delete-assistant", role: "teacher", path: "/classrooms/r1?assistant=1", fold: true, act: (p) => openRowMenu(p, /^(Actions for|Actions pour) Test d/) },

  { name: "results", role: "teacher", path: "/evaluations/closed/results" },
  { name: "results-practised", role: "teacher", path: "/evaluations/closed/results?practised=1" },
  // The table filtered to one bar of the histogram (#971).
  { name: "results-bucket", role: "teacher", path: "/evaluations/closed/results?bucket=4" },
  { name: "results-released", role: "teacher", path: "/evaluations/released/results" },
  { name: "results-questions", role: "teacher", path: "/evaluations/closed/results?tab=questions", settle: 2500 },
  // One student's copy, opened from their row: the whole correction, before any release.
  { name: "results-copy", role: "teacher", path: "/evaluations/closed/results", fold: true, settle: 1500, act: (p) => p.locator("tbody tr[tabindex]").first().click() },
  // ADR-125: a paper copy, entered from a student's row of the running exam that prints (`mock/paper.ts`).
  { name: "paper-entry-live", role: "teacher", ...liveAllOn(PAPER_EXAM), path: `/evaluations/${PAPER_EXAM}/live`, fold: true },
  { name: "paper-entry-dialog", role: "teacher", path: `/evaluations/${PAPER_EXAM}/live`, fold: true, act: (p) =>
      p.getByRole("button", { name: /enter a paper copy|saisir une copie papier/i }).first().click() },
  // ADR-148: the exam has three variants, so the dialog asks the copy's first.
  { name: "paper-entry-variant", role: "teacher", path: `/evaluations/${PAPER_EXAM}/live`, fold: true, act: async (p) => {
      await p.getByRole("button", { name: /enter a paper copy|saisir une copie papier/i }).first().click();
      await p.getByLabel(/variant of the copy|variante de la copie/i).selectOption("2");
    } },
  { name: "paper-entry-page", role: "teacher", path: `/evaluations/${PAPER_EXAM}/live`, fold: true, settle: 1500, act: async (p) => {
      await p.getByRole("button", { name: /enter a paper copy|saisir une copie papier/i }).first().click();
      await p.getByLabel(/variant of the copy|variante de la copie/i).selectOption("2");
      await p.getByRole("button", { name: /start the entry|commencer la saisie/i }).click();
    } },
  // The correction on a beamer (ADR-033): hidden, revealed (R), and walked
  // down to the cloze, the eighth question, whose blanks carry their bars.
  { name: "correction", role: "teacher", path: "/evaluations/closed/correction", fold: true, settle: 2500, act: (p) => projectNext(p, 1) },
  { name: "correction-revealed", role: "teacher", path: "/evaluations/closed/correction", fold: true, settle: 2500, act: async (p) => { await projectNext(p, 1); await p.keyboard.press("r"); } },
  { name: "correction-code-revealed", role: "teacher", path: "/evaluations/closed/correction", fold: true, settle: 2500, act: (p) => p.keyboard.press("r") },
  { name: "correction-cloze", role: "teacher", path: "/evaluations/closed/correction", fold: true, settle: 2500, act: (p) => projectNext(p, 7) },
  { name: "correction-param-revealed", role: "teacher", path: "/evaluations/closed/correction", fold: true, settle: 2500, act: async (p) => { await projectNext(p, 9); await p.keyboard.press("r"); } },
  { name: "correction-cloze-revealed", role: "teacher", path: "/evaluations/closed/correction", fold: true, settle: 2500, act: async (p) => { await projectNext(p, 7); await p.keyboard.press("r"); } },
  { name: "results-release-confirm", role: "teacher", path: "/evaluations/closed/results", fold: true, act: (p) => p.getByRole("button", { name: /publish results|publier les résultats/i }).first().click() },
  { name: "results-empty", role: "teacher", path: "/evaluations/closed/results?empty=1", settle: 800 },
  { name: "results-error", role: "teacher", path: "/evaluations/closed/results?fail=1", settle: 2500 },

  { name: "feedback", role: "student", path: `/attempts/${ATTEMPT_PAST}/feedback` },
  // ADR-139: the released exam's contestations — the student's cards (one
  // open, one accepted, one refused, one still contestable: the `feedback`
  // scene above) and the form;
  // the grading screen on its contested filter, the reason folded under
  // Anonymise, the owner's answer; the results' line, its Extend dialog;
  // the gradebook's flag; the window's setting beside the feedback.
  { name: "contest-dialog", role: "student", path: `/attempts/${ATTEMPT_PAST}/feedback`, fold: true, act: (p) => openContestDialog(p) },
  // The French copy in place (not kept in the guide).
  { name: "contest-dialog-fr", role: "student", lang: "fr", path: `/attempts/${ATTEMPT_PAST}/feedback`, fold: true, act: (p) => openContestDialog(p) },
  { name: "contest-grading", role: "teacher", path: "/evaluations/released/grading?filter=contested", settle: 2500 },
  { name: "contest-grading-folded", role: "teacher", path: "/evaluations/released/grading?filter=contested", fold: true, settle: 2500, act: (p) => openOpenContested(p) },
  { name: "contest-grading-answer", role: "teacher", path: "/evaluations/released/grading?filter=contested", fold: true, settle: 2500, act: (p) => answerContestation(p) },
  { name: "contest-grading-answer-fr", role: "teacher", lang: "fr", path: "/evaluations/released/grading?filter=contested", fold: true, settle: 2500, act: (p) => answerContestation(p) },
  { name: "contest-grading-assistant", role: "teacher", path: "/evaluations/released/grading?filter=contested&assistant=1", fold: true, settle: 2500, act: (p) => openOpenContested(p) },
  // ADR-139 §14: an AI assistant's proposals — the block above the owner's answer (new points, a
  // refusal, a stale one, an answer accepted for everyone on the categorize question), the batch's
  // dialog in the contested filter, and an assistant of the course who may only discard.
  { name: "contest-proposal", role: "teacher", path: "/evaluations/released/grading?filter=contested", fold: true, settle: 2500, act: (p) => openProposal(p, /Le point retiré/) },
  { name: "contest-proposal-fr", role: "teacher", lang: "fr", path: "/evaluations/released/grading?filter=contested", fold: true, settle: 2500, act: (p) => openProposal(p, /Le point retiré/) },
  { name: "contest-proposal-refusal", role: "teacher", path: "/evaluations/released/grading?filter=contested", fold: true, settle: 2500, act: (p) => openProposal(p, /^(Refuse the contestation|Refuser la contestation)$/) },
  { name: "contest-proposal-stale", role: "teacher", path: "/evaluations/released/grading?filter=contested", fold: true, settle: 2500, act: (p) => openProposal(p, /(cannot be confirmed|ne peut pas être confirmée)/) },
  { name: "contest-proposal-accepted", role: "teacher", path: `/evaluations/released/grading?filter=contested&item=${CATEGORIZE_ITEM}`, fold: true, settle: 2500, act: (p) => openProposal(p, /(Also changes|Modifie aussi)/) },
  { name: "contest-proposal-edit", role: "teacher", path: "/evaluations/released/grading?filter=contested", fold: true, settle: 2500, act: (p) => editProposal(p) },
  { name: "contest-proposal-batch", role: "teacher", path: "/evaluations/released/grading?filter=contested", settle: 2500, fold: true, act: (p) => p.getByRole("button", { name: /^(Confirm the proposals|Confirmer les propositions)/ }).click() },
  { name: "contest-proposal-assistant", role: "teacher", path: "/evaluations/released/grading?filter=contested&assistant=1", fold: true, settle: 2500, act: (p) => openProposal(p, /Le point retiré/) },
  { name: "contest-results", role: "teacher", path: "/evaluations/released/results" },
  { name: "contest-results-extend", role: "teacher", path: "/evaluations/released/results", fold: true, act: (p) => p.getByRole("button", { name: /^(Extend|Prolonger)$/ }).click() },
  { name: "contest-gradebook", role: "teacher", path: "/classrooms/r1/grades" },
  // ADR-139 §15: the AI's agreement on the question bar (the essay, a third
  // of its proposals validated, some changed), its detail in the tooltip; the
  // released exam's Questions tab with the agreement and the contestations.
  { name: "agreement-grading", role: "teacher", path: "/evaluations/closed/grading", fold: true, settle: 2500, act: async (p) => {
      await nextQuestion(p, 4);
      await p.getByText(/^(AI: |IA\u202f: )\d+ (of|sur) \d+/).first().hover();
      await p.waitForTimeout(900);
    } },
  { name: "agreement-results", role: "teacher", path: "/evaluations/released/results?tab=questions", fold: true, settle: 2500, act: async (p) => {
      await p.getByText(/^(AI proposals unchanged|Propositions de l'IA inchangées)/).first().evaluate((el) => el.scrollIntoView({ block: "start" }));
      await p.evaluate(() => window.scrollBy(0, -260));
      await p.waitForTimeout(400);
    } },
  { name: "agreement-results-fr", role: "teacher", lang: "fr", path: "/evaluations/released/results?tab=questions", fold: true, settle: 2500 },
  { name: "contest-config", role: "teacher", path: "/evaluations/draft?step=timing", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(advanced options|options avancées)$/i }).first().click();
      const row = p.getByRole("spinbutton", { name: /^Contestations$/ });
      await row.waitFor();
      await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
    } },
  // F-EXP-06: the student's own copy, PDF or JSON, from a quiet row under the score.
  { name: "feedback-download", role: "student", path: `/attempts/${ATTEMPT_PAST}/feedback`, fold: true, act: async (p) => { await p.getByRole("button", { name: /^(Download my copy|Télécharger ma copie)$/ }).click(); await p.getByRole("menuitem").first().waitFor(); } },
  // ADR-118 §5: the key published, an essay's validated points per criterion under the answer.
  { name: "feedback-rich", role: "student", path: `/attempts/${ATTEMPT_PAST}/feedback?showkey=1`, fold: true, act: async (p) => {
      const list = p.getByRole("list", { name: /^(Points per criterion|Points par critère)$/ }).first();
      await list.waitFor();
      await list.evaluate((el) => el.scrollIntoView({ block: "center" }));
    } },
  // ADR-026 (#130): negative marking, the mock's `?negative=1` scene flag.
  { name: "negative-eval-advanced", role: "teacher", path: "/evaluations/draft?step=timing&negative=1", act: (p) => p.getByRole("button", { name: /^advanced options$/i }).first().click() },
  { name: "negative-lobby", role: "student", path: `${TAKE}?scene=lobby&negative=1` },
  { name: "negative-player-mcq", role: "student", path: `${TAKE}?scene=running&negative=1` },
  { name: "negative-grading", role: "teacher", path: "/evaluations/closed/grading?negative=1", act: (p) => nextQuestion(p, 1) },
  { name: "negative-grading-override", role: "teacher", path: "/evaluations/closed/grading?negative=1", fold: true, act: async (p) => { await openRow(p, 1); await p.getByRole("dialog").getByRole("button", { name: /^(Adjust|Modifier)$/ }).click(); } },
  { name: "negative-results", role: "teacher", path: "/evaluations/released/results?negative=1" },
  { name: "negative-feedback", role: "student", path: `/attempts/${ATTEMPT_PAST}/feedback?negative=1` },
  { name: "feedback-pending", role: "student", path: `/attempts/${ATTEMPT_OPEN}/feedback` },
  { name: "feedback-error", role: "student", path: `/attempts/${ATTEMPT_PAST}/feedback?fail=1`, settle: 2500 },

  // The signed-out door. The mock has no "no persona" mode: signing out from
  // the account menu is how a browser gets there, and it is the same path a
  // teacher takes.
  { name: "landing", role: "teacher", path: "/", act: async (p) => {
      await p.getByRole("button", { name: /^(user menu|menu du compte)/i }).first().click();
      await p.getByRole("menuitem", { name: /sign out|se déconnecter/i }).click();
    } },
  // ADR-111 §6: a sign-in the door refused, drawn with no session.
  { name: "login-refused", role: "student", path: "/sign-in/refused?reason=not_invited" },
  // N-DATA-07: the "Data and privacy" page, static and public, in both languages.
  { name: "privacy", role: "student", path: "/privacy" },
  { name: "privacy-fr", role: "student", path: "/privacy", ls: { "quiz-locale": "fr" } },

  // What's new (ADR-087): the dialog after an update, and the history page.
  { name: "whats-new-dialog", role: "teacher", path: "/?whatsnew=1", fold: true },
  { name: "whats-new-dialog-student", role: "student", path: "/?whatsnew=1", fold: true },
  { name: "whats-new", role: "teacher", path: "/whats-new" },
  { name: "whats-new-empty", role: "student", path: "/whats-new?empty=1" },

  // Settings and administration
  { name: "settings", role: "teacher", path: "/settings" },
  // F-GH-05 (M2-07): the GitHub card, linked and not.
  { name: "settings-github-linked", role: "teacher", path: "/settings", fold: true, act: (p) => p.getByRole("heading", { name: "GitHub" }).scrollIntoViewIfNeeded() },
  { name: "settings-github-unlinked", role: "teacher", path: "/settings?unlinked=1", fold: true, act: (p) => p.getByRole("heading", { name: "GitHub" }).scrollIntoViewIfNeeded() },
  { name: "settings-github-student", role: "student", path: "/settings?unlinked=1", fold: true, act: (p) => p.getByRole("heading", { name: "GitHub" }).scrollIntoViewIfNeeded() },
  // ADR-112: the personal data export, one secondary link.
  { name: "settings-data-export", role: "student", path: "/settings", fold: true, act: (p) => p.getByRole("heading", { name: /^(your data|vos données)$/i }).scrollIntoViewIfNeeded() },
  // ADR-117 §5: anonymize my own account (its typed confirmation), the
  // landing page after it, and the notice of a sign-in that ended a dormancy.
  {
    name: "settings-anonymize",
    role: "student",
    path: "/settings",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /anonymize my account|anonymiser mon compte/i }).click();
      await p.getByRole("dialog").waitFor();
    },
  },
  { name: "landing-anonymized", role: "student", path: "/?as=guest&anonymized=1" },
  { name: "account-reactivated", role: "student", path: "/?reactivated=1", fold: true },
  // ADR-054: an admin's Super Powers, off and on, and the red banner above
  // everything — its minutes, its last-five-minutes countdown, and stacked
  // over the student view's banner.
  { name: "settings-admin", role: "admin", path: "/settings?superpowers=0&lastminutes=0" },
  { name: "settings-superpowers", role: "admin", path: "/settings?superpowers=1&lastminutes=0" },
  { name: "superpowers-banner", role: "admin", path: "/?superpowers=1&lastminutes=0", fold: true },
  { name: "superpowers-ending", role: "admin", path: "/?superpowers=0&lastminutes=1", fold: true },
  { name: "superpowers-student-view", role: "admin", path: "/?superpowers=1&lastminutes=0", fold: true, ss: { "quiz-view-as": "student", "quiz-view-as-return": "/" } },
  // The App channel's toast (ADR-030 §a): `?notify=1` makes a student join
  // PRG1-2026 a moment after the page loads, and the bell's toast shows it.
  {
    name: "notification-toast",
    role: "teacher",
    path: "/?notify=1",
    fold: true,
    act: (p) => p.getByText(/students joined PRG1-2026|étudiants ont rejoint PRG1-2026/).waitFor({ timeout: 5000 }),
  },
  // The phone's floating action button (#450): take them at --width=390, the
  // FAB exists under `lg` only. Extended at the top, a circle once scrolled,
  // and a toast standing above it.
  { name: "fab-home", role: "teacher", path: "/", fold: true },
  { name: "fab-home-scrolled", role: "teacher", path: "/", fold: true, act: (p) => p.evaluate(() => window.scrollTo(0, 400)) },
  { name: "fab-pools", role: "teacher", path: "/pools", fold: true },
  { name: "fab-pool", role: "teacher", path: "/pools/p1", fold: true },
  // While the bulk bar is up, the FAB steps aside.
  { name: "fab-pool-selection", role: "teacher", path: "/pools/p1", fold: true, act: (p) => p.getByRole("checkbox").nth(1).check() },
  { name: "fab-course-classrooms", role: "teacher", path: "/courses/c1", fold: true },
  { name: "fab-course-classrooms-scrolled", role: "teacher", path: "/courses/c1", fold: true, act: (p) => p.evaluate(() => window.scrollTo(0, 400)) },
  {
    name: "fab-toast",
    role: "teacher",
    path: "/?notify=1",
    fold: true,
    act: (p) => p.getByText(/students joined PRG1-2026|étudiants ont rejoint PRG1-2026/).waitFor({ timeout: 5000 }),
  },
  { name: "settings-avatar", role: "teacher", path: "/settings", act: (p) => p.getByRole("button", { name: /change picture/i }).first().click() },
  { name: "settings-tokens-empty", role: "teacher", path: "/settings?empty=1" },
  // ADR-023: the consent page an assistant sends the teacher to.
  { name: "oauth-consent", role: "teacher", path: "/oauth/authorize/0190d3c4-0000-7000-8000-000000000001" },
  { name: "oauth-consent-fr", role: "teacher", lang: "fr", path: "/oauth/authorize/0190d3c4-0000-7000-8000-000000000001" },
  // ADR-139 §14: a connection and a token made before the contestations' consent say so.
  { name: "settings-consent-older", role: "teacher", path: "/settings", fold: true, act: (p) => p.getByRole("heading", { name: /^(API tokens|Jetons d'API)$/ }).scrollIntoViewIfNeeded() },
  { name: "settings-consent-older-fr", role: "teacher", lang: "fr", path: "/settings", fold: true, act: (p) => p.getByRole("heading", { name: /^(API tokens|Jetons d'API)$/ }).scrollIntoViewIfNeeded() },
  { name: "oauth-consent-loopback", role: "teacher", path: "/oauth/authorize/0190d3c4-0000-7000-8000-000000000001?loopback=1" },
  { name: "oauth-invalid", role: "teacher", path: "/oauth/authorize/invalid?reason=invalid_redirect_uri" },
  // ADR-030: the page the HEIG Quiz tab in Teams opens in the browser; a
  // token starting with `expired` is one the mock refuses.
  { name: "teams-link", role: "student", path: `/teams/link?token=${"T".repeat(43)}` },
  { name: "teams-link-expired", role: "student", path: `/teams/link?token=expired${"T".repeat(36)}` },
  // ADR-030: the tab itself, inside the mock's fake Teams (`mock/teams.ts`).
  { name: "teams-tab-outside", role: "student", path: "/teams" },
  { name: "teams-tab-unlinked", role: "student", path: "/teams?teams=unlinked" },
  { name: "teams-tab-linked", role: "student", path: "/teams?teams=linked" },
  { name: "teams-tab-target", role: "student", path: "/teams?teams=target" },
  { name: "teams-tab-sso", role: "student", path: "/teams?teams=sso" },
  { name: "teams-tab-refused", role: "student", path: "/teams?teams=refused" },
  { name: "settings-token-new", role: "teacher", path: "/settings", fold: true, act: (p) => p.getByRole("button", { name: /new token/i }).first().click() },
  {
    name: "settings-token-created",
    role: "teacher",
    path: "/settings",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /new token/i }).first().click();
      await p.getByRole("dialog").getByRole("textbox").fill("Claude Desktop");
      await p.getByRole("button", { name: /create token/i }).click();
      await p.getByRole("dialog", { name: /token created/i }).waitFor();
    },
  },
  // ADR-113: a full API token — no "Never", and a command line at the reveal.
  {
    name: "settings-token-new-api",
    role: "teacher",
    path: "/settings",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /new token/i }).first().click();
      await p.getByRole("dialog").getByRole("radio", { name: /full api|api complète/i }).check();
    },
  },
  {
    name: "settings-token-created-api",
    role: "teacher",
    path: "/settings",
    fold: true,
    act: async (p) => {
      await p.getByRole("button", { name: /new token/i }).first().click();
      await p.getByRole("dialog").getByRole("textbox").fill("Import script");
      await p.getByRole("dialog").getByRole("radio", { name: /full api|api complète/i }).check();
      await p.getByRole("button", { name: /create token/i }).click();
      await p.getByRole("dialog", { name: /token created/i }).waitFor();
    },
  },
  { name: "admin", role: "admin", path: "/admin" },
  // ADR-047 §4 (M6-06): the workspace grant beside each teacher grant.
  { name: "admin-workspace-grants", role: "admin", path: "/admin?codespace=1" },
  { name: "admin-empty", role: "admin", path: "/admin?empty=1" },
  { name: "admin-error", role: "admin", path: "/admin?fail=1", settle: 2500 },
  { name: "admin-loading", role: "admin", path: "/admin?slow=1", settle: 300 },
  // ADR-117 §6: the inactive accounts, Super Powers on, each row with its "Anonymize…".
  { name: "admin-inactive-superpowers", role: "admin", path: "/admin?superpowers=1&lastminutes=0", act: (p) => p.locator("label").filter({ hasText: /^(Inactive|Sans activité)$/ }).click() },
  // ADR-051 §5: the kiosk stations' own tab, a station waiting for its name first; none yet.
  { name: "admin-kiosk", role: "admin", path: "/admin?tab=kiosk" },
  { name: "admin-kiosk-empty", role: "admin", path: "/admin?tab=kiosk&empty=1" },
  // F-ADMIN-09 (ADR-107): the platform's activity, and its states.
  { name: "admin-activity", role: "admin", path: "/admin?tab=activity" },
  { name: "admin-activity-empty", role: "admin", path: "/admin?tab=activity&empty=1" },
  { name: "admin-activity-error", role: "admin", path: "/admin?tab=activity&fail=1", settle: 2500 },
  { name: "admin-activity-loading", role: "admin", path: "/admin?tab=activity&slow=1", settle: 300 },
  // F-ADMIN-06: the scheduled tasks, one of each state.
  { name: "admin-tasks", role: "admin", path: "/admin?tab=tasks" },
  { name: "admin-tasks-error", role: "admin", path: "/admin?tab=tasks&fail=1", settle: 2500 },
  // N-OPS-03 (ADR-055): the system status, healthy, degraded, and its states.
  { name: "admin-llm", role: "admin", path: "/admin?tab=llm&empty=0" },
  { name: "admin-llm-empty", role: "admin", path: "/admin?tab=llm&empty=1" },
  { name: "admin-llm-error", role: "admin", path: "/admin?tab=llm&fail=1", settle: 2500 },
  // ADR-081, fifth addendum: the concept curation queue, a sheet on an unused concept and on a used one (Delete disabled).
  { name: "admin-concepts", role: "admin", path: "/admin?tab=concepts" },
  { name: "admin-concepts-sheet", role: "admin", path: "/admin?tab=concepts", fold: true, act: (p) => p.getByRole("button", { name: /^edit récursivité/i }).click() },
  { name: "admin-concepts-sheet-used", role: "admin", path: "/admin?tab=concepts", fold: true, act: (p) => p.getByRole("button", { name: /^edit two's complement/i }).click() },
  // #897 step B: the Unplaced filter, and the path at the top of the sheet of a concept with two broader ones.
  { name: "admin-concepts-unplaced", role: "admin", path: "/admin?tab=concepts", act: (p) => p.getByRole("radio", { name: /^unplaced/i }).check({ force: true }) },
  { name: "admin-concepts-sheet-path", role: "admin", path: "/admin?tab=concepts", fold: true, act: (p) => p.getByRole("button", { name: /^edit fuite mémoire/i }).click() },
  // #897: the queue read as a tree, then searched (the match's ancestors drawn as its path).
  { name: "admin-concepts-tree", role: "admin", path: "/admin?tab=concepts", act: (p) => p.getByRole("radio", { name: /^tree$/i }).check({ force: true }) },
  { name: "admin-concepts-tree-search", role: "admin", path: "/admin?tab=concepts", act: async (p) => {
      await p.getByRole("radio", { name: /^tree$/i }).check({ force: true });
      await p.getByRole("searchbox", { name: /search a concept/i }).fill("fuite");
    } },
  // The merge dialog over the sheet of a used concept, a target picked (what the merge does is said before the confirmation).
  { name: "admin-concepts-merge", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^edit two's complement/i }).click();
      await p.getByRole("dialog").getByRole("button", { name: /^merge into/i }).click();
      await p.getByRole("searchbox", { name: /search a validated concept/i }).fill("pointer");
      await p.getByRole("radio", { name: /^pointer/i }).first().check({ force: true });
      await p.getByRole("checkbox", { name: /as an alias of/i }).check({ force: true });
    } },
  // Probable duplicates (fifth addendum, PR4a): the filter's pairs, one per reason, then a merge opened with its target chosen.
  { name: "admin-concepts-duplicates", role: "admin", path: "/admin?tab=concepts", act: async (p) => {
      await p.getByRole("radio", { name: /^duplicates/i }).check({ force: true });
      await skipCoach(p);
    } },
  // PR4b: "Ask the AI" answered, its pairs below the deterministic ones.
  { name: "admin-concepts-duplicates-ai", role: "admin", path: "/admin?tab=concepts", act: async (p) => {
      await p.getByRole("radio", { name: /^duplicates/i }).check({ force: true });
      await skipCoach(p);
      await p.getByRole("button", { name: /^ask the ai$/i }).click();
      await p.getByText("AI suggestion").first().waitFor();
    } },
  { name: "admin-concepts-duplicates-merge", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("radio", { name: /^duplicates/i }).check({ force: true });
      await p.getByRole("button", { name: /^merge dynamic alocation into/i }).click();
      await p.getByRole("dialog").waitFor();
    } },
  // ADR-114 (#897 step A1): the Relations view's candidates, two of them ticked with the bar, then accepted ("Added").
  { name: "admin-concepts-relation-review", role: "admin", path: "/admin?tab=concepts", act: async (p) => {
      await p.getByRole("radio", { name: /^relations$/i }).check({ force: true });
      await skipCoach(p);
      await p.getByRole("checkbox", { name: /under pointer$/i }).waitFor({ state: "attached" });
    } },
  { name: "admin-concepts-relation-review-selected", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("radio", { name: /^relations$/i }).check({ force: true });
      await skipCoach(p);
      await p.getByRole("checkbox", { name: /under pointer$/i }).check({ force: true });
      await p.getByRole("checkbox", { name: /related to stack$/i }).check({ force: true });
    } },
  { name: "admin-concepts-relation-review-accepted", role: "admin", path: "/admin?tab=concepts", act: async (p) => {
      await p.getByRole("radio", { name: /^relations$/i }).check({ force: true });
      await skipCoach(p);
      await p.getByRole("checkbox", { name: /under pointer$/i }).check({ force: true });
      await p.getByRole("checkbox", { name: /related to stack$/i }).check({ force: true });
      await p.getByRole("button", { name: /^accept the 2 selected$/i }).click();
      await p.getByText(/^added: 2/i).waitFor();
      await p.getByText(/^added$/i).first().waitFor();
    } },
  // ADR-114 §2 (#897 step A2): the model's proposals under the pre-pass, a top concept's group, three rows ticked, then accepted.
  ...[["admin-concepts-relation-review-ai", false], ["admin-concepts-relation-review-ai-accepted", true]].map(([name, accept]) => ({
    name, role: "admin", path: "/admin?tab=concepts", act: async (p) => {
      await p.getByRole("radio", { name: /^relations$/i }).check({ force: true });
      await skipCoach(p);
      await p.getByRole("button", { name: /^propose relations with ai$/i }).click();
      await p.getByText(/^new concept: data structure$/i).waitFor();
      for (const row of [/^stack under data structure$/i, /^heap related to stack$/i, /^hash table under array$/i]) {
        await p.getByRole("checkbox", { name: row }).check({ force: true });
      }
      if (!accept) return;
      await p.getByRole("button", { name: /^accept the 3 selected$/i }).click();
      await p.getByText(/^added: 3/i).waitFor();
    } })),
  // ADR-081 amendment of 2026-10-13 (#817): Fill with AI puts the proposal in the empty fields; a taken label is a "did you mean".
  { name: "admin-concepts-fill", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^edit récursivité/i }).click();
      await p.getByRole("button", { name: /^fill with ai$/i }).click();
      await p.getByText(/check them, then save/i).waitFor();
    } },
  { name: "admin-concepts-fill-taken", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^edit complément à 2/i }).click();
      await p.getByRole("button", { name: /^fill with ai$/i }).click();
      await p.getByText(/already names the concept/i).waitFor();
    } },
  // Curated aliases (fifth addendum, PR3): the sheet's Aliases section, then the collision warning an alias equal to another concept's label raises.
  { name: "admin-concepts-aliases", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^edit pointer$/i }).click();
      await p.getByRole("group", { name: /^aliases$/i }).scrollIntoViewIfNeeded();
    } },
  // ADR-081 sixth addendum 7c: the relations of a concept (one broader, one narrower) and the picker's broader path.
  { name: "admin-concepts-relations", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^edit allocation dynamique$|^edit dynamic allocation$/i }).click();
      await p.getByRole("group", { name: /^relations$/i }).scrollIntoViewIfNeeded();
    } },
  { name: "admin-concepts-relations-cycle", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^edit pointeur$|^edit pointer$/i }).click();
      await p.getByRole("searchbox", { name: /^search a broader concept$/i }).fill("fuite");
      await p.getByRole("group", { name: /^relations$/i }).scrollIntoViewIfNeeded();
    } },
  // #897 (step D closed): Pointer's read-only Narrower concepts, and its broader search on Heap, which "Currently holds" Memory leak. Take it at --width=390 too.
  { name: "admin-concepts-sheet-narrower", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^edit pointeur$|^edit pointer$/i }).click();
      await p.getByRole("searchbox", { name: /^search a broader concept$/i }).fill("tas");
      await p.getByText(/^currently holds/i).waitFor();
      await p.getByRole("list", { name: /^narrower concepts$/i }).scrollIntoViewIfNeeded();
    } },
  // ADR-114 §3 (#897 step A3): the sheet's Suggest a broader concept, Hash table's suggestions shown (one existing concept, one top to create).
  { name: "admin-concepts-sheet-broader-suggestion", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("listitem").filter({ hasText: /anglicisme/i }).getByRole("button", { name: /^edit hash table$/i }).click();
      await p.getByRole("button", { name: /^suggest a broader concept$/i }).click();
      await p.getByRole("list", { name: /^suggested broader concepts$/i }).scrollIntoViewIfNeeded();
    } },
  { name: "editor-concept-picker-path", role: "teacher", path: "/questions/q2", fold: true, act: async (p) => {
      await p.getByRole("combobox", { name: /concept|notion/i }).first().fill("fuite");
      await p.getByRole("listbox").first().scrollIntoViewIfNeeded();
      await p.waitForTimeout(600);
    } },
  { name: "admin-concepts-alias-collision", role: "admin", path: "/admin?tab=concepts", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^edit pointer$/i }).click();
      await p.getByRole("textbox", { name: /^new alias$/i }).fill("array");
      await p.getByRole("button", { name: /^add alias$/i }).click();
      await p.getByRole("dialog", { name: /already designates another concept/i }).waitFor();
    } },
  { name: "admin-concepts-empty", role: "admin", path: "/admin?tab=concepts&empty=1" },
  { name: "admin-concepts-error", role: "admin", path: "/admin?tab=concepts&fail=1", settle: 2500 },
  { name: "admin-concepts-loading", role: "admin", path: "/admin?tab=concepts&slow=1", settle: 300 },
  { name: "admin-system", role: "admin", path: "/admin?tab=system&degraded=0" },
  { name: "admin-system-degraded", role: "admin", path: "/admin?tab=system&degraded=1" },
  { name: "admin-system-error", role: "admin", path: "/admin?tab=system&fail=1", settle: 2500 },
  { name: "admin-system-loading", role: "admin", path: "/admin?tab=system&slow=1", settle: 300 },
  // ADR-146 §8 (`?codespace=1`): the engine's store of workspace images, under the checks.
  { name: "admin-system-images", role: "admin", path: "/admin?tab=system&degraded=0&codespace=1&projects=1" },
  // ADR-055 §5: the administrators' health alert, in the bell and in the settings.
  { name: "notifications-admin", role: "admin", path: "/", fold: true, act: async (p) => { await p.getByRole("button", { name: /^user menu/i }).first().click(); await p.getByRole("menuitem", { name: /^notifications/i }).click(); } },
  // ADR-034 §6: a session an administrator opened in the student's name, told afterwards.
  { name: "notifications-student", role: "student", path: "/", fold: true, act: async (p) => { await p.getByRole("button", { name: /^user menu/i }).first().click(); await p.getByRole("menuitem", { name: /^notifications/i }).click(); } },
  { name: "settings-admin", role: "admin", path: "/settings" },
  // F-JRN-07 (M4-04): the journal reader. `?journal=1` gives PRG1-2026 (r1)
  // its journal; without it a teacher is sent to the classroom (no Journal tab, M4-05). The student
  // reads the home page and its TOC, under the strip of pages; below 1280 px
  // the TOC is an "On this page" disclosure (opened by the phone scene); a
  // folder's menu, opened from its chevron; the teacher reads a draft with its
  // badges and warnings; a page nobody has is the not-found page.
  { name: "journal-student", role: "student", path: "/classrooms/r1/journal?journal=1" },
  // A GitHub-mode journal: the student reads its repository's link where the staff have their bar.
  { name: "journal-student-github", role: "student", path: "/classrooms/r1/journal?journal=1&journalgithub=1" },
  { name: "journal-phone", role: "student", path: "/classrooms/r1/journal/README.md?journal=1", fold: true, act: async (p) => {
      // From 1280 px the TOC is a column, not a disclosure: nothing to open.
      const toggle = p.getByRole("button", { name: /^(on this page|sur cette page)$/i });
      if (await toggle.isVisible()) await toggle.click();
    } },
  { name: "journal-folder-menu", role: "teacher", path: "/classrooms/r1/journal/10-semaine-1/10-pointeurs.md?journal=1", fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(pages in|pages de) semaine 1 /i }).click();
    } },
  { name: "journal-teacher-hidden", role: "teacher", path: "/classrooms/r1/journal/20-semaine%202%20%C3%A9t%C3%A9/20-brouillon.md?journal=1" },
  { name: "journal-not-found", role: "student", path: "/classrooms/r1/journal/99-nulle-part.md?journal=1" },
  { name: "journal-loading", role: "student", path: "/classrooms/r1/journal?journal=1&slow=1", settle: 300 },
  { name: "journal-error", role: "student", path: "/classrooms/r1/journal?journal=1&fail=1", settle: 2500 },
  // The strip of a semester's journal: the entry being read centred (at the
  // start, in the middle under All pages, at the end), a chevron on each
  // hidden side for a mouse, All pages beside it, opened on the page being
  // read; a journal that fits has neither. Under the page, Previous and
  // Next: none after the last page, a nested neighbour under its folder's
  // name, the eye on a hidden one for the staff. `--touch --width=360
  // --width=390` for the phone.
  { name: "journal-strip-start", role: "student", path: "/classrooms/r1/journal/README.md?journal=1", fold: true },
  { name: "journal-strip-end", role: "student", path: "/classrooms/r1/journal/90-annexes/20-style.md?journal=1" },
  { name: "journal-strip-short", role: "student", path: "/classrooms/r1/journal/10-semaine-1/README.md?journal=1&journalshort=1" },
  { name: "journal-all-pages", role: "teacher", path: "/classrooms/r1/journal/26-semaine-8/README.md?journal=1", fold: true, act: (p) => p.getByRole("button", { name: /^(all pages|toutes les pages)$/i }).click() },
  { name: "journal-pager-staff", role: "teacher", path: "/classrooms/r1/journal/25-semaine-7/README.md?journal=1" },
  // F-JRN-10 (M4-06): the editor, opened from Edit in the staff bar on a page
  // with front matter, `_` emphasis, a fence, KaTeX, a table and raw HTML;
  // its source view with the server's preview; a save refused because the
  // file moved (`?journalconflict=1`), the draft kept; the front matter as
  // fields, edited; and leaving with unsaved changes.
  { name: "journal-edit", role: "teacher", path: `${JOURNAL_EDIT}?journal=1&journalconflict=0`, act: openEditor },
  { name: "journal-edit-source", role: "teacher", path: `${JOURNAL_EDIT}?journal=1&journalconflict=0`, act: async (p) => {
      await openEditor(p);
      await p.getByRole("button", { name: /^(markdown source|source markdown)$/i }).first().click();
      await p.getByRole("button", { name: /^(preview|aperçu)$/i }).click();
      await p.waitForTimeout(600);
    } },
  { name: "journal-edit-conflict", role: "teacher", path: `${JOURNAL_EDIT}?journal=1&journalconflict=1`, act: async (p) => {
      await openEditor(p);
      await typeInEditor(p);
      await p.getByRole("button", { name: /^(save|enregistrer)$/i }).click();
      await p.getByText(/^(someone saved this page|quelqu'un a enregistré cette page)/i).waitFor();
    } },
  { name: "journal-edit-frontmatter", role: "teacher", path: `${JOURNAL_EDIT}?journal=1&journalconflict=0`, act: async (p) => {
      await openEditor(p);
      await p.getByLabel(/^(title|titre)$/i).fill("Les pointeurs, pas à pas");
      await p.getByRole("switch", { name: /^(draft|brouillon)$/i }).click();
    } },
  { name: "journal-edit-unsaved", role: "teacher", path: `${JOURNAL_EDIT}?journal=1&journalconflict=0`, fold: true, act: async (p) => {
      await openEditor(p);
      await typeInEditor(p);
      await p.getByRole("button", { name: /^(cancel|annuler)$/i }).click();
    } },
  // ADR-057 (M4-09): a Quiz-mode page's history, an older version on view,
  // and the deleted pages.
  { name: "journal-revisions", role: "teacher", path: `${JOURNAL_EDIT}?journal=1`, fold: true, act: async (p) => {
      await journalPagesMenu(p, /^(history|historique)$/i);
      await p.getByRole("dialog").getByRole("button", { name: /Anne Dupuis/ }).click();
      await p.waitForTimeout(600);
    } },
  { name: "journal-revisions-source", role: "teacher", path: `${JOURNAL_EDIT}?journal=1`, fold: true, act: async (p) => {
      await journalPagesMenu(p, /^(history|historique)$/i);
      await p.getByRole("radio", { name: /^markdown$/i }).check({ force: true });
      await p.waitForTimeout(400);
    } },
  { name: "journal-deleted", role: "teacher", path: `${JOURNAL_EDIT}?journal=1`, fold: true, act: (p) => journalPagesMenu(p, /^(deleted pages|pages supprimées)$/i) },
  // The calculator's dock on the player (ADR-069), the `ToolDock` it shares
  // with the assistant below.
  { name: "calculator-dock", role: "student", path: `${TAKE}?calculator=1&scene=running`, fold: true },
  { name: "calculator-dock-open", role: "student", path: `${TAKE}?calculator=1&scene=running`, fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(calculator|calculatrice)$/i }).click();
      await p.waitForTimeout(400);
    } },
  // The notepad (ADR-090): stacked above the calculator, one panel at a
  // time; the advanced setting; the waiting room's two lines.
  { name: "notepad-dock", role: "student", path: `${TAKE}?calculator=1&notepad=1&scene=running`, fold: true },
  { name: "notepad-dock-open", role: "student", path: `${TAKE}?calculator=1&nocopy=1&scene=running`, fold: true, act: async (p) => {
      await p.getByRole("button", { name: /^(notepad|calepin)$/i }).click();
      await p.getByRole("textbox", { name: /^page 1/i }).fill("F = m·a\nm = 2 kg, a = 3 m/s²\n→ F = 6 N\n\nTODO: check question 4 units");
      await p.waitForTimeout(400);
    } },
  { name: "notepad-eval-advanced", role: "teacher", path: "/evaluations/draft?step=timing&notepad=1", act: (p) => p.getByRole("button", { name: /^advanced options$/i }).first().click() },
  { name: "notepad-lobby", role: "student", path: `${TAKE}?scene=lobby&calculator=1&nocopy=1` },
  // The teacher assistant (ADR-080): its button at the bottom right, the
  // chat it opens (the mock answers as the development stub), its history.
  { name: "assist-closed", role: "teacher", path: "/pools/p1", fold: true, act: skipCoach },
  { name: "assist-open", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /^(ask the help assistant|demander à l'assistant d'aide)$/i }).click();
      await p.getByRole("textbox", { name: /question/i }).fill("À quoi sert l'option Grouper du tableau ?");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(800);
    } },
  // A low screen (#450): take it at --width=844 --height=390, a phone in
  // landscape, where the chat opens as a full-height sheet — as it does at
  // 390×844, a phone held upright (#849); from `sm` wide and taller than
  // 480 px it is the floating panel. `fab-toast` at 844×390 shows the toasts at the top.
  { name: "assist-low-screen", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /^(ask the help assistant|demander à l'assistant d'aide)$/i }).click();
      await p.getByRole("textbox", { name: /question/i }).fill("À quoi sert l'option Grouper du tableau ?");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(800);
    } },
  // P2 (ADR-080 amendment of 2026-10-08): the data notice above the
  // composer, and the stub's results path off a classroom: the mock's ids
  // are not uuids, so it never sends one, and the stub asks for a classroom.
  { name: "assist-p2-notice", role: "teacher", path: "/classrooms/r1", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /^(ask the help assistant|demander à l'assistant d'aide)$/i }).click();
      await p.getByRole("button", { name: /^(new conversation|nouvelle conversation)$/i }).click();
      await p.waitForTimeout(400);
    } },
  { name: "assist-p2-results-no-classroom", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /^(ask the help assistant|demander à l'assistant d'aide)$/i }).click();
      await p.getByRole("button", { name: /^(new conversation|nouvelle conversation)$/i }).click();
      await p.getByRole("textbox", { name: /question/i }).fill("Quelle est la moyenne de chaque étudiant ?");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(800);
    } },
  // P2b (ADR-080 amendment of 2026-10-08): asked from the pools list, the
  // stub opens the pool it names, searched by its concept; the panel stays open.
  { name: "assist-p2b-pool-opened", role: "teacher", path: "/pools", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /^(ask the help assistant|demander à l'assistant d'aide)$/i }).click();
      await p.getByRole("button", { name: /^(new conversation|nouvelle conversation)$/i }).click();
      await p.getByRole("textbox", { name: /question/i }).fill("Montre-moi les questions de la banque Programmation C, seulement tag:pointeurs");
      await p.keyboard.press("Enter");
      await p.waitForURL(/\/pools\/p1\?q=%23pointeurs/);
      await p.waitForTimeout(1200);
      // The pool's first-visit tour would open over it; a returning teacher has none.
      await skipCoach(p);
    } },
  // P3 (ADR-080 amendment of 2026-10-08): in the question editor, the stub
  // proposes the statement tidied — the diff card, Apply in the dock's ink —;
  // on a pool, it prepares a quoted category behind a confirmation card.
  { name: "assist-p3-edit", role: "teacher", path: "/questions/q2", fold: true, act: async (p) => {
      await skipCoach(p);
      // A hasty statement, for the stub to tidy (`stubRewrite`).
      await p.getByText("déclaré dans une fonction").first().click();
      await p.keyboard.press("ControlOrMeta+a");
      await p.keyboard.type("soit p un pointeur déclaré dans une fonction,  sans initialisation. que vaut p");
      await p.waitForTimeout(800);
      await p.getByRole("button", { name: /^(ask the help assistant|demander à l'assistant d'aide)$/i }).click();
      await p.getByRole("button", { name: /^(new conversation|nouvelle conversation)$/i }).click();
      await p.getByRole("textbox", { name: /question/i }).fill("Reformule l'énoncé proprement");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(1200);
    } },
  { name: "assist-p3-confirm", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /^(ask the help assistant|demander à l'assistant d'aide)$/i }).click();
      await p.getByRole("button", { name: /^(new conversation|nouvelle conversation)$/i }).click();
      await p.getByRole("textbox", { name: /question/i }).fill("Crée la catégorie « Pointeurs »");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(1200);
    } },
  { name: "assist-history", role: "teacher", path: "/pools/p1", fold: true, act: async (p) => {
      await skipCoach(p);
      await p.getByRole("button", { name: /^(ask the help assistant|demander à l'assistant d'aide)$/i }).click();
      await p.getByRole("button", { name: /^(past conversations|conversations précédentes)$/i }).click();
      await p.waitForTimeout(400);
    } },
  // The bottom bar on a phone (#449): the teacher's slots, Polls in the
  // middle, on the pages they lead to; the settings with and without the
  // Administration row; the student's bar, unchanged. Take them with
  // `--width=390 --only=bnav-`.
  { name: "bnav-teacher-home", role: "teacher", path: "/", fold: true },
  { name: "bnav-teacher-polls", role: "teacher", path: "/polls", fold: true, act: gotIt },
  { name: "bnav-teacher-classrooms", role: "teacher", path: "/classrooms", fold: true },
  { name: "bnav-teacher-pools", role: "teacher", path: "/pools", fold: true, act: gotIt },
  { name: "bnav-teacher-settings", role: "teacher", path: "/settings", fold: true },
  { name: "bnav-admin-settings", role: "admin", path: "/settings", fold: true },
  { name: "bnav-student-home", role: "student", path: "/", fold: true },
];

/**
 * WP9: moves the player to question `n` through its progress segment, which
 * is how a student does it with a mouse. The bars carry their number and
 * their state in the accessible name, so the selector is the same one a
 * screen reader follows.
 */
/** The window loses the focus for over a second, then gets it back (F-EVAL-13). */
async function leaveAndReturn(page) {
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.waitForTimeout(1_200);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(400);
}

/** A passage copied outside the page is pasted into the short answer (ADR-088 §4). */
async function pasteFromOutside(page) {
  await openQuestion(page, 3);
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "A definition found in a textbook, word for word.");
    const target = document.querySelector("main input, main textarea") ?? document.body;
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(400);
}

/** The player's Documents button, then the first document drawn (ADR-144 §7). */
async function openDocuments(page) {
  await page.getByRole("button", { name: /^documents$/i }).click();
  await page.waitForTimeout(1500);
  // Off the controls: a resting pointer's tooltip is not part of the scene.
  await page.mouse.move(2, 400);
}

async function openQuestion(page, n) {
  await page.getByRole("button", { name: new RegExp(`^Question ${n},`) }).click();
  await page.waitForTimeout(400);
}

/** Ticks choice `n` of the exercise's first question and checks it (ADR-124 §3). */
async function checkQuestion(page, n) {
  await page.getByRole("radio").nth(n).check({ force: true });
  await page.getByRole("button", { name: /^(check|vérifier)$/i }).click();
  await page.getByText(/^(Explanation|Explication)$/).waitFor();
  await page.waitForTimeout(400);
}

/**
 * Opens the overflow menu of a table row (and optionally picks an item). The
 * row is brought into view first so the trigger is clickable; the menu itself
 * ignores the scroll its own opening causes, so no extra settling is needed.
 */
/** Focuses the first canvas editor of the page, the way a click into it does. */
async function focusCanvas(page) {
  const canvas = page.locator('[role="group"][tabindex]').filter({ has: page.locator('[role="application"], svg') }).first();
  await canvas.scrollIntoViewIfNeeded();
  await canvas.focus();
  await page.waitForTimeout(300);
}

async function openRowMenu(page, triggerName, item) {
  const trigger = page.getByRole("button", { name: triggerName }).first();
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  if (item) await page.getByRole("menuitem", { name: item }).click();
}

/**
 * Dismisses the first-visit coach mark when it is up: on a laptop-height
 * window it sits over the grading header's step picker.
 */
/** A single coach bubble (not a tour) closed by its "Got it", when it shows. */
async function gotIt(page) {
  const button = page.locator('[data-coach="got-it"]').locator("visible=true").first();
  if (await button.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await button.click({ timeout: 3000, force: true }).catch(() => {});
    await page.waitForTimeout(300);
  }
}

/** The first-visit tour and a single coach bubble, both dismissed when they show. */
async function calm(page) {
  await skipCoach(page);
  await gotIt(page);
}

async function skipCoach(page) {
  const skip = page.locator('[data-coach="skip"]').locator("visible=true").first();
  // It shows a moment after the page settles, or not at all.
  if (await skip.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await skip.click({ timeout: 3000, force: true }).catch(() => {});
    // The pointer leaves with the card: left on Skip, it would hover whatever
    // the card covered (a journal strip's entry drawn in its hover state).
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
  }
}

/** The pool's filter sheet, scrolled to its statistics, with "success from 40 %" typed. */
async function statsBound(page) {
  await skipCoach(page);
  await page.getByRole("button", { name: /^filtres|^filters/i }).first().click();
  const from = page.getByLabel(/^(Success rate, from|Taux de réussite, à partir de)$/);
  await from.fill("40");
  await from.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
}

/** The course page's first template (the mock's exam), opened from its row. */
async function openTemplate(page) {
  await page.getByRole("button", { name: /Examen final/ }).first().click();
  await page.waitForURL(/\/templates\//);
  await page.waitForTimeout(600);
}

/** Opens a row of the grading table in its panel: 0 is the expected row. */
async function openRow(page, n) {
  await page.locator("tbody tr").nth(n).click();
  await page.waitForTimeout(400);
}

/** Opens the grading panel on the first code answer that passed no test (issue #553). */
async function openFailedCode(page) {
  // Focus and Enter, the table's own "Open": a click on the program unfolds it instead.
  await page.locator("tbody tr", { hasText: /^0\/3 / }).first().focus();
  await page.keyboard.press("Enter");
  await page.getByRole("radiogroup", { name: /^(Output view|Affichage de la sortie)$/ }).first().waitFor();
  await page.waitForTimeout(400);
}

/**
 * Walks the grading panel forward `n` questions, with the screen's own "next
 * question" control, so the scene exercises the path a teacher takes.
 */
async function nextQuestion(page, n) {
  for (let i = 0; i < n; i += 1) {
    await page.getByRole("button", { name: /^(next question|question suivante)$/i }).first().click();
    await page.waitForTimeout(400);
  }
}


/** ADR-139 §13: the member's form on the criterion still offered, a reason typed. */
async function openProjectContestDialog(page) {
  await page.getByRole("button", { name: /^(Contest criterion|Contester le critère)/ }).locator("visible=true").first().click();
  await page.getByRole("dialog").getByRole("textbox").fill("Le test 3 attend un arrondi vers le bas ; l'énoncé demande l'arrondi au plus proche.");
}

/**
 * ADR-139 §13: walks the grading screen's repositories (→) to the first one
 * `found` holds, its contestations scrolled into view (the mock's repository
 * ids hang on its flags: the walk does not).
 */
async function walkToContestation(page, found) {
  await page.getByRole("table").first().waitFor();
  for (let i = 0; i < 30 && !(await found().isVisible()); i += 1) {
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(250);
  }
  await page.getByTestId("repo-contestations").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(300);
}

/** ADR-139 §13: a contestation on a criterion that left the snapshot. */
async function scrollToContestations(page) {
  await walkToContestation(page, () => page.getByText(/(left the project's criteria|ne fait plus partie des critères)/).first());
}

/** ADR-139 §13: the owner's answer on a criterion, new points and a reply typed. */
async function answerProjectContestation(page) {
  const answer = page.getByRole("region", { name: /^(Answer to the contestation|Réponse à la contestation)$/ }).first();
  await walkToContestation(page, () => answer.getByRole("switch"));
  await answer.getByRole("switch").click();
  await answer.getByRole("spinbutton").fill("2.5");
  await answer.getByRole("textbox", { name: /^(Reply|Réponse)$/ }).fill("Vous avez raison : la question 6 est traitée page 3.");
  await answer.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(300);
}

/** ADR-139: the student's form on the first contestable question, a reason typed. */
async function openContestDialog(page) {
  await page.getByRole("button", { name: /^(Contest|Contester la) question/ }).first().click();
  await page.getByRole("dialog").getByRole("textbox").fill("J'ai écrit 31, le corrigé accepte 0x1F.\nC'est la même valeur.");
}

/** ADR-139: an open contestation's reason unfolded, and the owner's answer with new points, scrolled to its end. */
async function answerContestation(page) {
  await openOpenContested(page);
  await page.getByRole("button", { name: /^(Show the reason|Afficher le motif)$/ }).click();
  const answer = page.getByRole("region", { name: /^(Answer to the contestation|Réponse à la contestation)$/ });
  await answer.getByRole("switch").click();
  await answer.getByRole("textbox").fill("Vous avez raison : 0x1F vaut 31.");
  // The page to its end (the pane sticks), then the pane's own scroll to its end: what a teacher sees there.
  await answer.evaluate((el) => {
    window.scrollTo(0, document.body.scrollHeight);
    let box = el.parentElement;
    while (box && !["auto", "scroll"].includes(getComputedStyle(box).overflowY)) box = box.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  });
}

/** ADR-139 §14: opens each row an assistant prepared until its proposal shows `text`, the block scrolled into view. */
async function openProposal(page, text) {
  const rows = page.locator("tr[data-row]:visible", { has: page.getByTestId("proposal-mark") });
  await rows.first().waitFor();
  const n = await rows.count();
  for (let i = 0; i < n; i += 1) {
    await rows.nth(i).focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    const block = page.getByTestId("contestation-proposal");
    if ((await block.count()) > 0 && (await block.getByText(text).count()) > 0) {
      await block.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(300);
      return;
    }
  }
}

/** ADR-139 §14: Edit copies the proposal into the owner's answer. */
async function editProposal(page) {
  await openProposal(page, /Le point retiré/);
  await page.getByTestId("contestation-proposal").getByRole("button", { name: /^(Edit|Modifier)$/ }).click();
  await page.waitForTimeout(300);
}

/** ADR-139 §14: walks the repositories to the one whose contestation carries a proposal with points. */
async function walkToProposal(page) {
  await walkToContestation(page, () => page.getByTestId("contestation-proposal").getByText(/(New points|Nouveaux points)/).first());
  await page.getByTestId("contestation-proposal").first().evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(300);
}

/** Opens the first row whose contestation is open (the anonymised order is drawn per visit). */
async function openOpenContested(page) {
  // Focus and Enter, the table's own "Open": a click on a program unfolds it instead.
  await page.locator("tr[data-row]:visible", { hasText: /(contested|contestée)/ }).first().focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
}

/** Walks the correction projection forward `n` questions with J, as a clicker would. */
async function projectNext(page, n) {
  for (let i = 0; i < n; i += 1) {
    await page.keyboard.press("j");
    await page.waitForTimeout(250);
  }
}

/** ADR-050: the live header's overflow, "Publish the correction", its confirmation open. */
async function correctionAsk(page) {
  await page.getByRole("button", { name: /^actions$/i }).first().click();
  await page.getByRole("menuitem", { name: /(publish the correction|publier le corrigé)/i }).click();
  await page.waitForTimeout(400);
}

/** …confirmed: the badge in the header, the toast. */
async function correctionPublish(page) {
  await correctionAsk(page);
  await page.getByRole("dialog").getByRole("button", { name: /(publish the correction|publier le corrigé)/i }).click();
  await page.waitForTimeout(800);
}

/** …and the projection it opens, counting the papers handed in so far. */
async function correctionPresent(page) {
  await correctionPublish(page);
  await page.getByRole("button", { name: /^actions$/i }).first().click();
  await page.getByRole("menuitem", { name: /(present the correction|projeter le corrigé)/i }).click();
  await page.waitForTimeout(1200);
}

/** The player's battery pill unfolded: the time and the battery's state (issue #1151). */
async function openBattery(page) {
  await page.getByRole("button", { name: /^(battery|batterie|time|heure)\b/i }).click();
}

/** How the journal's editor scenes open the editor (M4-06). */
async function openEditor(page) {
  await page.getByRole("button", { name: /^(edit|modifier)$/i }).click();
  await page.getByRole("textbox", { name: /^(page text|texte de la page)$/i }).waitFor();
}
/** A sentence typed at the end of the page's first paragraph. */
async function typeInEditor(page) {
  const surface = page.getByRole("textbox", { name: /^(page text|texte de la page)$/i });
  await surface.locator("p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Un ajout.");
}

/** The Journal section's mode: In a GitHub repository. */
async function chooseGithubMode(page) {
  await page.getByRole("radio", { name: /^(in a github repository|dans un dépôt github)$/i }).check({ force: true });
}

/** An item of the journal's Pages menu (Quiz mode). */
async function journalPagesMenu(page, item) {
  await page.getByRole("button", { name: /^pages$/i }).click();
  await page.getByRole("menuitem", { name: item }).click();
  await page.waitForTimeout(500);
}

/** "Create a journal" under a name the organization already has: the 409 and its suggestion. */
async function journalNameTaken(page) {
  await chooseGithubMode(page);
  await page.getByRole("button", { name: /^(create…|créer…)$/i }).click();
  await page.getByLabel(/^(repository name|nom du dépôt)/i).fill("prg1-journal");
  await page.getByRole("button", { name: /^(create the journal|créer le journal)$/i }).click();
  await page.waitForTimeout(500);
}

/** "Use a repository", its branch and folder disclosed, filled. */
async function journalUse(page) {
  await chooseGithubMode(page);
  await page.getByRole("button", { name: /^(choose…|choisir…)$/i }).click();
  await page.getByLabel(/^(repository name|nom du dépôt)/i).fill("prg1-2025-journal");
  await page.getByRole("button", { name: /^(branch and folder|branche et dossier)$/i }).click();
  await page.getByLabel(/^(folder|dossier)$/i).fill("docs");
}

/** The drill page's "Start": the first card of today's session on screen. */
async function drillStart(page) {
  await page.getByRole("button", { name: /^(start|commencer)$/i }).click();
  await page.waitForTimeout(800);
}

/** The first card answered (the mock's first question, its right choice), the verdict and the key on screen. */
async function drillAnswer(page) {
  await drillStart(page);
  await page.getByText(/^Une valeur indéterminée/).click();
  await page.getByRole("button", { name: /^(check|vérifier)$/i }).click();
  await page.waitForTimeout(800);
}

/** The first card with a choice and a confidence picked, before the check. */
async function drillConfidence(page) {
  await drillStart(page);
  await page.getByText(/^Une valeur indéterminée/).click();
  await page.getByText(/^(Fairly sure|Plutôt sûr)$/).click();
}

/** A wrong choice stated "Certain" (the key 4): the correction highlighted. */
async function drillConfidentError(page) {
  await drillStart(page);
  await page.getByText(/^L.adresse de la fonction englobante/).click();
  await page.getByText(/^(Certain)$/).click();
  await page.getByRole("button", { name: /^(check|vérifier)$/i }).click();
  await page.waitForTimeout(800);
}

/** Targeted revision's pick: the first concept, then Start. */
async function reviseStart(page) {
  await page.getByRole("radio").first().check();
  await page.getByRole("button", { name: /^(start|commencer)$/i }).click();
  await page.waitForTimeout(800);
}

/** The round's first card answered wrong: it comes back later in the round. */
async function reviseWrong(page) {
  await reviseStart(page);
  await page.getByText(/^L.adresse de la fonction englobante/).click();
  await page.getByRole("button", { name: /^(check|vérifier)$/i }).click();
  await page.waitForTimeout(800);
}

/** Every card of the round revealed in turn (each comes back once), to its end. */
async function reviseWalk(page) {
  await reviseStart(page);
  await walkCards(page);
}

/** Every card of the session revealed in turn, to its summary. */
async function drillWalk(page) {
  await drillStart(page);
  await walkCards(page);
}

/** Reveals the card on screen, then Next, until Finish. */
async function walkCards(page) {
  for (;;) {
    await page.getByRole("button", { name: /^(show the answer|voir la réponse|check|vérifier)$/i }).click();
    await page.waitForTimeout(500);
    const finish = page.getByRole("button", { name: /^(finish|terminer)$/i });
    if (await finish.isVisible()) {
      await finish.click();
      break;
    }
    await page.getByRole("button", { name: /^(next|suivante)$/i }).click();
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(500);
}

if (flag("list")) {
  for (const s of scenes) console.log(s.name);
  process.exit(0);
}

// --- Runner ------------------------------------------------------------

const picked = scenes.filter((s) => only.length === 0 || only.some((f) => (f.startsWith("=") ? s.name === f.slice(1) : s.name.includes(f))));
if (picked.length === 0) {
  console.error(`No scene matches ${only.join(", ")}. Try --list.`);
  process.exit(1);
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
let failures = 0;
let overflows = 0;

for (const width of widths.length ? widths : [1440]) {
  const ctx = await browser.newContext({
    viewport: { width, height: heightOpt ?? (width < 700 ? 844 : 900) },
    deviceScaleFactor: 1,
    colorScheme: dark ? "dark" : "light",
    // --touch: a touch screen — `pointer: coarse` and `hover: none` (#450).
    hasTouch: touch,
  });
  for (const scene of picked) {
    const page = await ctx.newPage();
    const problems = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(m.text());
    });
    await page.addInitScript(
      ({ role, ls, ss, dark, lang, battery }) => {
        if (lang) Object.defineProperty(navigator, "languages", { get: () => [lang] });
        if (battery) {
          const reading = Object.assign(new EventTarget(), {
            charging: false,
            chargingTime: Infinity,
            dischargingTime: Infinity,
            ...battery,
          });
          Object.defineProperty(navigator, "getBattery", { configurable: true, value: () => Promise.resolve(reading) });
        }
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem("quiz-mock-role", role);
        if (dark) localStorage.setItem("quiz-theme", "dark");
        // No festive costume on the logo (ADR-093), as in docs-screenshots.mjs:
        // the guide copies these images, which must not depend on the day. A
        // scene's own `ls` may turn it back on.
        localStorage.setItem("quiz-festive", "off");
        for (const [k, v] of Object.entries(ls ?? {})) localStorage.setItem(k, v);
        for (const [k, v] of Object.entries(ss ?? {})) sessionStorage.setItem(k, v);
      },
      { role: scene.role, ls: scene.ls, ss: scene.ss, dark, lang: langOpt ?? scene.lang, battery: scene.battery },
    );
    try {
      await page.goto(BASE + scene.path, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(scene.settle ?? 1500);
      // The coach's first-visit tour would sit over every screen: dismissed
      // here once, for every scene, as docs-screenshots.mjs does.
      await skipCoach(page);
      if (scene.act) {
        await scene.act(page);
        await page.waitForTimeout(700);
      }
    } catch (e) {
      problems.push(`scene failed: ${String(e).split("\n")[0]}`);
    }
    // The page itself never scrolls sideways (DESIGN.md, Tables): a wide grid scrolls inside its card.
    // Measured before the shot: a full-page capture resizes the window and drops `--touch` while it lasts.
    const overflow = await page
      .evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
      .catch(() => null);
    if (overflow && overflow.scroll > overflow.client) {
      overflows += 1;
      console.warn(`  OVERFLOW ${scene.name} at ${width}: the page is ${overflow.scroll} px wide in ${overflow.client} px`);
    }
    const suffix = `${dark ? "-dark" : ""}${width === 1440 ? "" : `-${width}`}`;
    const file = path.join(OUT, `${scene.name}${suffix}.png`);
    await page.screenshot({ path: file, fullPage: fullPage && !scene.fold });
    if (problems.length) failures += 1;
    console.log(
      `${path.relative(process.cwd(), file)}${problems.length ? `  PROBLEMS: ${problems.join(" | ").slice(0, 400)}` : ""}`,
    );
    await page.close();
  }
  await ctx.close();
}

await browser.close();
if (failures) console.error(`${failures} scene(s) reported console or page errors.`);
if (overflows) console.error(`${overflows} scene(s) scroll sideways (OVERFLOW above).`);
