/** The student view, plausible answers and the summaries shown in the live grid. */
import { parseCloze, splitTemplate } from "@quiz/domain";
import type { BlocksAnswer, BlocksConfig } from "@quiz/qt-blocks/client";
import { blocksServer } from "@quiz/qt-blocks/server";
import type { LogicConfig } from "@quiz/qt-circuit/client";
import { logicServer } from "@quiz/qt-circuit/server";
import {
  BLOCKS_ANSWER,
  LOGIC_ANSWER,
  LOGIC_PARTIAL_ANSWER,
  BLOCKS_STRAIGHT_ANSWER,
  CATEGORIZE_ANSWER,
  DIAGRAM_ANSWER,
  type MockQuestion,
  RC_REFERENCE,
  RC_STUDENT,
  frozenConfig,
  studentView,
} from "./pool";

// Use the pool's student view and the domain's cloze parser so the grid
// and the inspect panel describe the same frozen question as the player.
export const studentConfigOf = (q: MockQuestion): unknown => studentView(q, frozenConfig(q));

type MockBlank = ReturnType<typeof parseCloze>["blanks"][number];

/** What a student would type in one blank. A `select` stores the option INDEX. */
function blankAnswer(blank: MockBlank): string {
  switch (blank.kind) {
    case "text":
      return blank.answers[0] ?? "";
    case "number":
      return String(blank.value);
    case "select":
      return String(blank.correct[0] ?? 0);
    case "regex":
      return blank.pattern.replace(/[^\w ]/g, "");
  }
}

/**
 * One student's answer to one item. Two in three are the right one: a grid of
 * nothing but wrong answers reads as a broken mock rather than as a hard
 * question, and the teacher's eye is exactly what these screens are for.
 */
export function answerOf(q: MockQuestion, seedValue: number): unknown {
  const config = frozenConfig(q);
  const wrong = seedValue % 3 === 0;
  switch (q.type) {
    case "mcq": {
      const choices = (config.choices ?? []) as { correct: boolean }[];
      const correct = Math.max(
        choices.findIndex((c) => c.correct),
        0,
      );
      const picked = wrong ? (correct + 1) % Math.max(choices.length, 1) : correct;
      return { selected: [picked] };
    }
    case "short": {
      const matchers = (config.matchers ?? []) as { value?: unknown }[];
      const expected = String(matchers[0]?.value ?? "");
      return { text: wrong ? `${expected}0` : expected };
    }
    case "cloze": {
      const parse = parseCloze(String(config.text ?? ""));
      // A blank left untouched is `null`, which is what an unfinished answer
      // looks like on the wire.
      return {
        blanks: parse.blanks.map((b, i) => ((seedValue + i) % 4 === 0 ? null : blankAnswer(b))),
      };
    }
    case "code":
      return {
        regions: splitTemplate(String(config.template ?? ""), "c")
          .filter((s) => s.kind === "editable")
          .map((s) => s.text),
        lastRun: null,
      };
    case "codeimage":
      return {
        regions: splitTemplate(String(config.template ?? ""), "c")
          .filter((s) => s.kind === "editable")
          .map((s) => s.text),
      };
    // The student's circuit is the reference with its ground wires missing
    // when the seed says "wrong": a floating capacitor is the mistake this
    // type actually produces, and the strip under the canvas names it.
    case "circuit":
      return { schematic: wrong ? RC_STUDENT : RC_REFERENCE };
    // An essay has no wrong answer to pick: a short one and a longer one.
    case "rich":
      return { text: wrong ? RICH_SHORT_ANSWER : RICH_LONG_ANSWER };
    // The mockup's partly right answer, or the key itself.
    case "categorize":
      return wrong
        ? CATEGORIZE_ANSWER
        : {
            columns: Object.fromEntries(
              ((config.columns ?? []) as { id: string; cards: string[] }[]).map((c) => [c.id, c.cards]),
            ),
          };
    // Half drawn from the starter, or the reference itself.
    case "diagram":
      return wrong ? DIAGRAM_ANSWER : { scene: config.reference };
    // Counting cells, or reading the sensors.
    case "blocks":
      return wrong ? BLOCKS_STRAIGHT_ANSWER : BLOCKS_ANSWER;
    // The majority with its third AND missing, or whole.
    case "logic":
      return wrong ? LOGIC_PARTIAL_ANSWER : LOGIC_ANSWER;
  }
}

/** Two essays of the mock class, the second one finished. */
export const RICH_SHORT_ANSWER = "La pile déborde et le programme plante.";
export const RICH_LONG_ANSWER =
  "Chaque appel de fonction empile un **cadre** : l'adresse de retour et les variables locales.\n\n" +
  "La pile a une taille fixe (8 Mio par défaut sous Linux). Une récursion sans condition d'arrêt " +
  "finit par écrire sous sa limite, dans une page non allouée. Le processeur lève une faute de " +
  "page, et le noyau envoie `SIGSEGV` au processus, qui s'arrête.";

/**
 * The glyph a dashboard cell carries, the way the SERVER writes it: the
 * question type's own `summarizeAnswer` (`@quiz/core`), not a count. It is
 * duplicated here rather than imported because the mock answers HTTP and has
 * no configuration to hand a server package; the shapes are the real ones, so
 * a change of form is visible on the screenshots.
 */
export function summaryOf(q: MockQuestion, seedValue: number): string {
  const answer = answerOf(q, seedValue);
  switch (q.type) {
    case "mcq":
      return (answer as { selected: number[] }).selected
        .map((index) => String.fromCharCode(65 + index))
        .join(", ");
    case "short":
      return (answer as { text: string }).text;
    case "cloze":
      return (answer as { blanks: (string | null)[] }).blanks
        .map((b) => (b === null || b === "" ? "—" : b))
        .join(" · ");
    case "code":
    case "codeimage": {
      const regions = (answer as { regions?: string[] }).regions ?? [];
      return `${regions.reduce((sum, r) => sum + r.split("\n").length, 0)} L`;
    }
    case "circuit": {
      const schematic = (answer as { schematic?: { components?: unknown[] } }).schematic;
      const max = (frozenConfig(q).palette as { maxComponents?: number } | undefined)
        ?.maxComponents;
      return `${schematic?.components?.length ?? 0}/${max ?? 10}`;
    }
    // `summarizeAnswer` of `@quiz/qt-rich`: the count, never the first line.
    case "rich": {
      const chars = (answer as { text: string }).text.length;
      const max = frozenConfig(q).maxChars as number | undefined;
      return max === undefined ? String(chars) : `${chars}/${max}`;
    }
    // `summarizeAnswer` of `@quiz/qt-categorize`: cards placed / cards.
    case "categorize": {
      const placed = Object.values((answer as { columns: Record<string, string[]> }).columns).flat().length;
      return `${placed}/${((frozenConfig(q).cards ?? []) as unknown[]).length}`;
    }
    // `summarizeAnswer` of `@quiz/qt-diagram`: elements · links.
    case "diagram": {
      const { scene } = answer as { scene: { nodes: unknown[]; links: unknown[] } };
      return `${scene.nodes.length} · ${scene.links.length}`;
    }
    // The type's own `summarizeAnswer`: the number of blocks.
    case "blocks":
      return blocksServer.summarizeAnswer!(frozenConfig(q) as unknown as BlocksConfig, answer as BlocksAnswer);
    // The type's own `summarizeAnswer`: gates · wires.
    case "logic":
      return logicServer.summarizeAnswer!(frozenConfig(q) as unknown as LogicConfig, answer as never);
    // A poll's alone: no evaluation of the mock holds one.
    case "brainstorm":
      return "";
    // `summarizeAnswer` of `@quiz/qt-math`: the LaTeX as typed.
    case "math":
      return (answer as { latex?: string }).latex ?? "";
  }
}
