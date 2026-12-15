/**
 * What an LLM needs to write a question config it has never seen: the JSON
 * Schema of the type's `configSchema` (generated, so it cannot drift from the
 * gate a publication goes through), a few sentences of authoring rules the
 * schema cannot say, and — for the types whose shape is not obvious — a
 * complete valid example.
 *
 * The prose lives here and not in the `qt-*` packages because it is written
 * for a model, not for a teacher: the packages' strings are i18n keys.
 */
import { z } from "zod";

import type { ParametersDraft } from "@quiz/contracts";
import { PARAMETERIZED_TYPES } from "@quiz/domain";
import { LOGIC_LIMITS } from "@quiz/domain/logic";
import { questionType, registeredServerIds } from "@quiz/registry/server";

import { isParameterized, parameterIssues, publicationIssuesOf } from "../pool/service.js";

/**
 * The rules of parameterized questions (ADR-056), told once and attached to
 * the three types that take variables.
 */
const VARIABLES_RULES = [
  "Optional `variables` (a tool argument beside `config`, not inside it) make the question parameterized: every attempt draws its own values. `{ rows: [{ name, expr, format }], condition? }`.",
  "A row's `expr` is a mathjs one-liner reading only the rows above it: `randint(1, 100)` (ends included), `uniform(0.5, 2)`, `choice([3.71, 9.81])`, arithmetic with `^` for powers, `sqrt`, `abs`, `exp`, `log`, trigonometry, `round`, `floor`, `ceil`, `min`, `max`, `pi`, `e`, `a ? b : c`. Write every `*` (no `2pi`).",
  "`format`: `int`, `.1` to `.6` (decimals) or `1s` to `6s` (significant figures), or empty. A variable IS its rounded value: later rows read it rounded.",
  "Write `[[h]]` or `[[sqrt(2*h/g)]]` in any text of the config and in the explanation; `\\[[` writes literal brackets. `condition` (e.g. `b^2 - 4*a*c > 0`) rejects a draw.",
  "Publication draws 200 seeds and refuses an expression that fails, a condition never met, or (mcq) choices that render alike.",
];

/**
 * How a Markdown field of any type is rendered (apps/web/src/markdown/render.ts):
 * KaTeX takes `$…$` and `$$…$$`, and a model left to itself writes bare LaTeX
 * or Unicode approximations instead.
 */
const MARKDOWN_RULES = [
  "Every Markdown field (prompt, choices, cards, explanation…) renders LaTeX with KaTeX: write any formula, symbol or unit in math mode, `$…$` inline (no space after the opening `$` nor before the closing one, no digit right after it) or `$$…$$` in its own paragraph for a display equation. Never bare LaTeX (`\\frac{1}{2}` outside `$`), no Unicode substitutes (`x²`, `√2`, `≤`) when a formula is meant. A `$` that is a price stays text; `\\$` forces a literal dollar. A formula never spans a backtick or a link.",
  "An image is only `![alt](asset:<id>)`, the `markdown` that upload_asset returns for an SVG it stored (ADR-134); an `https://` or `data:` image, a path or raw `<img>` is refused. The student can read the SVG's source: never put the answer, a hint or the correct choice in it.",
];

interface TypeGuide {
  summary: string;
  rules: string[];
  example?: unknown;
}

const GUIDES: Record<string, TypeGuide> = {
  mcq: {
    summary: "Multiple choice: one prompt, 2 to 12 choices, one or several correct.",
    rules: [
      "`prompt` and every choice `text` are Markdown.",
      '`mode: "single"` needs exactly one correct choice; `"multiple"` needs at least one.',
      "Leave `policy` to `inherit` unless the teacher asks for a scoring policy: the evaluation decides.",
      "Write plausible distractors of similar length and register; avoid 'all of the above'.",
    ],
    example: {
      configVersion: 2,
      prompt: "Que signifie le mot **« prolixe »** ?",
      mode: "single",
      choices: [
        { text: "Qui parle ou écrit trop longuement", correct: true },
        { text: "Qui se tait obstinément", correct: false },
        { text: "Qui s'exprime avec élégance", correct: false },
        { text: "Qui contredit systématiquement", correct: false },
      ],
    },
  },
  short: {
    summary: "Short answer: the student types a word, a number, a date or a time, matched against a key.",
    rules: [
      "`kind` is `text`, `number`, `date` or `time`; the constraints of that kind only are read.",
      "`prefilters` (trim, lowercase) apply to the answer AND to each `exact` value: write values in lower case.",
      "List every acceptable spelling as its own `exact` matcher, with and without accents or articles when a student may reasonably omit them.",
      "A `regex` matcher is for families of answers, in RE2 syntax (no backreference, no lookahead or lookbehind); a `number` matcher takes a `tolerance` (`toleranceMode` abs or rel).",
      "A matcher's `points` (0..1) gives partial credit for an almost-right answer.",
      "The `llm` matcher kind is refused at publication: never use it.",
      "With `variables`, a `number` matcher's `value` and `tolerance` may be a `[[…]]` string (`\"[[t]]\"`); a computed text key (`[[…]]` in an `exact` value) is refused.",
    ],
    example: {
      configVersion: 3,
      prompt: "Quelle figure de style consiste à atténuer une idée pour en suggérer davantage ?",
      kind: "text",
      placeholder: "une figure de style",
      constraints: { maxLength: 40 },
      prefilters: { trim: true, lowercase: true },
      matchers: [
        { kind: "exact", value: "litote" },
        { kind: "exact", value: "la litote" },
        { kind: "exact", value: "euphémisme", points: 0.5 },
      ],
    },
  },
  math: {
    summary: "Math expression: the student types a formula in a math field; any form equivalent to an accepted answer is right.",
    rules: [
      "`symbols` declares the variable names the answer may use (`x`, `R_1`, `omega`), each with the interval `[min, max]` the comparison points are drawn in; `e`, `i` and `pi` are constants, not names.",
      "`answers` are raw LaTeX (no `$` around them), in order, each with `points` (0..1): the first that matches at the sample points wins. Write the key once; equivalent forms are found by evaluation, never list them.",
      "`tolerance` is relative (default 1e-6, exact formulas); 0.01 accepts a rounded constant. `samples` (default 10) is how many points are compared.",
      "`forbidden` names functions the answer may not use, from: sin cos tan asin acos atan sinh cosh tanh sqrt exp ln log abs power; it is shown to the student while typing. Sums, derivatives, factorials and complex numbers have no value here.",
      '`plot` is `"none"`, `"answer"` (the student\'s expression drawn as they type) or `"target"` (the first answer\'s curve drawn too, as the target to match); a plot needs exactly one symbol.',
    ],
    example: {
      configVersion: 1,
      prompt: "Donnez la résistance équivalente $R$ de $R_1$ et $R_2$ montées en parallèle.",
      symbols: [
        { name: "R_1", min: 1, max: 1000 },
        { name: "R_2", min: 1, max: 1000 },
      ],
      answers: [{ value: "\\frac{R_1 R_2}{R_1+R_2}", points: 1 }],
    },
  },
  cloze: {
    summary: "Fill in the blanks: a Markdown text with blanks written inline between double braces.",
    rules: [
      "`{{answer}}` is a text blank; `{{answer|other accepted}}` lists alternatives.",
      "`{{=right|wrong1|wrong2}}` is a dropdown: the option after `=` is the correct one.",
      "`{{#3.14:0.01}}` is a number with an absolute tolerance, `{{#3.14:1%}}` a relative one.",
      "`{{/^regex$/i}}` is a regular expression (RE2 syntax: no backreference, no lookaround); `{{2*answer}}` weighs the blank twice.",
      "`\\{{` writes literal braces. The text needs at least one blank.",
      "In a Markdown table, a `|` of the text splits the cell, even inside a code span or a formula (`$|x|$`): write it `\\|`. A `|` inside a blank needs no escape. A row with more cells than its header is refused.",
      'Optional `presentation: "labels"` shows the dropdowns as labels the student drags from a tray into the text (ADR-138); leave it out for ordinary dropdowns. Dropdowns offering the same options, in any order, share one row of labels: write the same options in each. Labels need a dropdown, distinct options within a blank, at most six distinct option sets, and no `[[…]]` inside an option.',
    ],
    example: {
      configVersion: 2,
      caseSensitive: false,
      presentation: "labels",
      text:
        "Dans *Les Fleurs du mal*, {{Baudelaire|Charles Baudelaire}} emploie surtout " +
        "l'{{=alexandrin|octosyllabe|décasyllabe}}, un vers de {{#12}} syllabes. " +
        "Le vers du *Cimetière marin* de Valéry est le {{alexandrin|octosyllabe|=décasyllabe}}.",
    },
  },
  code: {
    summary: "Code: the student completes a program, graded by running it in the sandboxed runner.",
    rules: [
      "Only write one when the teacher asks for a programming question.",
      "The tests and the reference solution must agree: publish, then the teacher can run the Try panel.",
      "Read an existing code question with `get_question` for a complete, working example.",
    ],
  },
  rich: {
    summary: "Essay: the student writes a text, graded by the teacher against structured criteria, with an AI proposal when one is configured.",
    rules: [
      "Prefer `criteria`: 1 to 12 entries `{ id, title, weight, prompt }`. `id` is an opaque string of 8 random lowercase letters and digits, unique in the question. `title` names the criterion in a few words, written for the student: short, neutral, no hint of the answer. `weight` is a whole number of points, 1 to 100. `prompt` is plain text, for the grader only: what earns the weight, concretely.",
      "The grader scores each criterion from 0 to its weight in quarter points, reading its prompt alone. Write each prompt so that another person reaches the same score: what must be present, and what loses part of the weight.",
      "The question's points default to the sum of the weights; the evaluation may set others, and the criteria are then scaled.",
      "`normalize` defaults to false: the weights are points and the question's default is their sum. With `normalize: true` the weights are relative and `totalPoints` (0.5 to 1000, required then, forbidden otherwise) is the question's default points.",
      "`rubric` is optional Markdown: global instructions for the grader that apply to every criterion. Leave it empty when nothing does. `prompt` and `reference` are Markdown; `rubric`, `criteria` and `reference` never reach the student before grading, and `reference` is shown when the evaluation shows the expected answer.",
      '`format: "markdown"` gives the student a formatted editor, `"plain"` a bare text field.',
      "`maxChars` limits the answer in characters (markdown marks included); about 3000 fill an A4 page. Omit it for no limit.",
    ],
    example: {
      configVersion: 2,
      prompt: "Expliquez pourquoi une **récursion infinie** fait planter un programme C.",
      rubric: "",
      criteria: [
        {
          id: "p4k8v2ma",
          title: "La pile est bornée",
          weight: 2,
          prompt: "Dit que chaque appel empile un cadre et que la pile a une taille limitée. 1 point si seul l'un des deux est dit.",
        },
        {
          id: "s7d1q9xe",
          title: "Le signal",
          weight: 1,
          prompt: "Nomme SIGSEGV ou l'accès à une page non allouée (page de garde).",
        },
      ],
      reference: "Chaque appel empile un cadre ; la pile finit par déborder sur une page de garde.",
      maxChars: 1500,
      format: "markdown",
    },
  },
  categorize: {
    summary: "Categorize: the student sorts cards into 2 to 6 labelled columns; some cards may be distractors that belong nowhere.",
    rules: [
      "`prompt`, every card `text` and every column `label` are Markdown; keep cards short (a word, an expression, one line of code).",
      "Every card and column has an `id`: an OPAQUE string of 4 to 40 lowercase letters and digits (`/^[a-z0-9]{4,40}$/`; use 8 random ones), unique in the question. Never an index, a label or a hint such as `int-entier`: the student sees the ids.",
      "The KEY is inside the columns: each column's `cards` lists the ids of the cards that belong there. A card may appear in one column at most.",
      "A card listed by no column is a DISTRACTOR: the student is expected to leave it out. At least one card must belong to a column.",
      "Limits: 2 to 6 columns, 1 to 30 cards.",
      "`ordered: true` makes the rank inside each column count too (list each column's `cards` in the expected order); a card is then right only at its exact rank.",
      "`shuffleCards` (default true) and `shuffleColumns` (default false: the column order often means something) shuffle per student.",
      'Leave `policy` to `inherit` unless the teacher asks: the evaluation decides. `"per_item"` gives each card its share (a distractor left out counts); `"all_or_nothing"` all the points only for a perfect answer. Under the evaluation\'s negative marking a misplaced card costs points.',
    ],
    example: {
      configVersion: 1,
      prompt: "Classez chaque type C selon sa **catégorie**.",
      columns: [
        { id: "k3v9qz1a", label: "Entier", cards: ["m2x7c4pd", "t8r1w6hn"] },
        { id: "b5n0ys2e", label: "Virgule flottante", cards: ["q4j9f3lu"] },
        { id: "w1g6ta8o", label: "Pointeur", cards: ["z7e2k5vb"] },
      ],
      cards: [
        { id: "m2x7c4pd", text: "`int`" },
        { id: "q4j9f3lu", text: "`double`" },
        { id: "z7e2k5vb", text: "`char *`" },
        { id: "t8r1w6hn", text: "`size_t`" },
        { id: "h0c3u9sy", text: "`string`" },
      ],
      ordered: false,
      shuffleCards: true,
      shuffleColumns: false,
      policy: "inherit",
    },
  },
  diagram: {
    summary:
      "Diagram: the student draws a diagram of one notation (UML class, use case, state machine, entity-relationship, flowchart, finite automaton, graph, free drawing), graded by hand against a reference.",
    rules: [
      "`prompt` and `rubric` are Markdown. `rubric` is never shown to the student; the `reference` is shown when the evaluation shows the expected answer.",
      "`kind` is `class`, `usecase`, `state`, `er`, `flow`, `automaton`, `graph` or `free`, and the reference and the starter may only hold that kind's elements (`t`) and links (`type`): class → `class` / `assoc`, `nav`, `inh`, `impl`, `dep`, `agg`, `comp`; usecase → `actor`, `usecase`, `system` / `assoc`, `incl`, `ext`, `inh`; state → `initial`, `state`, `final` / `strans`; er → `entity` / `erel`; flow → `terminal`, `action`, `decision` / `flow`; automaton → `astate` / `trans`; graph → `vertex` / `edge`, `arc`; free → `rect`, `square`, `circle`, `ellipse`, `triangle` (with `w`, `h`) and no link.",
      "A diagram is a SCENE, `{ nodes, links }`, never a text: there is no PlantUML, Mermaid or DOT over this API. A node is `{ id, t, x, y, name?, body? }`; a link is `{ id, type, a, b, name?, ma?, mb? }` where `a` and `b` are node ids.",
      "Every `id` is OPAQUE: 4 to 40 lowercase letters and digits (use 8 random ones), unique across the nodes AND the links of a scene. The starter reaches the student with its ids: never reuse the reference's ids in the starter.",
      "`x` and `y` are the top-left corner on a grid of 20 (multiples of 20). Leave about 200 between elements, left to right or top to bottom; the lines are routed on display.",
      "`body` holds lines: a class's members (`+ area() : double`, `---` starts the next compartment, `{static}` and `{abstract}` at the end of a member), an entity's attributes (`id : int PK`), a state's activities (`entry / light on`). `stereo` (without guillemets) and `abstract: true` are for a class only.",
      "A link's `name` is its label: a transition's `event [guard] / action`, an automaton's symbols, a graph's weight, a flowchart's `oui` / `non` leaving a decision, an association's name. `ma` and `mb` are the multiplicities (class: `1`, `0..*`) or cardinalities (er: `1`, `0..1`, `1..*`, `0..*`) at `a` and at `b`.",
      "An automaton state carries `initial: true` and/or `accept: true`. A use-case `system` boundary takes `w` and `h`.",
      "The `reference` must hold at least one element to publish. The `starter` is optional: what the student starts from (a few elements to complete), else an empty canvas.",
      "Limits: 80 elements (200 shapes for `free`), 160 links, 120 characters a name, 40 body lines of 200 characters, no line break or control character in any text.",
    ],
    example: {
      configVersion: 1,
      prompt: "Dessinez la **machine d'états** d'une porte qu'on peut ouvrir, fermer et verrouiller avec un code.",
      kind: "state",
      reference: {
        nodes: [
          { id: "d4q8m1zc", t: "initial", x: 60, y: 120 },
          { id: "h2w7k9vr", t: "state", x: 180, y: 120, name: "Fermée" },
          { id: "p5n3x0ta", t: "state", x: 480, y: 0, name: "Ouverte", body: ["entry / allumer la lampe"] },
          { id: "b8e1r6yu", t: "state", x: 480, y: 220, name: "Verrouillée" },
        ],
        links: [
          { id: "f0c7s2ln", type: "strans", a: "d4q8m1zc", b: "h2w7k9vr" },
          { id: "g6j4t8wo", type: "strans", a: "h2w7k9vr", b: "p5n3x0ta", name: "ouvrir" },
          { id: "m9a2v5ke", type: "strans", a: "p5n3x0ta", b: "h2w7k9vr", name: "fermer" },
          { id: "q1x8d3hs", type: "strans", a: "h2w7k9vr", b: "b8e1r6yu", name: "verrouiller [code ok]" },
          { id: "u7z0p4ci", type: "strans", a: "b8e1r6yu", b: "h2w7k9vr", name: "déverrouiller [code ok]" },
        ],
      },
      starter: {
        nodes: [
          { id: "w3k6e9ab", t: "initial", x: 60, y: 120 },
          { id: "y5r2n7cd", t: "state", x: 180, y: 120, name: "Fermée" },
        ],
        links: [{ id: "z8t1m4ef", type: "strans", a: "w3k6e9ab", b: "y5r2n7cd" }],
      },
      rubric: "- **1 pt** : trois états, l'état initial vers Fermée.\n- **1 pt** : les quatre transitions, avec la garde du code.",
    },
  },
  blocks: {
    summary:
      "Blocks: the student assembles a program of blocks that drives a warehouse robot to the loading dock, tested in several warehouses, some hidden.",
    rules: [
      "`prompt` is Markdown. Say that the program runs in several warehouses the robot does not know, so it must read its sensors rather than count cells.",
      'A program is a list of statements: `{ "kind": "forward" }`; `{ "kind": "turn", "dir": "left" | "right" }`; `{ "kind": "repeat", "times": 1..40, "body": [...] }`; `{ "kind": "repeat_until_dock", "body": [...] }`; `{ "kind": "if_sensor", "sensor": "free" | "blocked", "where": "front" | "left" | "right", "then": [...], "else": [...] }`. At most 200 statements, nested at most 16 deep.',
      "A warehouse map is a list of rows of equal length, 3 to 12 rows of 3 to 12 cells: `.` floor, `#` rack, one of `^ > v <` the robot's start and the way it faces (`^` towards row 0), `D` the dock — exactly one start and one dock.",
      "Each case has a `name`, a `map`, a `battery` (forward moves allowed, a whole number from 1 to 200; a turn is free), `visible` and `points`. 1 to 8 cases. A hidden case is graded but never shown to the student: write at least one, so a program that only counts cells fails.",
      "`toolbox` lists the blocks the student may use (all five by default); `starter` is an optional program preloaded for the student. Both `starter` and `referenceSolution` may only use toolbox blocks.",
      "`referenceSolution` is REQUIRED to publish, and must reach the dock in EVERY case, hidden ones included: check each map against it before sending. The classic wall follower below solves maps whose dock lies along the robot's route around the walls.",
      "Grading: the points of each case whose run reaches the dock (a collision, an empty battery or an endless loop fails the case); `allOrNothing: true` gives the points only when every case passes.",
    ],
    example: {
      configVersion: 1,
      prompt:
        "Le robot de l'entrepôt doit rejoindre le **quai de chargement** sans heurter un rayonnage. Votre programme sera exécuté dans plusieurs entrepôts dont il ne connaît pas le plan : servez-vous de ses capteurs.",
      world: { kind: "warehouse" },
      toolbox: ["forward", "turn", "repeat", "repeat_until_dock", "if_sensor"],
      starter: [],
      cases: [
        { name: "Allée dégagée", map: ["..#..#..", "........", ">......D", "...#..#."], battery: 40, visible: true, points: 1 },
        { name: "Rayonnage sur l'allée", map: ["......D", ">..#...", "......."], battery: 40, visible: true, points: 1 },
        { name: "caché A", map: ["^...D", ".#.#.", "....."], battery: 20, visible: false, points: 1 },
      ],
      referenceSolution: [
        {
          kind: "repeat_until_dock",
          body: [
            {
              kind: "if_sensor",
              sensor: "free",
              where: "front",
              then: [{ kind: "forward" }],
              else: [{ kind: "turn", dir: "right" }],
            },
          ],
        },
      ],
      allOrNothing: false,
    },
  },
  circuit: {
    summary: "Circuit: the student draws a schematic, graded by an ngspice simulation.",
    rules: [
      "Only write one when the teacher asks for an electronics question.",
      'With `grading.mode: "simulation"`, publication refuses a reference with a floating pin (`circuit.reference_floating_pin`) or a wire whose points do not end on the pins or ports it names (`circuit.reference_dangling_wire`); `params.refs` names them (`C1.1`, `w3`).',
      "Read an existing circuit question with `get_question` for a complete, working example.",
      'Each stimulus has an `analysis`. `{ "kind": "tran", "stopMs", "skipMs", "points" }` (the default) compares the output WAVEFORM: it passes when the RMS distance to the reference is at most `grading.tolerance` of the reference\'s swing.',
      'For a frequency response write `{ "kind": "ac", "fStartHz", "fStopHz", "pointsPerDecade" }` (0.01 Hz to 1 GHz, 5 to 200 points per decade, default 20, at most 2000 points in all). Its `source` MUST be `{ "kind": "dc", "volts": <bias> }`: the circuit is linearised around that DC bias and driven by a unit AC source, and the Bode plot of v(out) is compared.',
      "An AC stimulus passes when the student's Bode plot stays in an envelope around the reference's, set by `grading.bode` (`magDb` 1, `floorDb` 60, `phaseDeg` 10 by default; `phaseDeg: null` ignores the phase). Below the reference's peak minus `floorDb` the output only has to stay under that floor.",
      "Keep AC for linear small-signal circuits (filters, amplifiers biased in their linear range): a saturated op-amp or an unbiased diode gives a meaningless Bode plot.",
      "By family. A filter or an amplifier: an `ac` stimulus over the decades around its cutoff, with a `dc` source at the bias it needs (0 V for an op-amp filter on ±15 V). An integrator: `tran` with a `step` source and `stopMs` at most 1000 (a 2 s time constant is checked over its first second), or `ac` (−20 dB per decade). An oscillator or a monostable: see the next rule.",
      'Oscillators, monostables and comparators (ADR-155): give a transient stimulus `"compare": "periodic"` in its `analysis`, which compares the frequency, the high and low levels and the time high and low after `skipMs`, never the phase; it passes within `grading.periodic` (`time` 0.05 and `level` 0.05 by default, shares of the reference). An oscillator has no input: write `source: { "kind": "none" }` (transient only). Op-amp oscillators start by themselves; set `skipMs` to about 25 times the timing RC or more, `stopMs` to keep three periods or more after it, and `points` to give 50 or more per period.',
    ],
  },
  logic: {
    summary:
      "Logic circuit: the student wires gates (and, for a sequential question, latches and flip-flops) between declared inputs and outputs; graded by simulation, against one boolean expression per output or a reference circuit (combinational), or test vectors (sequential).",
    rules: [
      "Use it for digital logic: combinational (a majority, a comparator, a multiplexer in NAND only) or sequential (a register, a counter). No buses nor multi-bit signals.",
      '`mode` is `combinational` (the default: every input combination is simulated from a fresh state against each output\'s `expression`) or `sequential` (the outputs need no `expression`; `vectors` is the key).',
      "`keyFrom` (combinational only) is `expressions` (the default) or `reference`: the expected outputs come from `reference`, a schematic of the student's canvas (`{ components, wires }`, held to an answer's caps) simulated on every row; its terminals must be the declared inputs and outputs (`logic.reference_ports`), it holds no latch nor flip-flop (`logic.reference_memory`), and publication refuses it unless it reads 0 or 1 on every row (`logic.reference_undefined`). The reference is then the answer key, shown read-only when the key is. The teacher usually draws it in the editor: write expressions unless asked otherwise. In sequential mode a reference only helps the teacher fill the vectors; it is never the key.",
      `\`vectors\` (sequential only), Digital-style test vectors: a first line naming every input and every output once, in any order, then one step per line with one value per column, \`#\` starts a comment. An input is \`0\`, \`1\` or \`C\` (a clock pulse: 0, then 1, then 0, the circuit settling after each change; every \`C\` of a step pulses together); an output is \`0\`, \`1\` or \`X\` (don't care). The steps run in order on one circuit whose latches and flip-flops start at 0. At most ${LOGIC_LIMITS.vectorRows} steps and ${LOGIC_LIMITS.vectorLength} characters; at least one step checks an output. A bad line is refused with \`logic.vector_header\`, \`logic.vector_columns\`, \`logic.vector_value\`, \`logic.vector_empty\` or \`logic.vector_too_long\`.`,
      `\`inputs\` are 1 to ${LOGIC_LIMITS.inputs} names and \`outputs\` 1 to ${LOGIC_LIMITS.outputs} \`{ name, expression }\`. A name is a letter then letters, digits or \`_\`, at most 6 characters, and no name is used twice across inputs and outputs.`,
      "An expression uses only declared inputs, `0` and `1`, parentheses, and the operators: AND `*` `·` `&`, OR `+` `|`, NOT `!` `~` before or `'` after, XOR `^` `⊕`. Precedence NOT > AND > XOR > OR, left-associative. There is NO juxtaposition: `ab` is one name, write `a*b`. A bad expression is refused with `logic.expression_invalid` or `logic.unknown_identifier` at its path.",
      `\`palette.kinds\` lists the parts the student may place, among the gates \`AND\`, \`OR\`, \`NAND\`, \`NOR\`, \`XOR\`, \`XNOR\`, \`NOT\`, \`BUF\` (each 2 to 4 inputs where it applies) and the memories \`SR\` (SR latch), \`DLATCH\` (D latch, transparent while EN is 1), \`DFF\` (D flip-flop, rising edge), \`JKFF\`, \`TFF\`, each with outputs Q and Q̄; the constants 0 and 1 are always offered. \`palette.maxGates\` (optional, null for none, at most ${LOGIC_LIMITS.gates}) caps every part, \`NOT\`, \`BUF\` and the memories included.`,
      "`symbols` is `iec` (IEC 60617, the default) or `ansi`: how the gates are drawn.",
      "The expressions, the reference and the vectors are the key: never put them in the prompt. The points are the item's points times the share of rows (truth-table rows, or steps that check an output) where every checked output is right.",
      'A sequential example: `{ "mode": "sequential", "inputs": ["clk", "d"], "outputs": [{ "name": "q" }], "vectors": "clk d q\\n0 1 0\\nC 1 1\\nC 0 0", "palette": { "kinds": ["DFF"], "maxGates": 1 } }`.',
    ],
    example: {
      configVersion: 1,
      prompt: "Réalisez la fonction **majorité** de trois entrées $a$, $b$ et $c$ avec des portes NON-ET uniquement.",
      symbols: "iec",
      inputs: ["a", "b", "c"],
      outputs: [{ name: "m", expression: "a*b + a*c + b*c" }],
      palette: { kinds: ["NAND"], maxGates: 6 },
    },
  },
};

/** The JSON Schema of what a publication accepts, without the `$schema` noise. */
function configJsonSchema(type: string): unknown {
  const schema = z.toJSONSchema(questionType(type).configSchema, {
    io: "input",
    unrepresentable: "any",
  }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

export function describeQuestionType(type: string) {
  const guide = GUIDES[type];
  return {
    type,
    summary: guide?.summary ?? "",
    rules: [
      ...(guide?.rules ?? []),
      // Generated by the type from its own tables (a circuit's pins), so they cannot drift from the code.
      ...(questionType(type).authoring?.rules ?? []),
      ...MARKDOWN_RULES,
      ...(PARAMETERIZED_TYPES.has(type) ? VARIABLES_RULES : []),
    ],
    configSchema: configJsonSchema(type),
    ...(guide?.example === undefined ? {} : { example: guide.example }),
  };
}

/** One line per registered type: enough to choose, `describe` for the rest. */
export function questionTypeSummaries() {
  return registeredServerIds().map((type) => ({ type, summary: GUIDES[type]?.summary ?? "" }));
}

/**
 * The type's reading of the key a write just saved (a circuit's nets in pin
 * names, #1287), for the model to check against what it meant. Nothing is
 * refused because of it; `undefined` when the type reads nothing.
 */
export function keyReport(type: string, config: unknown) {
  return questionType(type).authoring?.report(config) ?? undefined;
}

/**
 * The gate a publication will apply, run BEFORE anything is created, so a
 * malformed config costs the model one round trip and leaves no half-written
 * question behind. The route's own publication still validates on its own.
 *
 * With variables (ADR-056) it is publication's own check, `parameterIssues`:
 * a template need not satisfy the schema — its instances must.
 */
export function checkConfig(
  type: string,
  config: unknown,
  extra: { explanation?: string | undefined; variables?: ParametersDraft | null | undefined } = {},
) {
  const variables = extra.variables ?? null;
  if (isParameterized({ variables })) {
    const issues = parameterIssues(type, { config, explanation: extra.explanation ?? "", variables });
    return issues.length === 0 ? null : issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  }
  const t = questionType(type);
  const parsed = t.configSchema.safeParse(config);
  if (!parsed.success) return parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  // Then what only publication asks (a regex RE2 refuses, ADR-099), with
  // what each issue names (a circuit's floating pins) for the model to fix.
  const issues = publicationIssuesOf(type, parsed.data).map(({ code: _code, path, ...rest }) => ({
    path: path.join("."),
    ...rest,
  }));
  return issues.length === 0 ? null : issues;
}
