# Design system: Quiz (web)

Character: calm and precise, a tool a teacher trusts between two lectures and
a student opens the night before a deadline. Nothing shouts; the one red
element on a screen is the thing to click.

Every value below carries its reason. A value outside this file is either an
extension (add it here, with its why, in the same change) or a mistake.

## Color

Warm neutrals: the product sits next to GitHub and code editors, which are
cool and gray. A paper-warm canvas separates it from them and softens the
HEIG red, which turns harsh on a pure white or a cool gray.

Semantic tokens only in components (`bg-surface`, `text-fg-muted`, …); the
raw values live in `src/style.css` and swap in dark mode without any
`dark:` variant in the markup.

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `canvas` | `#f6f5f2` | `#131211` | page background |
| `surface` | `#ffffff` | `#1b1a18` | cards, sheets, inputs |
| `surface-2` | `#f3f1ed` | `#232220` | recessed panels, hover rows |
| `surface-3` | `#eae7e1` | `#2c2a27` | segmented tracks, skeletons |
| `line` | `#e7e4de` | `#2a2825` | hairlines (the separation language) |
| `line-strong` | `#d3cfc7` | `#3a3733` | input borders, focused hairlines |
| `fg` | `#1a1917` | `#ecebe7` | text, and the timeline "now" marker (red there would read as one more bar) |
| `fg-muted` | `#67635b` | `#a39e94` | secondary text, ≥ 4.5:1 on surface and surface-2 |
| `fg-faint` | `#726d64` | `#8d887f` | captions, disabled, icons at rest; ≥ 4.5:1 on canvas and surface |
| `accent` | `#b41f24` | `#e85f64` | HEIG red (brand constraint): primary action, focus ring |
| `accent-hover` | `#9a1b1f` | `#f0787c` | |
| `accent-soft` | `#fbebeb` | `rgb(232 95 100 / 0.10)` | selected nav item, accent chips |
| `on-fill` | `#ffffff` | `#131211` | ink laid on a saturated fill (accent, danger, success) |
| `success` / `success-soft` | `#1f7a4d` / `#e7f4ec` | `#4cc38a` / `rgb(76 195 138 / 0.14)` | semantic only |
| `warning` / `warning-soft` | `#a35810` / `#fdf1e2` | `#f0a04b` / `rgb(240 160 75 / 0.14)` | semantic only |
| `danger` / `danger-soft` | `#c2242a` / `#fbe9e9` | `#f26d72` / `rgb(242 109 114 / 0.14)` | destructive actions, failures |
| `info` / `info-soft` | `#1268a0` / `#e8f2f9` | `#58a9e0` / `rgb(88 169 224 / 0.14)` | "a set of possibilities", the progress half of a cell state, and a `SegmentedBar` share that is no verdict (the pool's choices picked, ADR-043) |
| `info-mid` / `on-info-mid` | `#b8d7f0` / `#0d5286` | `rgb(88 169 224 / 0.35)` / `#a6d3f3` | the ANSWERED cell of the live grid only |
| `warning-light` / `info-light` | `warning` / `info` at 38 % over `surface` | the same mix | a survey scale's results only: the lighter step of the diverging pair, and a plain distribution's points beside its ideal middle (ADR-153 §16); a fill, never ink |

A grade (`<Grade>`, `apps/web/src/Grade.tsx`) is written in `danger` below
4.0 and in `warning` from 4.0 to 4.4, in the ink from 4.5; its ECTS label
("Satisfactory (D)") is on hover and in the text for a screen reader. The
histogram's bars follow the same bands, except that the bars past the
borderline band are `success` rather than the ink (`GRADE_BAND_BAR`,
#1083): a bar is a share of the class, and the passing share must read at
a glance. Teacher and student see the same colours.

Rule: strip the accent and every screen must still read. Hierarchy comes
from size, weight and position, never from red.

`info` is the calm blue of the logo's "I" bubble (`#0086d1`) taken down to
reading weight — not a saturated link blue, which would read as "click me" in
a page where the one thing to click is red. Its first job is one
distinction: a `{{…}}` chip in the cloze editor holding ONE answer wears the
accent, and one standing for a SET of possibilities (several answers, or a
dropdown) wears this. A teacher scanning a paragraph of holes tells the two
apart without reading a word of them.

Its second job is the PROGRESS half of a `VerdictCell` — `info-mid` for a
question that holds an answer (`info-soft` was a tint that vanished on a
projector and against the dark surface), the `info` fill for one they have validated
(`forward_only`, a crossed checkpoint) — and it is the same job seen from another side: green, amber and red on
that grid are the ramp of "right, partly, wrong", so progress cannot borrow any of them,
and a blue that is not a link colour is exactly what is left. The two
strengths are the progression itself; a column darkening downward is a class
moving through the quiz, legible at squinting distance and on a projector.
Nothing on a `bg-info` fill may be written in `fg`: the ink is `on-fill`,
like every other saturated fill.

`on-fill` exists because one red cannot do both jobs in dark mode: a red
light enough to read as text on `#1b1a18` (≥ 4.5:1) is too light to carry
white text (≥ 4.5:1 would need a luminance it cannot have at the same time).
So the fill keeps the bright dark-mode red and the ink turns near-black.
Components never write `text-white` on `bg-accent`, `bg-danger` or
`bg-success`: they write `text-on-fill`, which swaps by itself.

### Measured contrast (WCAG 2.1 relative luminance)

Every pair the design promises, computed on the values above (translucent
`-soft` backgrounds composited over `surface`). Text pairs are held to 4.5:1,
non-text ones (focus ring) to 3:1. `fg-faint` is not a decorative tone held
to 3:1. A caption is read, not glanced at: "Choose one answer.",
"14 minutes left" and a course code all live in it, and a reader who cannot
make them out has lost the sentence, not an ornament. So it is held to 4.5:1
on `canvas` and on `surface`, in both themes, and stays a clear step quieter
than `fg-muted`. A caption that carries information a screen cannot repeat
belongs in `fg-muted` anyway; `fg-faint` is for the ones that only support it.

| Pair | Light | Dark |
| --- | --- | --- |
| `fg-muted` on `surface` | 5.98 | 6.52 |
| `fg-muted` on `surface-2` | 5.30 | 5.96 |
| `fg-faint` on `surface` | 5.14 | 4.94 |
| `fg-faint` on `canvas` | 4.71 | 5.31 |
| `success` on `success-soft` | 4.70 | 6.10 |
| `warning` on `warning-soft` | 4.76 | 6.27 |
| `danger` on `danger-soft` | 5.01 | 4.88 |
| `info` on `info-soft` | 5.27 | 5.39 |
| `info` on `surface` | 5.98 | 6.76 |
| `on-info-mid` on `info-mid` | 5.46 | 5.70 |
| `accent` on `accent-soft` | 5.75 | 4.58 |
| `accent` on `surface` | 6.64 | 5.18 |
| `on-fill` on `accent` | 6.64 | 5.57 |
| `on-fill` on `accent-hover` | 8.23 | 6.85 |
| `on-fill` on `danger` | 5.87 | 6.42 |
| focus ring on `surface` / `canvas` | 6.64 / 6.09 | 5.18 / 5.57 |

Two pairs stay below their target, on purpose:

- `line-strong` on `surface` (1.55 light, 1.47 dark). Field borders and the
  switch track are hairlines; taking them to 3:1 would turn the whole
  interface into a wireframe and contradict the separation language above.
  The controls stay identifiable by their fill, their label and a focus ring
  at 5:1 or better.
- the white switch knob on the `success` track in dark mode (2.22). The state
  is carried by the track colour and the knob position, not by the knob edge.

## Typography

- Family: **Manrope** (variable, self-hosted through `@fontsource-variable`).
  Geometric with distinctive `a`, `g` and `t`: it has a voice at 28 px and
  stays quiet and legible at 13 px. One family; the contrast lives in the
  size jump and the weight jump, not in a second face.
- Mono: **JetBrains Mono** for SHAs, repository names, milestone keys and
  anything a student will copy. Its ligatures are off everywhere code is
  shown: `->`, `=>` and `!=` stay the two characters a student has to type
  (`font-variant-ligatures: none` in `style.css`).
- Scale (px): 12 caption · 13 dense UI (tables, chips) · 14 body · 16 section
  title · 20 sheet title · 28 page title. Page title / body = 2×, and the
  title is 700 with `-0.02em` tracking; body is 400, labels 500. Rendered
  markdown adds a 24 step for the `h1` of a question (see MarkdownView).
- Numbers in tables and countdowns are tabular (`tabular-nums`).

## Spacing

- Base 4 px; scale 4 / 8 / 12 / 16 / 20 / 24 / 32 / 48.
- Rhythm: tight inside a group (4–8), comfortable inside a card (16–20),
  generous between sections (32) and between the page header and its body
  (24). A screen that is all 16 px gaps has made no decision.
- Content column: 1120 px max, 32 px side gutter from `sm` (16 on phones), written
  once as `PAGE_COLUMN` (`ui/page.tsx`); the pool widens past it by the
  width of its docked question pane (below).
- A navigation list is capped, not scrolled: the sidebar shows twelve
  classrooms and a "Show all (N)" row, always including the one being read.
  Thirty names in a column is a wall, and it pushes the account row off.
- The frame has three widths (`Shell.tsx`): the 240 px sidebar from `xl`
  (1280); the same sidebar FOLDED to a 56 px column of icons from `lg`
  (1024) to `xl`, where 240 px of names took a fifth of a 13" laptop;
  the top bar and its drawer under `lg`. Folded, the column keeps the
  top-level rows only (36 px squares, 4 px apart, the lit one the same
  `accent-soft` chip), the Q bubble for the wordmark, and at the bottom the
  view switch and the avatar, stacked. Each icon names itself in a `Tip` at
  its RIGHT (`side="right"`) and to a screen reader; the avatar's tip is the
  person's name. The course and pool trees, the classroom list and the
  shortcut strip are names, not icons, and wait for the full sidebar: the
  course list and Ctrl+K reach the same places. A folded row never toggles
  a tree it does not show; it only navigates.

## Shape and elevation

- Radii: every single-line control (button, field, select, search box,
  segmented, chip) and the avatars are **pills** (`rounded-control`);
  multi-line fields and fields that hold content (textarea, code, rich text,
  formula) 10 px; cards 12 px; sheets and dialogs 16 px; menus 12 px.
  **Pill for one line, soft square for multi-line or containing content**
  (ADR-094) — save the keys of the calculator's keypad, soft squares in a
  grid (below). A segmented track that wraps is a soft square (`rounded-card`):
  a pill two rows tall is a lens.
  The radii stay small because the pool table, the live grid and the grading
  list are the screens this product is for, and a 16 px corner around a
  13 px row makes the card louder than its contents.
  In the markup the radii are the tokens `rounded-control`, `rounded-field`, `rounded-card`,
  `rounded-sheet`, `rounded-menu` and `rounded-key` (`style.css`), never a
  bracketed pixel value that happens to equal one. Two values stand outside
  the scale, on purpose:
  - **28 px, the pool's floating bulk bar.** It is a pill on one line — the
    browser clamps a radius to half the height, so 28 px on a 44 px bar IS
    the pill — but on a phone its five actions wrap to two lines, and
    `rounded-full` would turn that taller bar into a lens. 28 px keeps it a
    pill while it fits and a rounded rectangle when it does not.
  - **14 px, the poll projection's QR tile.** The tile belongs to the
    projection's own scale (below): it is sized with `clamp()` to the wall,
    88 to 132 px, like every other size on that screen, and its corner is
    one step above the card's to stay in proportion with a tile larger than
    anything the 12–28 px scale was drawn for. It is the only 14 px corner
    in the product, and it exists only on the projector.
- Separation language: **1 px hairlines** (`line`), one surface level below
  for recessed panels (`surface-2`). No shadows on anything in the page
  flow. Shadows exist only on floating layers (menu, popover, sheet, dialog,
  toast), because those genuinely sit above the page.
- Focus: 2 px accent ring at 2 px offset, on every interactive element. It is
  declared once in `style.css` on `:focus-visible`; no component restyles it,
  except the mode banner (below), whose dark fill would swallow a red ring,
  the cells of the pool's concept map (below), whose box would clip it, and
  the document viewer's reading area (below), inset for the same reason.

## Long-form reading (the journal)

The journal (ADR-049) is the one surface of the product that is a
*document* rather than a dashboard or a question, and it needs values the
rest of the app does not. They live in one modifier, `.md-body.md-doc`, on
top of the `.md-body` every rendered markdown wears (`style.css`); a
question's prose never carries it, so the question scenes do not move.

The **Data and privacy** page (`/privacy`, N-DATA-07,
`src/privacy/PrivacyPage.tsx`) is the second document and wears the same
modifier: the journal's 48 rem column and its sheet (`surface`, hairline,
card radius) on the canvas, under a page title and its one-line lead, with
nothing beside it. Drawn outside the frame like `/discover`, its bar holds
the wordmark (a link home) and the language switch (`LocaleSwitch` of
`src/publicPage.tsx`, shared with `/discover`), and nothing else: a
reading page has no primary action, so it has no accent but its links.

- **Measure capped at 72 characters** (`max-width: 72ch`), not the 1120 px
  content column. That column is right for a table and too wide for prose:
  past roughly 75 characters the eye loses the line it is returning to.
  The cap is on what is read — paragraphs, lists, quotes, headings — not on
  a code block or a table, which are scanned and keep the column's width
  (capped, they would only scroll sooner).
- **Leading 1.75** on 14 px body text, against the 1.6 of a question. A
  page is read for minutes, not scanned for seconds. Code blocks keep 1.6:
  code is scanned, not read.
- **Headings enter one step higher**: `h1` at the page-title step (28 px /
  700 / `-0.02em`), because the page *is* the document and owns its title;
  `h2` 20, `h3` 16, `h4` and below 14 at 600. Headings take 32 px above and
  12 below (a heading belongs to what follows it), blocks 16 between them
  instead of 12, a rule 32 above and below.
- **Everything else is `.md-body` unchanged**: the same tokens in both
  themes (no colour of its own, so dark mode follows by itself), the same
  radii — a code block and an image at `rounded-field` (10 px), inline code
  at 5 px (Shape and elevation). Syntax colour in a code block (`.tok-kw` in
  accent, `.tok-str` in success) is semantic and does not count as the
  screen's one accent use.

- **The reader around it** (`src/journal/JournalReader.tsx`): the
  navigation is a **strip of pages** (`JournalStrip.tsx`), a row of its
  own under the classroom's tabs and above the staff bar, at every width,
  not sticky. It is a `<nav>` of real links with `aria-current="page"`,
  not a tablist, so it does not reuse `Tabs` (buttons, roving tabindex):
  a middle click opens a page in a tab, a plain click is routed in the app
  through `navigate` (and so through the editor's leave guard). What it
  shares with `Tabs` is the 36 px fade (`useScrollEdges`, `fadeMask`): a
  journal has one folder per week (about 16 entries), so the strip scrolls
  sideways, with no native scrollbar (a class on the strip alone; the
  fade says there is more). The entry being read is **centred**, by the
  player stepper's rule (`centreInStrip`): a jump on load, a glide on
  navigation unless reduced motion is asked for; an entry reached by Tab
  comes clear of the fade (`revealInStrip`), so its ring is seen. A
  mouse's stand-in for the swipe is a discreet chevron over each edge
  that still hides entries, scrolling the strip by most of its width:
  only for a pointer that is fine and hovers (the `mouse:` variant),
  out of the Tab order and hidden from assistive technology, every entry
  being a Tab stop already. While the strip overflows, an **All pages**
  icon button (`List`, `sm`) stands at its right, outside the scroller
  (as `Tabs`' `trailing`): a `Menu` of the whole journal in reading
  order, the home first, the page being read the chip it opens on. No
  count of pages anywhere. It is visually subordinate to the classroom's
  tabs and their 2 px ink underline: 13 px, 28 px tall entries, 4 px
  apart, no underline; the entry being read — the page, or the top-level
  folder that holds it — is an `accent-soft` chip, the ONE accent of the
  reader (a student has no primary action there). A label is cut at
  12 rem (full title in `title`). The home is the first entry, only when
  the journal has one. A folder with a landing page is a split control:
  its label links to the landing page, a chevron opens a `Menu` of its
  pages (the landing page first, deeper levels indented 12 px a level, a
  deeper folder without a landing page as a heading); a folder without
  one is a single entry that opens the menu and never navigates
  (F-JRN-06). A page hidden from students (staff payload only) carries an
  eye on its own entry or menu item, never summed up on a folder's entry.
  The page is a centred 48 rem column (the prose capped at 72 ch inside
  it): no navigation column eats the width. From `xl` (1280) a
  13 rem table of contents stands at its right, 32 px away, sticking to
  the top of the window; below `xl`, phone included, it folds into a
  small "On this page" disclosure above the page. The page is a sheet
  (`surface`, hairline, card radius) on the canvas; the strip and the
  table of contents are bare. Under the sheet, on the canvas, **Previous**
  and **Next** (`JournalPager.tsx`): two plain links to the pages around
  it in the same reading order (`journal/order.ts`), a 12 px `fg-muted`
  line over the 14 px title, both cut and never wrapped: the direction,
  then, for a page inside a folder, that folder's name after a middle dot
  ("Next · Semaine 8 — Listes chaînées" over "Exercices": every week has
  its "Exercices"); a top-level page and the home keep the bare direction.
  `surface-2` on hover,
  no accent and no button; side by side from `sm`, Next in the right
  column even alone, stacked below. Not in the editor, nor on the
  not-found page; no position counter, no shortcut. The reader is a tab of the classroom page
  (both roles), under its header and tabs, with no breadcrumb of its own (the
  student's compact header above the tabs wears the page's trail);
  the staff get one bar under the strip, right-aligned, drawn by the
  journal's mode (ADR-057). In Quiz mode: the Pages menu (`Actions`
  forced to a menu: add a page, History, Deleted pages, then delete this
  page, `danger`, under a hairline), then **Edit**, the bar's one
  `primary`. In GitHub mode, read-only: the sync state in 12 px
  `fg-faint` (red on a failure), Refresh, a `secondary` `sm` button
  reading "Refreshing…" until the copy's state moves, then **Edit on
  GitHub**, the bar's one `primary`: a link to github.com's editor of the
  page's file, in a new tab, with the `ExternalLink` icon.
  History and Deleted pages are sheets: the history lists the page's
  saves (date at 13 px tabular, author 12 px muted, the newest badged
  "Current"; the one on view an `accent-soft` row), the revision on view
  under them on `surface-2`, rendered by the server's renderer or as its
  markdown (a `sm` segmented), and "Restore this version" is the sheet's
  one `primary`, confirmed.

- **The editor** (`src/journal/editor/`, Quiz mode only) takes the
  page's place on the same route; the strip stays, the table of contents
  goes (it would go stale as the teacher types). The staff bar becomes the
  editor's: "Unsaved changes" or "No changes" in 12 px `fg-faint` on the
  left, Cancel (`secondary`) and Save (`primary`, off while nothing
  differs) on the right. The page's sheet holds the front matter as one
  row of fields (title, date, visible from, draft; stacked on a phone), a
  hairline, then the platform's standard rich field (the one question
  statements use, its source view included), whose surface wears
  `.md-doc` too (`longForm`): the teacher writes in the type students
  read. A save refused because someone saved meanwhile is the one red
  block, above the sheet: the draft stays, "Copy my text" (`secondary`)
  and "Reload the page…" (`danger`, confirmed). The source view adds the
  server's preview under the textarea, on demand (`secondary`), on
  `surface-2`.

The rendered HTML comes from the server (`packages/docrender`, D15: the
journal escapes raw HTML), so, like `.md-body` itself, these are tag
selectors in `style.css` rather than utility classes — there is no React
markup to hang a class on.

## Keyboard and focus

A floating layer is not finished until it behaves. `useLayer` in `ui/layers.tsx`
holds the contract for `Modal`, `Sheet`, the confirm dialog, the mobile
drawer and the help drawer:

- open: focus moves into the panel (an `autoFocus` inside wins, otherwise the
  first focusable element, otherwise the panel itself, which carries
  `tabIndex={-1}`);
- while open: Tab and Shift+Tab cycle inside the panel, and only the topmost
  layer answers Escape, so the help drawer opened from a dialog closes alone;
- close: focus goes back to the element that opened the layer;
- naming: `role="dialog"`, `aria-modal="true"` and `aria-labelledby` pointing
  at the panel's own title.
- closing on the backdrop depends on what the layer holds. A **form layer**
  (`Modal`, `Sheet`, the confirm dialog) never closes on a backdrop click: a
  stray click must not discard what the user typed, so Escape and the X are
  the two ways out. A **navigation layer** (the mobile drawer, the help
  drawer) holds nothing the user wrote, and closes on the backdrop as well:
  there, insisting on the X is friction for nothing.
- a form layer is portalled but still inside the React tree that rendered it,
  so its root stops click propagation: a click in a dialog opened from a
  table row must not reach that row's `onClick`.
- the **expand layer** (`ExpandPanel`, `ui/expand.tsx`) is where a canvas
  of the `diagram` or `circuit` type grows to (ADR-046, addenda): the page
  covered with a 16 px margin, a thin bar — what the layer holds on the
  left, a status on the right, ONE primary button that closes it — and no
  backdrop close. It leaves Escape to the canvas first (`useLayer(…,
  { escape: false })`): a canvas consumes the key (`preventDefault`) only
  when it cancelled something, and the layer closes on a key left alone.
  Two bars, one panel: the attempt's (clock, save state, "Back to the
  questions", Alt+←/→) and the teacher's (title, save state, "Close").

`Menu` follows the WAI-ARIA menu button pattern: `aria-haspopup="menu"` and
`aria-expanded` on the trigger (cloned onto a custom one), Enter / Space /
ArrowDown open on the first item and ArrowUp on the last, arrows wrap,
Home/End jump, Escape and Tab close and hand the focus back to the trigger.
Items are `role="menuitem"` with `tabIndex={-1}`.

`Tabs` uses a roving tabindex: one tab in the Tab order, ArrowLeft/ArrowRight
move and select with wrap, Home/End jump. A `value` matching no item still
leaves the first tab reachable, so a hand-edited URL cannot take the whole
strip out of the Tab order.

The index arithmetic behind those keys is written once, in `ui/menu.tsx`:
`listboxIndex` for a vertical list (the menu, the palette, and the concept,
teacher and filter comboboxes through `useCombobox` — arrows wrap, and
Home/End only where the list owns them, since in a text field they move the
caret) and `rovingIndex` for a horizontal roving strip (`Tabs`,
`ProgressSegments`). They return the next index or null and nothing else:
`preventDefault`, opening the list and moving the focus stay with the
caller (a component, or `useCombobox` for the three comboboxes), because
that is where the components legitimately differ.

An element made clickable without being a button (a card, a table row) takes
`pressable()` from `ui/layers.tsx`: `tabIndex={0}` plus Enter and Space, with Space
prevented from scrolling the page. A row keeps `role="row"`; announcing it as
a button would cost the reader the table around it. The pool's rows and cards
are the exception, because there a click LOOKS and Enter EDITS: they answer
their own keys (`useQuestionBrowse`, below), P is the keyboard's click and
Space stars the question.

Ctrl+K (⌘+K on Apple keyboards) opens and closes the command palette, from
anywhere, including from inside a field: that is the convention wherever the
shortcut exists, and the default is prevented because Firefox otherwise takes
it to its own search bar. Alt or Shift held, the event is the browser's.
Inside the palette the arrows move the selection, Home and End jump, Enter
runs and Escape closes, all without the focus ever leaving the search input.

`Tip` never takes the focus (portal, `pointer-events-none`, `aria-hidden`)
and Escape dismisses it. A `Tip` inside a popup trigger whose panel is open
(a `Menu` or `Popover` trigger) stays shut, and a bubble too tall for the room
above its anchor (a picture, `media`) opens below instead.

A label cut by an ellipsis carries a `Tip` with the whole of it — the
sidebar's classroom names first, which outgrow 240 px routinely. The `Tip`
wraps the ROW, so the name reads the same on hover and on Tab, and it is
armed only when the label is REALLY cut (`useTruncated`, which measures
`scrollWidth` against `clientWidth`): a bubble repeating a label the eye
already reads is noise on every row of the list.

A sidebar row carries ONE label. A classroom row shows its name and
nothing beside it: a second label (the course code) would cut the name on
almost every row at 240 px and would not tell two classrooms of one course apart.
The course (code · name) is what that row's `Tip` always says, preceded by the
whole classroom name when the ellipsis cut it. The Classrooms section sits
under a `border-t border-line` hairline, like the shortcut strip: it is apart
from the navigation, and it looks apart.

"Courses" and "Question pools" disclose a tree under their row, and both
behave alike (`useNavCycle`): the one being read, or all of them,
remembered per browser. Like every sidebar row, a click navigates to the
section's list page, from wherever the reader is; only a click on that list
page, where there is nowhere left to go, toggles the tree. In a tree the current
row is marked by weight (`font-semibold text-fg`), never by `accent-soft`:
the one accent chip of the column belongs to the current page's row, and a
classroom shown both in the course tree and in the flat section would
otherwise read as two selections.

Toasts sit in one `aria-live="polite"` region, each one a `role="status"`
with a keyboard-reachable dismiss button.

## Motion

- 120 ms for micro feedback (hover, press), 200 ms for panels and menus,
  260 ms for sheets. Easing `cubic-bezier(0.2, 0, 0, 1)`. Presses scale to
  0.97. Honors `prefers-reduced-motion`.

## Festive touches

On ten days of the year (ADR-093, `src/festive/`) the logo of the frame wears
an accessory and a short ambient animation plays: the third surface allowed
outside the motion rules above, after the logo's dance and the coach marks,
and to be kept exceptional.

- The accessory is a drawing slipped into one bubble's group of the logo, so
  it dances with it; its colours are a drawing's, like the logo's. It enters
  once (drop, pop, fade, slide, type…) and then sits still. A button laid
  over it, beside the home button, opens the day's sheet (`Modal`).
- The ambient layer is decoration (`aria-hidden`, no pointer events): one of
  three modes — fall, drift, burst — five seconds at most, once a day per
  browser, behind every surface (`Z.festiveBehind`); only a burst, out of the logo, passes
  over the page (`Z.festive`). Its sprites take the `--fx-*` pastels
  (`festive.css`, soft in both themes); the logo's four colours stay in the
  logo.
- Drawn by the Shell only, and played on the home and the lists only, after
  What's new: never in an exam, a preview, a projection or a confined
  session, and no costume on the live dashboard (it may be projected).
  Nothing moves under `prefers-reduced-motion`, and Settings ›
  Preferences switches it off.

## Coach marks

The speech bubbles that introduce a screen to a newcomer (`src/coach/`). They
are the one surface allowed to break the motion and finish rules above,
because they are not the page: they talk ABOUT it, and must read as a voice
over it, not as one more card in it.

- What: a TOUR per screen (two to five bubbles, in order, frame first) played
  the first time the screen is reached, and one NUDGE per screen offered to
  someone who looks stuck (pointer wandering, controls brushed past, the page
  scrolled back and forth, nothing clicked for 20 s). The text and the
  targets are data (`coach/catalog.ts`); a target is `[data-coach="…"]` on
  the element, or a tab's id. A step whose target is missing is skipped and
  stays unread, so it shows the day the control does.
- Memory: what was read is on the ACCOUNT (`Me.coach.seen`), not in the
  browser, so a teacher is not taught the same screen on a second device.
  Settings has the switch and "Show them again"; every lone bubble has "No
  more tips", which turns them all off.
- Waits for What's new (ADR-087): while unseen entries load or wait to be
  read, no bubble starts. The coach introduces one control in place; What's
  new summarises a release, once, in a dialog (one action, "Got it"; closed
  by any means is read), on the home and the lists only (`whatsNew` in `ROUTES`).
  Turning the coach off does not silence it.
- Never: on a full-screen view (an exam, a projection, a join page), over a
  dialog (the layer hides while one is open), or blocking — no backdrop, no
  focus taken. Escape skips; clicking the control pointed at counts as read.
- Shape: 320 px, 20 px radius, a 2 px rim in a slowly turning conic gradient
  from `accent` to `info` (the colours of the logo's bubbles), a tail filled
  with the same gradient, the overlay shadow plus a faint accent halo. The
  target wears a 2 px accent ring 6 px out, with two ripples. `Z.coach` sits
  over the page and its sticky bars, under every dialog.
- Bottom docks: a bar docked on the window's bottom edge and marked
  `data-bottom-dock` (the phone's bottom bar, the launch step's phone dock,
  the floating action button, whose wrapper reaches the edge) takes its
  height out of the window the coach places in (`visibleBottom`).
  The bubble stays above it, the target is scrolled to the middle of what is
  left, the ring is clipped where the bar starts, and a target wholly behind
  the bar hides the bubble until it is scrolled back: a bubble never covers
  the navigation a thumb is reaching for, nor points into it.
- Motion: pops out of its own tail (scale 0.35 → 1.06 → 1, a degree of
  rotation, 620 ms), floats (4 px, 3.2 s), glides to the next target with an
  overshooting ease (500 ms) while its content cross-fades, and ends a walk
  with a burst of sparks. Under `prefers-reduced-motion` all of it is off:
  the bubble simply appears where it belongs.

## Browser state

The few things a screen reads from the browser rather than from the server
live in `ui/state.ts`, each written once.

- `usePersistentChoice(key, values, fallback)`: a choice that is a reader's
  HABIT and not a state of the data — table or cards, the grouping of the
  pool, the cycle of the pool and course trees (`useNavCycle`), the classroom of the last poll — remembered per
  browser in `localStorage`, never in the URL or on the server. `values` is
  the closed list of choices (or a predicate for an open set, an id); anything
  else stored gives `fallback`. Both accessors are wrapped: a private window
  or blocked site data makes `localStorage` THROW, and a remembered habit is
  never worth a crash — the page simply starts on the fallback. The storage
  keys stay the ones the screens have always used, so nobody loses a
  remembered view. The theme, the locale mirror and the
  notification preferences, which are not choices of this shape, go through
  the same guarded `readStored` / `writeStored` / `removeStored`: a guard on
  the page is worth nothing if the boot crashed first.
- `isTyping(target)`: a single-letter shortcut (`f`, `r`, `v`, an arrow) is
  not one while the keystroke lands in an input, a textarea, a select or a
  contenteditable surface — there it is a letter the reader is writing. Every
  screen-wide key handler asks it first.
- `useFullscreen()`: the page-level full screen (a `fixed inset-0` stage,
  which is all a projector needs) with the browser's own `requestFullscreen`
  attempted on top and its refusal swallowed. It LISTENS to
  `fullscreenchange`, because Escape, F11 and the browser's chrome leave the
  browser full screen without telling the page: the state must follow the
  browser out, or the reader is left inside an overlay whose button says
  "Leave full screen" about a full screen already gone. The poll projection
  and the live dashboard share this one.
- `useBattery()`: the machine's battery, followed through the Battery Status
  API's events, or `null` while it is asked for, where the API is absent
  (WebKit, Firefox) and where it is refused. Never a guessed level: the
  player's battery pill (below) draws nothing then.

## Components

- Button: `primary` (accent fill, white text, one per screen), `secondary`
  (surface, hairline), `ghost` (no chrome), `danger` (danger fill, never
  primary-styled elsewhere), `danger-quiet` (surface, red ink and hairline,
  `danger-soft` on hover): the trigger in a settings row of an action whose
  confirmation is the `danger` dialog — delete, remove, disconnect, unlink.
  The row reads as destructive without a second red fill competing with the
  screen's one accent; the fill belongs to the confirmation. A reversible
  action (archive) stays `secondary`. A deletion that destroys the only
  copy of something (a classroom whose Quiz-mode journal holds pages, that
  journal itself: F-ORG-09, F-JRN-04) asks for the classroom's name in the
  same dialog (`useConfirm({ typeToConfirm })`): one field under the
  message, the `danger` button off until the name matches. `ink` (`fg`
  fill, surface text): the primary of a neutral tool's own layer — the
  assistant's Confirm and Apply (ADR-069, ADR-080 P3) — never on the page
  itself, where `primary` is the one accent.
  Sizes `sm` 28 px, `md` 34 px, `lg` 40 px: the control scale (`controlSize`
  in `@quiz/ui`, ADR-094), read by every single-line control.
  Pressed to 0.97. The class list is `buttonClass` in `@quiz/ui`, which the
  app's `Button` and `LinkButton` and the question types all wear.
- Icon button: round, ghost; `danger` turns red on hover only. Its disc as
  a link to a page outside the app, in a new tab, is `IconLink` — a
  project's two repositories on GitHub on its row; its label is
  its tooltip and accessible name, as an icon button's.
- Mode banner (`ModeBanner` in `Shell.tsx`): a mode of the whole
  application — the student view, acting as someone else, the teacher's
  preview of an evaluation (ADR-018, seventh addendum) — is stated above
  everything, not as a page notice. Full width over the sidebar,
  sticky at the top (`Z.banner`, above the sticky bars, under the coach and
  every dialog), 32 px high, 12 px medium text, a message (a short one under
  `sm`, so a phone still reads the word that names the mode; truncation is the
  fallback) and one compact 24 px outline pill for the way out — or, in the
  preview, whose way out is the player's own Home, for Restart. A fixed
  overlay of the page under it (the paused attempt, the preview's grading)
  starts at `--banner-h`, so the way out stays reachable. Solid **`fg` fill with
  `canvas` ink** (about 16:1 in both themes, since both tokens swap):
  inverted rather than red, because the one red element of a screen is the
  thing to click, and a mode is not something to click. The pill's focus
  ring is `canvas` instead of the accent — the one exception to the focus
  rule, because the accent on `fg` is about 2.5:1 in light mode, under the
  3:1 a ring needs. The banner hands its frame `--banner-h` (0 elsewhere, in
  `style.css`); the sidebar, the phone top bar and the player's header stick
  at that offset, and the full-height columns subtract it. Banners stack:
  each sticks at the `--banner-h` it inherits (`--banner-top`) and hands its
  frame the sum, so Super Powers above the student view read as two strips.
  ONE banner is red (`tone="danger"`: `danger` fill, `on-fill` ink, 5.9:1 /
  6.4:1): Super Powers (ADR-054), a hazard rather than a point of view —
  every colleague's course is one click away. Its `aside` slot carries the
  time left: minutes, then in the last five a bold countdown by the second
  behind a warning sign; the pill's ring and hairline follow the ink.
- Badge: pill, soft background, 12 px, tones green / amber / red / zinc /
  blue / accent, and an **outline** face (`variant="outline"`: no fill, the
  tone's ink and a 1 px inset ring in the same colour) for a state that is
  finished and asks nothing.
  Status is a badge; a count is plain text. **The staff's state grammar**
  (ADR-104, one table per kind in `evaluation/common.ts` and
  `project/common.ts`): green = open to the students (`running`,
  `published`); amber = the staff's own correction or publication awaited
  (`lobby`, `paused`, `grading`, a project `graded`); blue = scheduled,
  ready and opening on its own at a known time (an evaluation `scheduled`,
  a project `scheduled`; the `info` token, the gantt's scheduled bar);
  zinc = at rest (`draft`, `closed`, `locked`; a dated draft too, see
  ADR-104's amendment of 2026-10-14); outline green =
  `released`, an evaluation's or a project's. A project's badge reads the
  server's PHASE (`state`, `scheduled` being the state Schedule arms
  (ADR-127) and `locked` refined into `locked` / `deadline_passed` /
  `graded` / `released`), never the stored state alone. A further pill tone follows
  ADR-104's rule (its 2026-10-13 amendment). Nothing blinks. No solid fill: the soft
  green plus the `TimeLeft` timer (icon and "1 h 40 min" — two units,
  floored, the seconds and a second tick only in the last ten minutes,
  ADR-104 amendment of 2026-10-13 — only in the two tables of
  a classroom's Activities tab; outside a badge, also on a published
  project's lifecycle rail) is what marks a live row, so the pill never
  competes with the row's one primary action. Both tables of that tab show
  when a row starts (Start: an evaluation's `startedAt`, else its
  `opensAt`; a project's start; a row with none sorts last).
  The student's activity cards
  keep their own grammar (amber waits on the student, see "The student's
  activity card"). The accent tone is
  rarely right: on the student's activity cards it is never used (the button
  alone carries it, see "The student's activity card"). A badge that is also the door to
  its own fix — "template rev. 1 → 3" on a classroom's evaluation row
  (F-EVAL-26) — is the same badge wrapped in a `button` with an accessible
  name that says the action; it stops the row's click, and it is shown only
  where the fix would be accepted.
- Card: `surface` + hairline + 16 px radius; padding 16–20.
- Stat: a small muted label over a large tabular figure (22 px bold), on the
  card's surface. Alone it is a key figure, a button when it leads
  somewhere (the Activities summary). **The tile variant** takes `children`:
  what qualifies the figure sits under it (sub-figures, a legend line, a
  button of its own) and `visual` puts a small picture (a ring) beside the
  figure. A tile that holds focusable things is never itself a button;
  see "The project page (staff)". A tile with `onClick` is ONE button whose
  body holds only pictures and words (see "The Activities summary").
- Disclosure: a folded card (`src/ui/disclosure.tsx`), for the part of a
  settings page a teacher rarely touches (an evaluation's Conditions and
  Advanced options). The header row is ONE button the width of the card —
  14 px medium title, a 13 px muted line saying what is inside, a faint
  chevron on the right that turns over when open, `surface-2` on hover —
  with `aria-expanded`, named by the title and described by the line. Open,
  the body follows under a hairline, its rows divided by hairlines with the
  card's 16 px gutter. A count beside the title (a `zinc` badge) says when
  something is set inside, so a folded card never hides it. Folded by
  default and never remembered: a disclosure that remembers being open is
  always open.
- NotePanel: a note set INSIDE a card — an explanation, a teacher's comment,
  a reference solution — as a 12 px uppercase semibold eyebrow in `fg-faint`
  over its body, in a `field`-radius (10 px) panel. ONE rhythm: **12 px of
  padding, 4 px between the eyebrow and the body** — the "tight inside a
  group" end of the spacing scale, since the panel is one group nested in a
  card that already has its 16–20 of air. Two tones: `soft` (`surface-2`, a
  recess) for what the product says, and `outlined` (a `line-strong` hairline
  on `surface`) for what a person wrote to this reader. It lives in
  `@quiz/ui`, so the reviews of the question
  types (`rich`, `diagram`) draw the same one, a count at the end of the
  eyebrow's line when they have one (`aside`).
- PersonAvatar: a person as a round picture, or their two initials on
  `surface-3` in `fg-muted` when there is no picture OR when it fails to load
  (an IdP picture URL goes stale, and a broken-image glyph is not a face).
  The signed-in user's own disc (`Avatar`) takes the `accent` tone. An
  avatar standing alone — the row of a course's staff — carries the full
  name as its accessible name and as a `Tip`, never a native `title`; one
  with the name written beside it (a roster row) carries neither. A picture
  that loaded shows larger on hover — at most 176 px, never upscaled — with
  the name in the same bubble; initials never do, nor does a touch screen.
- OrgAvatar: an organization — a GitHub organization, the owner of a
  classroom's repositories — as its picture, or its initials (the first
  letter of the first two words of the login, `heig-tin-info` ⇒ HT) on
  `surface-3` in `fg-muted` when there is none or it fails to load: the same
  `Initials` and the same fallback as a person. It is a **soft square, not a
  disc**: a disc is a person, and an organization next to a person must not
  read as one more face. `xs` 16 px (the sidebar) and `sm` 24 px (a list
  row) take `rounded-key`, `md` 36 px (a page header) `rounded-field`, so
  the three stay the same shape. At 16 px it writes one letter, not two: two
  letters at that size are a smudge. Decorative, the name is beside it. The
  picture is a same-origin URL the API serves; the browser never loads
  github.com, which would hand GitHub the viewer's IP — with no URL, it is
  the initials.
- Avatar initials below the type scale: 9 px in the 16 px `OrgAvatar`, 10 px
  in the 24 px one. The 12 px caption step would overflow a box that small;
  these are glyphs in a badge, not text to read, and exist nowhere else.
- GithubIcon (`ui/identity.tsx`): the GitHub mark, which lucide does not
  carry, in `currentColor`. It is an `IconType`, so it goes wherever a
  lucide icon goes, and it is drawn to the same optical size: its view box
  leaves the one-twelfth margin a lucide glyph has inside its 24 units, so
  at `size-4` it sits beside a `Pencil` without looking one step larger.
  It marks what is GitHub's (a repository link, the "Connect GitHub"
  button); it is never the accent.
- Progress: a job that takes seconds and whose length is unknown — a
  repository being explored — as a thin bar (4 px, pill ends, `surface-3`
  track) under a 13 px `fg-muted` label: a third of the track slides across,
  and no number is invented. The fill is `info`, not the accent: progress
  is the job `info` already does in a `VerdictCell`, and a red bar would be
  one more red thing on a screen whose red thing is the button.
  `role="progressbar"`, named by the label, `aria-busy`, no value. Under
  reduced motion it stops sliding and fills the track at low opacity. A
  determinate bar is a `SegmentedBar` with an `info` part.
- PersonPill / PeopleStack: a group of people as a row of 24 px discs — the
  staff of a course, the teachers of a classroom. A disc carries the name in a
  `Tip` and nothing else, because a name is all a reader wants while scanning;
  the address and whatever may be done to that person's seat wait inside the
  `Popover` the disc opens, where they cost the row nothing and where the name
  is already written beside them. Those actions go through `Actions`, so one
  of them is one icon button. The row has a ceiling (`max`, ten): past it the
  rest becomes a single "+N" disc in the `Initials` colours, opening on the
  WHOLE list, one line per person. An action about a person is never filed
  under the thing they are on (the course's own menu).
- MetaItem / MetaLine (`ui/meta.tsx`): the small facts under a title — a
  deadline, a commit, a score. An item is an icon (lucide, `size-3.5`,
  `fg-faint`, decoration) and its text at 13 px `fg-muted`; an icon never
  carries a meaning the text lacks (a frozen score says "at the deadline" in
  words). A `MetaLine` wraps its items (16 px between, 4 px between wrapped
  rows). A badge may sit among them (the CI status). `IconTip` is the other
  icon of this family: an icon that stands for a word (a card's kind), an
  image named for a screen reader and by a `Tip` on hover, not a tab stop.
- Breadcrumb (`ui/breadcrumb.tsx`, drawn through `src/Trail.tsx`): the trail
  of a page, in the `PageHeader` eyebrow, `Courses › PRG1 › PRG1-2026 › Quiz 3
  › Results`, in the whole app, staff pages included; there is no separate
  "one level up" button, with one exception: the question editor opened from
  the evaluation preview wears a ghost "Back to the preview" button, because
  that way back CLOSES the editor's tab (the walk lives in the preview's),
  which a link cannot do. A `nav`
  named by the caller (`breadcrumb.label`, translated), an ordered list;
  ancestors are real links (`href` from `routeToPath`, routed in the app on a
  plain click), the last item is the page, `aria-current="page"`, in `fg`. The
  `ChevronRight` separator is decorative (`aria-hidden`). From `sm` up the
  trail keeps one line: ancestors truncate first, the page last. Below `sm`
  (a phone) a full trail is unreadable, so the SAME `nav` shows only the way
  back, `‹ Parent`, one link to the immediate parent (`ChevronLeft`, its real
  `href`, named "Back to <parent>"); the list is hidden there, the page's own
  heading being right below. `current="location"` makes it a path inside a
  page (the pool's concept map): the last item is `aria-current="location"`
  and stays beside `‹ Parent` on a phone, as no heading names it. The rule:
  1. A page below a top-level section wears a trail; a top-level page (a
     sidebar destination: Activities, Courses, Question pools, Poll,
     Administration; the student's Courses, Grades, Drill) wears none.
  2. The trail is STRUCTURAL, not the browsing history: its root is the
     sidebar section the page belongs to (`SECTION_ROOTS` in `Trail.tsx`, the
     list the sidebar reads its labels from: Courses for course, classroom,
     evaluation, project, results and group pages; Question pools for pools,
     categories and questions), then each ancestor down to the page itself.
     Staff: `Courses › PRG1 › PRG1-2026 › Quiz 3 › Results`, `Question pools
     › Pointeurs › Categories`. Student: `Courses › PRG1-2026 › Project`.
     Two pages bend it because the way back they offered is a flow, not a
     place: the question editor opened from an evaluation, a template, the
     grading screen or the evaluation preview wears THAT page's own trail
     then the question (`Courses › PRG1 › PRG1-2026 › Quiz 3 › Grading ›
     question`, `… › Quiz 3 › Preview › question`), and a group set opened
     from a project puts the project in place of Groups.
  3. Names are what the page already loads (the classroom query is shared by
     every classroom screen, `classroomKey`). A course is its CODE (short:
     `PRG1`), a classroom its name, an evaluation its title. An ancestor not
     yet loaded is left out, never fetched crumb by crumb; the hooks of
     `Trail.tsx` (`useClassroomCrumbs`, `useEvaluationCrumbs`,
     `useTemplateCrumbs`) return what is known, a page appends its own.
  4. No crumb leads to a page the reader may not open: a student's trail
     holds student routes only, and a teacher in the student view gets it.
  The journal reader keeps its compact header: the same trail, in a wrapper
  of the eyebrow's own 13 px `fg-muted`, above the tabs. The evaluation
  preview pages keep their "Back to the evaluation" button: a preview is not
  a page of the app's tree.
- EditableTitle: a page title renamed where it is written — the evaluation,
  the template, the classroom, the course. A real button at the `h1`'s own
  type, a `PenLine` in `fg-faint` fading in on hover and focus, swapped on a
  click (or F2) for an input of the same size with the whole title selected.
  Enter or blur saves, Escape cancels, a blank title reverts; the title being
  saved stays on screen until the refetch lands. Its accessible name says the
  action AND the name ("Rename course “Programmation C”"), since it is the
  whole text of the heading. Never the accent: it is not the page's primary.
- Logo: the product's wordmark (`src/assets/quiz.svg`), four speech bubbles
  spelling Q U I Z, inlined from the file as `role="img"` named "Quiz". It
  is the file, not retyped JSX: the same mark is delivered elsewhere, and a
  retyped copy is a second version to keep in step. Each bubble is a group
  of the file, so under the pointer the four of them dance for fun (the Q
  pecks, the U bounces, the i and the z squabble; 1.6 s rounds, ending on
  the rest pose) — a decoration allowed outside the motion rules
  above, and off under `prefers-reduced-motion`. On a festive day the
  frame's logo wears an accessory (Festive touches, above). Its four colours are its own and live outside the
  token scale — nothing else on a screen may use them. `className` carries
  the WIDTH and the height follows, because it is a drawn word and is sized
  like a word: 100 % of the sidebar (about 200 px), 112 px in the phone top
  bar and in the drawer (the folded sidebar shows the Q bubble alone, the
  favicon's file, 28 px: the wordmark at 40 px is four dots), 220 px on
  the signed-out page, where it IS the `h1`, with no 28 px title under it
  — it would say "Quiz" a second time.
- Alert: hairline + soft tone fill, an icon, a title and one paragraph. Its
  `action` slot holds one button, beside the text from `sm` up and on a line
  of its own below it: a long label inline squeezes the body to one word per
  line on a phone. Nothing goes in an Alert body that belongs in `action`.
- QueryError: the standard failed-query alert (`Alert tone="danger"` +
  `apiErrorMessage` + a secondary Retry). Every query error state uses it, so
  a failure reads the same everywhere and there is one place to change it.
  Queries retry once and never on a 4xx (`main.tsx`), so the error state
  arrives in about a second: three retries read as a hang, not as a failure.
- FormError: QueryError's counterpart for a WRITE that failed, said where
  the reader acted — nothing while the mutation's `error` is null, otherwise
  the server's message or the fallback. Without a title it is one 13 px
  `danger` line, the shape a dialog puts under its fields (`FormDialog`'s
  `error` slot); with a `title` it is a danger `Alert`, the shape a step, a
  sheet or a page uses, where a bare red line would be lost. It lives beside
  QueryError (`queryError.tsx`), because `ui/` never imports the HTTP client.
- Field: label 13 px 500 above, a pill (`rounded-control`), `line-strong` border, accent
  ring on focus. The `<label>` covers the text only and points at the control
  through `htmlFor`; the help "?" is its sibling, never inside it, or that
  button becomes the labelled control and the input loses its name. One scale with the buttons (`controlSize`, ADR-094): `sm` 28 px for a
  control inside a table row, `md` 34 px everywhere else, `lg` 40 px
  (`inputSize` carries the height, the side padding and the text size). A
  textarea is `textareaClass` and anything else that holds content `areaClass`:
  the same chrome as a soft square (10 px, `rounded-field`), 8 px of vertical
  padding for a textarea, the relaxed line height, and its rows for a height.
  `SearchInput` is a field with a leading icon and `Select` shares the chrome,
  so a search box, a select and a field in one toolbar are one height and one
  shape. `inputClass`, `inputSize`,
  `textareaClass` and the label row are written once, in `@quiz/ui`, and
  `ui/controls.tsx` re-exports them: a field in a question editor IS the
  field of every other form of the app, not a copy that may drift.
  Width is a prop, never a class beside `inputClass`: Tailwind settles two
  width or height utilities on one element by their order in the generated
  stylesheet, not by the order they were written in.
- Points (`PointsInput`, `PointsPill` in `ui/PointsInput.tsx`): the points
  and their maximum are one pill, "3 / 4": the input right-aligned and
  tabular, then the suffix in `fg-muted`, unselectable — `/ 4`, a penalty
  `/ −3` (a real minus sign), a bonus `/ +1`. `w-28` by 34 px (`md`, in a
  table row too: it is the one thing of the row the teacher writes), 14 px
  side padding. The pill is the chrome: `line-strong` border, `fg-faint` on
  hover, accent border and `accent/20` ring through `focus-within`, `danger`
  when out of range; the input inside draws none. A screen reader hears the
  range as the input's description ("points out of 4"), never the suffix.
  Where the points cannot be written, the same figures as text.
- Help of a whole page (`PageHeader`'s `help`, `PageHelpButton`): a round
  34 px button outlined like a secondary one, in the header's action row,
  after the page's actions and before the overflow "…" — never beside the
  h1. "?" and "…" stay together. The title is renamed in place, carries
  badges and wraps, so a "?" riding it would move; the action row does not.
  Under `lg` the header is a two-column grid: the title block on the left,
  "?" and "…" at its top right, the other actions on a row of their own
  under both — so once the primary has left for the FAB, the "?" never
  stands alone on a line under the description. From `lg`, one action row.
  On a phone held in the hand ("Touch") it is `hidden`, as the help
  assistant is gone (ADR-080 §7, amendment of 2026-11-24); the fields' "?"
  stay, and the header keeps the layout the width gives it.
- Help "?" (`HelpIcon`): **16 px**, `fg-faint` at rest, accent on hover, the
  same beside a 16 px section heading, a dialog title and a 13 px field
  label — it is a mark next to a word, not an action of its own, and one size
  is what makes it read as the same mark everywhere. It is placed by the
  component and never by the call site, which only says WHICH topic. Its rows
  are `flex … items-center`, and `items-center` centers it on the LINE BOX,
  whose middle sits above the middle of the letters (the box carries the
  descender space and the leading): the icon is therefore pushed back down by
  `0.0625em`, onto the letters, between the cap-height middle and the
  x-height middle. In `em` because the error it corrects is a fraction of the
  font size, so one value holds at 13 px and at 28 px.
- The help drawer it opens (`help.tsx`): 340 px on the right, the whole width
  under `sm` — beside a 340 px drawer, a phone kept a strip of page nobody
  could read.
- ToggleChip: a value you switch on, as a pill — `border-line-strong` on
  `surface` in `fg-muted` at rest, `accent-soft` on an `accent` border in
  `accent` when pressed, 28 px tall by default (a `size` of the control
  scale, ADR-094), 13 px, an optional leading icon.
  Containers lay them out with `flex flex-wrap gap-2`. Not a column of
  checkboxes, which is the shape of independent SETTINGS: the filter sheet
  holds SETS — the type of a question, a difficulty, a concept — the reader wants
  to see what is on at a glance, and two-word labels beside small boxes
  collide the moment the sheet is narrower than the longest of them. It is
  a real `aria-pressed` button, so the state and the label are never
  separated; `pressed` left undefined drops `aria-pressed` for the one pill
  in a row that is an action and not a value ("Show all (37)").
  `tone="neutral"` is the same pill pressed as a solid `fg` fill with
  `surface` text (the progress strip's "done" segment): for a screen whose
  one accent is spoken for — the player's
  answer tools (Leave unanswered, Clear), which must read as buttons and
  as on/off without ever out-shouting Next. The review flag is
  not one of them: it belongs to the question, not to the answer, and is an
  `IconButton` with `aria-pressed` floated in the card's top-right corner,
  filled in `fg` when on (the favourite star's recipe).
- Segmented: `surface-3` pill track; the selected option is raised to
  `surface` by a thumb that slides under it (~200 ms `ease-out-emphasized`,
  none under `prefers-reduced-motion`; measured from the selected label, the
  native radios unchanged). `md` (34 px, the height of the field beside it)
  by default; `sm` when every neighbour is 28 px (table rows, dense
  popovers, editor toolbars, the drill's scale below, the header); a
  toolbar never mixes `sm` and `md` controls (ADR-094). Icon buttons are discs, not
  form controls, and stay outside the scale.
  Segmented is ONE choice out of a set small enough to show whole — two or
  three normally, five at most and only with one-word labels (the pool
  toolbar's "Group by"); ToggleChip is any number out of many. One
  exception: the drill's "How sure are you?" scale (ADR-085), five short
  levels of one scale ("Fairly sure" is the longest), `sm`, which fits
  390 px in both languages and scrolls inside its row below that. Its
  value starts EMPTY (no pill selected) and a digit pressed again clears
  it: an optional statement must not have a default.
  Do not use one for the other's job, and do not reach for a `Select` just
  because there are four options: a select hides the set until it is opened,
  which is the wrong trade for a control the reader sets once and then reads.
  When the labels are too long for a track at 390 px, the set is a vertical
  list of bordered `RadioRow`s in a `fieldset` (an `sr-only` legend, the
  visible caption beside it, as in `concepts/dialogs.tsx`), each row a decorative icon
  (`fg-muted`, no colour per choice), a label and its one-line description
  (an exam's "Allowed devices", `evaluation/AllowedDevices.tsx`).
  A track with no visible caption takes `label`, which becomes the
  `aria-label` of the radiogroup — two anonymous pill rows side by side are
  indistinguishable to a screen reader; one with a caption points at it with
  `labelledBy`. `size="sm"` (24 px chips) is for a dense toolbar; `wrap`
  lets the chips fall on a second row, and the track then takes the card
  radius, since a pill two rows tall is a lens. One component, in
  `@quiz/ui`, for the app and the question editors alike.
- ViewSwitch: the icon-only `Segmented` between pictures of one list (cards, list, schedule, map, tree), at the list's top right.
- Switch: `success` when on (a state, not an action, so not the accent),
  `line-strong` when off.
- Tabs: text tabs with a 2 px ink (`fg`) underline, counts in `fg-faint`; red
  stays for actions. When the strip is wider than the screen it scrolls, the
  hidden side is faded out over 36 px (a mask, so it works on either theme)
  and the tabs snap: a fourth tab must never simply stop at the screen edge.
- Row grip: the handle that reorders a list of rows (the evaluation's items,
  an mcq's choices), at the LEFT of the row, `GripVertical` in `fg-faint` on a
  28 px round hover target. It is a real `<button>` carrying the @dnd-kit
  listeners, which is the whole point: the keyboard sensor reorders through
  that same affordance (focus, Space, arrows, Space), so there is no ↑ / ↓
  pair beside it — two controls for one gesture means one of them is lying. Pointer sensor at 4 px of slop so a
  click in the row is still a click, and `restrictToVerticalAxis`.
- Milestone separator: the evaluation's `milestone` boolean, drawn as a BAND
  across the list under the row it belongs to — `surface-2`, a dashed
  `line-strong` hairline, a `Flag` and the word in 11 px uppercase
  `fg-muted`, an × at the end. Not red: the one accent on that screen is
  "Add questions", and a rule in brand red running across a list wins the
  squint test against it. The way to make one is a "+" pill revealed in the
  GAP it would fill (row hover, its own focus, or always under a coarse
  pointer), because a section break is a thing you put BETWEEN two rows, not
  a property you tick on one.
- Text band (ADR-084): the text before an item, the same recessed band but
  ABOVE the row it precedes — `BookOpen` and the eyebrow "Text before the
  question" in 11 px uppercase `fg-muted`, then, folded, the text's title
  (its first heading, semibold) and its first paragraph in 13 px `fg`, two
  lines at most and never its code. The whole band but its pencil and its ×
  is ONE button with `aria-expanded` and a faint chevron at its end that
  turns over, like a `Disclosure`: open, the text follows under it as the
  student reads it (`MarkdownView` in a card), and a click on that text
  folds it back unless it selected words or hit a link. Folded by default,
  never remembered.
- Settings row: label and the description of the current choice on the left,
  the control on the right. The row wraps rather than squeezing — the text
  keeps a 14 rem floor, so a segmented control or a select drops to its own
  line on a phone while a switch stays on the label's line at any width.
- Tabs keep the selected tab in sight: a strip wider than a phone scrolls
  itself (never the page) to the selected tab, so a route that opens on a
  fourth tab shows it.
- Sheet: right drawer, 560 px, for every form longer than three fields.
  Under `lg` the same `Sheet` is a BOTTOM sheet: full width, rising
  from the bottom edge (`sheet-up`, 48 px with the panel easing), as tall as
  its content up to the window less 2.5 rem of the page behind it, the top
  corners `rounded-sheet`, a hairline on top, `shadow-overlay`, and the iOS
  home-indicator inset kept clear under its footer. Header and footer stay
  put and the body scrolls, as in the drawer; Escape, the X, the focus trap
  and "never the backdrop" are unchanged. No drag handle: the sheet does not
  close by a swipe, and a handle would promise one. The primitive decides —
  no screen chooses its direction.
  Dialog: centered, ≤ 480 px, for confirmations and one-field forms.
  A sheet never opens another sheet; a dialog may open over a sheet.
  A sheet may dock ONE reading pane on its left edge (`Sheet aside`), part
  of the same dialog — same focus trap, same Escape — never a second layer:
  the question picker shows there the question last clicked, as a student
  reads it. The drawer keeps its width and the pane (480 px, 640 px from
  `2xl`) takes the blurred page beside it, so it exists only from 1280 px
  (`ASIDE_MIN_WIDTH`); narrower, the caller shows the same content in place
  of the sheet's body, with a Back button. No empty pane: it appears on the
  first look.
  One exception, `size="xl" scroll`: a READING dialog, 920 px, whose body
  scrolls under a title and a footer that stay put. It is not a form — it is
  a document the reader walks through, today the whole of one student's
  answers opened from the live grid — and the footer is how they walk to the
  next one, so it must not sit at the bottom of a hundred lines of code.
  The Safe Exam Browser launch of an exam (`SebLaunchModal`) is the second
  reader: its steps and an exam's conditions, which can run to twenty lines.
  From `lg` the steps hold a left column that stays put (`sticky`) while the
  conditions scroll beside them, so a laptop screen 640 px tall shows the steps,
  the conditions' start and the download without a scroll; narrower, the
  steps come first and the conditions follow under their heading. Without
  conditions (a workspace's file) it stays a 520 px dialog.
- FormDialog (`ui/forms.tsx`): the short form in a dialog — one to three
  fields, Cancel (`common.cancel`, always) and ONE submit button whose label
  is the verb ("Create course", "Save"), spinner while `submitting`, disabled
  until `canSubmit`, and the failure under the fields.
  It deliberately has no `size`: a fourth field is
  the sign the form belongs in a `Sheet`, never a reason to widen the
  dialog. One field is wider than the others, the inline calendar
  (`InstantField`): `wide` (760 px) lays its month beside its time as on a
  page, and is for that field only (`InstantDialog`, a dated checkpoint, a
  group set's opening); on a phone the two stack. `dense` (12 px between
  rows instead of 16) is for a body that is a single row.
- Menu: overflow for tertiary actions; destructive items last, separated. A
  list longer than the room left under (or above) its trigger scrolls inside
  the panel, capped at the viewport (a set's thirty groups to move a
  student into). It closes on a page scroll, but not on the scroll its own opening click causes
  (200 ms of grace) nor on one inside the panel. Its panel stacks ABOVE the
  dialog layer (`Z.popover` > `Z.modal`), because menus open from inside
  sheets, dialogs and the mobile drawer. An item may carry a `description`,
  a second 12 px muted line, when the label alone loses what the action does.
  An item's `disabled` describes the state when the menu was opened, never a
  busy state: picking an item closes the menu, so a pending flag there is
  invisible. A toast reports the progress instead.
- Actions: the actions of ONE record — a course, a pool, a table row — drawn
  as the shape their NUMBER deserves: one or two icon buttons side by side,
  the `Menu` from three on. The call site hands over the list and never picks
  the shape, which is what makes "a row of three or more icon buttons is a
  menu" true by construction instead of true by review; it also means the
  same list drawn on a card and in a table row cannot come out as two
  different things. An item that cannot be a button — no icon, or an `href`
  or a `description`, which are rows of text — sends the whole list to the
  menu, and so does `menu`, for a list whose length varies with the state and
  would otherwise flicker between two shapes under the reader's pointer.
- Popover: a small floating card hung on a trigger — a colleague's name and
  address behind their disc, the list behind a "+2". Built from the same two
  pieces as `Menu` (`menuPosition`, `useLayer`), so it closes on the same four
  things (outside click, Escape, page scroll, resize) and its panel wears the
  same chrome: `menu` radius, hairline, popover shadow, `Z.popover`, 12 px of
  padding, 14 rem wide at least and 20 at most. It is a `dialog` and not a
  `menu` — what it holds is a card one may act IN, which arrows do not walk.
  Two ways in: `click` for what a reader goes looking for, `hover` (150 ms in,
  150 ms of grace out, so the pointer can travel the 6 px gap) for what a
  pointer brushes past. A hover popover is still clickable, because a touch
  screen has no hover at all. A bare label is a `Tip`, not this.
- Period on an inline calendar (`PeriodField`, `ui/period.tsx`, on the
  `MonthGrid` of `ui/monthGrid.tsx`): the evaluation's Schedule card
  (ADR-086, amendment 2026-12-12), a survey's dates, and a project's start
  and deadline on the new project page and in a draft's publication block
  (amendment 2026-12-17). The month is always shown, never in a popover,
  because the dates ARE that block's content, not a detail behind a
  trigger: the grid on the left (at most `max-w-sm`), the two ends beside it,
  stacked under it once the card is narrower than the two side by side.
  Each end is a day button in the field's pill chrome, then its time; the
  end the calendar sets wears an ink (`fg`) ring outside its border, never
  the accent, so a missing end keeps its danger border AND the marker. The
  ends' days are the accent fill, the days between `accent-soft`, today
  underlined. A day is 36 px tall, 44 px under a coarse pointer, as is the
  day button. A time is two native selects, the hours (in the account's
  format) then the minutes every five, 00 to 55: a choice in steps reads
  faster than a typed time and cannot be half-typed; a stored minute off
  the step is one more option, shown as it is. Every pick is a whole value
  the caller writes at once. One instant without a window around it (a
  manual project's deadline) is `InstantField`: the same grid and the same
  end row, one end, every click setting it, no end to choose so no ink ring
  and no "Click the day for" line. Every other date the staff pick is on
  the same calendar (amendment 2026-12-17b); only a journal page's
  `visible_from`, front-matter text that keeps its offset, stays a native
  field. A LIVE value (a published project's deadline, a repository's own)
  is never written on a click: it reads as a date with **Change** (secondary
  sm) beside it, which opens `InstantDialog`, and nothing is sent before its
  **Apply**, which waits for a value other than the one it opened on; a
  confirmation it needs (a reopen) comes after Apply (`DeadlineChange`). A
  day is never disabled on the grid: a day gone by, or one past a bound, is
  a refusal in words under the field. The
  Schedule card's "What students get" block and its window warning are a planning
  aid: shown only while the configuration is editable; a locked card shows
  its stored values disabled and nothing computed, the live dashboard being
  the truth once students sit it.
- Combobox (`ui/combobox.tsx`): a text field with a list under it — the concept
  field, the teacher picker, the pool search's `tag:` / `type:` completions.
  `useCombobox` holds the ARIA combobox with virtual focus: `role="combobox"`,
  `aria-expanded`, `aria-activedescendant` naming the highlighted option, the
  caret never leaving the input; ArrowUp/ArrowDown wrap through
  `listboxIndex`, Home/End stay the caret's, Enter picks a highlighted row
  and otherwise belongs to the field (a form submits, a concept is added),
  Escape closes. Two kinds, because they open for different reasons. A
  **picker** follows the focus: focus or an arrow opens it, its loading and
  empty rows show, and it outlives the blur by 120 ms so a click on a row
  lands. A **completion** list (`completion`) follows the text: it shows only
  while there is something to complete, the focus and the arrows do not
  bring back a dismissed one, the blur closes it at once, and Escape stops
  there rather than reaching the page. `ComboboxList` is the panel: `menu`
  radius, hairline, popover shadow, `Z.popover` (it opens inside sheets),
  4 px under the field, as wide as the field unless placed otherwise, capped
  at 288 px — eight 14 px rows, the completion list's limit, fit without a
  scrollbar. `ComboboxOption` is the row, in the shape of the command
  palette's and the sidebar's: 14 px, `field` radius, the highlighted row the
  `accent-soft` chip in semibold `accent`, the others `fg-muted` with a
  `surface-2` hover; `mousemove` (never `mouseenter`) moves the highlight.
  What a pick does — close, stay open for another concept — is the call site's.
- Toast: bottom-right, above the phone's bottom bar when it is up
  (`--bottom-nav-h`), the floating action button (`--fab-h`) and a docked
  tool (`--tool-dock-h`); on a low screen, top-right with the `top` corner's
  toasts ("Low screens"). `surface` + hairline + overlay shadow. Tones
  `success` / `error` / `warning`, plus `progress` (a neutral spinner) for
  "this has started", which is the only report an action taken from a menu
  can get. A failed mutation reports through `useErrorToast()` (`notify.tsx`):
  `onError: toastError("error.save")` — the server's message or the
  translated fallback key, always in the `error` tone, so no call site can
  pick another one. A toast may carry ONE action (`toast(message, tone, {
  action, key })`): a 13 px semibold `fg` text button before the dismiss
  cross — never the accent, the screen's red is elsewhere —, which runs and
  dismisses the toast. Today it is Undo after a group set's move (ADR-070
  §6), for the toast's 6 s; `key` makes a toast replace the one standing
  with the same key, so only the latest move offers Undo.
  The one exception to the corner is the exam player's integrity notice
  (`attempt/integrity.ts`, F-EVAL-13): `corner: "top"` puts it top right,
  0.5 rem under the page's top bar (`--banner-h` + `--bar-h`, which
  `PlayerShell` publishes on the document, 0 elsewhere), in the `info` tone
  (the `info` icon, nothing else colored). It informs, it never warns: the
  bottom-right corner is the player's footer and its Hand in, which a notice
  arriving as the student comes back must not cover. Each corner holds five
  toasts at most, counted apart.
- Group board (`group/GroupBoard.tsx`): a group set's students in
  no group and its groups, as the categorize board draws its tray and
  columns (`ColumnFrame`'s hairline card, the chip of a categorize card,
  `info` for the selected student and the "Move here" buttons, `info-soft`
  under a drag). "No group" is a 16 rem column that stays in sight from
  `lg` (sticky under the banner, its own list scrolling past the screen);
  the groups wrap in a 13 rem grid (`items-start`: a pair is not stretched
  to the tallest group of its row), so a class of a hundred is some thirty
  cards and no horizontal scroll. Each student has a "Move to…" menu, the
  keyboard's and the phone's way, beside the drag. A group above the set's
  maximum shows its count in `warning` and a `TriangleAlert`: a warning,
  never a refusal. A student who has not signed in carries a faint
  `CircleDashed`. Read-only (an archived classroom): plain chips, no menu.
- Empty state: icon in a `surface-2` circle, title, one line, one action.
  One exception, the Courses home: a text line under the one action — muted
  `text-sm`, a `textLink`, never a button (when: ADR-105 §5).
- PageSkeleton: the loading state of a whole page, in ONE shape — a 32 px
  title bar, optionally the 36 px tabs/toolbar row under it, then a 256 px
  block, optionally under a 96 px summary strip for a page that opens on
  figures (results, the student's feedback); 24 px between the rows, the
  header-to-body gap above. The widths mean nothing and are the same on every
  page: a skeleton says "a page is coming", and proportions guessed page by
  page say nothing more. The skeletons that DO mirror their
  content keep their own shape — the pool's table and cards
  (`QuestionTableSkeleton`, `QuestionCardsSkeleton`), the grading list
  (`ListSkeleton`) and the projection's stage — because there the rows are
  the promise.
- Notification bell (`src/notifications/NotificationBell.tsx`): the account's
  own inbox, beside the account row in the sidebar and beside the avatar in
  the phone top bar — the two things that are about the PERSON and not about
  the page. Its panel is NOT a `Menu`: the rows are sentences carrying a
  `RelativeTime` and a read mark, which a `MenuItem` cannot hold, so it is
  built from the same two pieces (`menuPosition`, `useLayer`) as a
  `role="dialog"` layer, 352 px wide, capped at 60 dvh and clamped to the
  16 px page gutter — anchored on a trigger 20 px from the right edge of a
  phone, the panel otherwise hangs off the screen. The unread COUNT is the
  one count in the product that wears the accent FILL rather than being plain
  text: it sits on an icon, where there is no room for a word, and it is the
  one thing on that row that is new. Capped at "9+". An unread ROW, in
  contrast, is marked by a 6 px accent dot and a semibold sentence, never by
  a tinted row: a column of red-tinted rows would beat the count itself at
  the squint test.
- Pool card and pool icon: a pool is a spine on a shelf, so its ICON is the
  identity — 24 px in a 44 px `surface-2` tile, over a 14 px bold name and
  12 px muted facts. The card is ONE button (the door) with the overflow menu
  beside it, never inside it, and the cards of a row are a flex column each
  so the "Updated …" strip lands at the same height on all of them. The icon
  is a NAME stored on the pool — lucide's, or one of the languages, tools
  and engineering glyphs lucide lacks, drawn on its grid in
  `src/pool/customIcons.ts` (`src/pool/poolIcons.ts` holds the curated
  shelf, about 120 icons in twelve domain groups) — and drawn by
  `PoolIcon.tsx`, which takes two paths: a STATIC map for the curated names,
  because those are the ones on every card and they must be there in the
  first frame, and lucide's `DynamicIcon`, loaded lazily, for a pool wearing
  one of the other 1500. The split is measured, not a preference —
  `DynamicIcon` alone put 250 kB (62 kB gzipped) of lazy-import map inside
  the pools page chunk and rendered nothing until an `import()` resolved,
  where the shelf's real imports cost about 15 kB gzipped and paint at once. Visibility
  is a `Badge`: zinc for `private` and `shared with n`, amber for `public` —
  the one state where a stranger reads your questions is the one worth a
  second glance, and neither may take the accent, which belongs to "New pool".
- Icon picker: one dialog, two steps — the curated shelf, its groups under
  12 px uppercase `fg-faint` headings in a body that scrolls under the title
  and the footer, then the whole lucide catalogue (and the custom icons,
  first, also found by their keywords: `octocat`) behind a search box (`fuzzyFilter`, 120 results drawn,
  scrolled), which is a `lazy()` module of its own so the catalogue is
  downloaded by the teacher who asks for it and by nobody else. Not a second
  window: "more" is the same decision seen wider.
  Picking IS the action, so the dialog has no primary button; the footer only
  changes step. A tile is a value you switch on and wears the `ToggleChip`
  language at rest (a hairline), but its pressed state is an INK ring — `fg`
  border plus a 1 px `fg` ring on `surface-2` — and not the accent: the tile
  draws its icon in the pool's colour, and a red border around a red icon
  says nothing. A tile's label is the RAW lucide name (`flask-conical`),
  untranslated on purpose: it is an identifier, like a SHA or a tag, and in
  the search step it is the very string the reader typed.
- Pool colour: the colour of the ICON, and of nothing else — never
  the card, the name or a page header. Grey is the default and is `null`,
  like the default icon, so a pool nobody coloured keeps the call site's
  `fg-muted` / `fg-faint`. The fifteen others are a closed
  set of NAMES (`PoolColor` in `@quiz/contracts`), each a `--pool-<name>`
  token swapped under `html.dark`, never a stored hex, and set INLINE
  (`color: var(--pool-teal)`) — it then wins over the call site's grey ink
  without a class map for Tailwind to find. Decoration only
  (N-A11Y-03): the name and the icon stay the identifiers. The colours come
  first in the icon picker, as a row of round swatches — native radios, so
  the arrow keys walk the row and Tab leaves it in one step, each named in
  both languages — and every tile previews its icon in the colour being
  chosen; no second button appears. The
  chosen swatch is ringed in ink with a 2 px `surface` offset, and the
  focused one outlined in ink too, for the same reason as the tile. The
  colour is set in the form like the icon: a swatch changes it at once, so a
  colour alone is picked and saved without touching the icon. Held to 3:1 (a graphic object) on `surface` and on
  `surface-2`, the card's icon well. The values are hand-picked, not a
  palette's one shade: at 20 px the stock 600/700 shades gave near-twins
  (amber and yellow both brown, violet and purple at a CIE94 ΔE of 3), so each
  neighbour is pulled apart in hue AND lightness — no two colours closer than
  ΔE94 9.7 in light, 9.0 in dark — the yellow is a saturated gold that still
  holds 3:1, and the three blues step down in lightness (sky, blue, indigo):

  | Colour | Light | on `surface` / `surface-2` | Dark | on `surface` / `surface-2` |
  | --- | --- | --- | --- | --- |
  | red | `#d42424` | 5.15 / 4.57 | `#f87171` | 6.29 / 5.75 |
  | orange | `#e05a00` | 3.73 / 3.31 | `#fb923c` | 7.68 / 7.02 |
  | amber | `#b87000` | 3.92 / 3.48 | `#f5b000` | 9.19 / 8.40 |
  | yellow | `#9e8800` | 3.51 / 3.12 | `#ede04a` | 12.72 / 11.63 |
  | lime | `#5a8c00` | 4.05 / 3.59 | `#a3e635` | 11.53 / 10.54 |
  | green | `#1f8a3a` | 4.42 / 3.92 | `#5ccf5c` | 8.72 / 7.97 |
  | emerald | `#00876a` | 4.49 / 3.98 | `#34d399` | 9.05 / 8.27 |
  | teal | `#00868e` | 4.37 / 3.88 | `#2dd4bf` | 9.34 / 8.54 |
  | cyan | `#0086b3` | 4.15 / 3.68 | `#22d3ee` | 9.62 / 8.80 |
  | sky | `#2f7fe6` | 3.96 / 3.51 | `#38bdf8` | 8.12 / 7.42 |
  | blue | `#2244cc` | 7.59 / 6.73 | `#5b8dfa` | 5.49 / 5.02 |
  | indigo | `#3f2a9e` | 10.31 / 9.14 | `#8f7cf0` | 5.22 / 4.78 |
  | violet | `#8a3ce6` | 5.43 / 4.81 | `#c490f0` | 7.12 / 6.51 |
  | purple | `#b0209e` | 5.92 / 5.25 | `#e070d8` | 6.19 / 5.66 |
  | pink | `#e0306e` | 4.36 / 3.86 | `#f472b6` | 6.57 / 6.00 |
- Kbd: a key cap for the places that teach a shortcut — 6 px radius, hairline,
  `surface-2`, 11 px / 500 in `fg-muted`, 6 px horizontal padding. `font-sans`,
  not mono: the mono face is reserved for SHAs, repository names and what a
  student copies, and a key is a picture, not a string.
- Command palette: Ctrl/⌘+K, 620 px, anchored at 12 vh instead of centered.
  Top-anchored because the list grows downward — a centered panel moves its
  first row every time the query changes — and because 12 vh keeps it clear of
  the mobile keyboard. It is a navigation layer, so it closes on the backdrop
  too: it holds nothing the reader wrote beyond a query they retype in a
  second. The search row carries no field chrome (no border, no ring): the
  whole 52 px top band is the field, and a second border inside a bordered
  panel is noise. The active row is the screen's single accent use, the same
  `accent-soft` chip a selected sidebar item wears, so the squint test shows
  exactly what Enter will run. Virtual focus: the focus never leaves the
  input, the rows are out of the Tab order, and `aria-activedescendant` on the
  input carries the selection. The list is capped at **60 dvh** and scrolls
  past it — `dvh` and not `vh`, because a soft keyboard shrinks the dynamic
  viewport and a cap read from the static one leaves the last rows under the
  keyboard; 60 keeps the 12 vh anchor, the search band and the footer on
  screen at any height. Like every other `Z.modal` layer it locks the page
  scroll: a panel anchored at 12 dvh of a viewport moving under it is not
  anchored to anything.

- Countdown: the time left on a deadline the **server** owns. `now` is a
  prop, never `Date.now()`, so two countdowns on a screen agree and both
  follow `useServerClock`. Tabular digits, `warning` under the evaluation's
  threshold, `danger` under a minute whatever that threshold says, `0:00` and
  never a negative. The phase is also announced once, when it is crossed,
  through a polite live region: the colour change alone reaches neither a
  screen reader nor a red-green reader. On a live screen use
  `ClockCountdown`: it takes a stable `clock` function (the server's) instead
  of `now` and ticks by itself on the one shared timer of `useNow`, so the
  tick re-renders the digits and not the question or the grid around them.
  Never tick a page to feed a countdown.
- Ring: SVG progress ring for the lobby's "present / enrolled" and the
  dashboard's completion. `fg` and not the accent — on the waiting screen it
  is the only living element, and a red disc would read as an alarm on a page
  whose whole message is "there is nothing to do". `label` names the figure;
  the middle is `aria-hidden`, or the reader hears the numbers twice.
- ProgressSegments: a stepper in the zen player, one circle per question —
  the student's question list. Each circle carries FOUR
  independent facts. Its mark is a SHAPE before it is a tint, so it reads in
  grey and to a colour-blind student: answered is a solid `fg` circle with a
  check in `surface` ink; "left unanswered" a dashed `fg-muted` circle on
  `surface-3` with a dash; nothing yet a hollow `fg-faint` circle (not
  `line-strong`, which misses 3:1 against the canvas in dark mode). A
  flagged question carries a solid `Flag` in `warning` beside its number —
  never thinned out, it is the one mark the student set to find the
  question again. The current question wears an `accent` border and a 4 px
  `accent-soft` halo over whatever its mark is, an accent dot inside when it
  holds nothing yet, and its number in bold accent; a question the
  navigation closed drops to 45 % opacity. The circles are joined edge to
  edge (never under a circle, which a faded one would let show through): a
  1 px `line-strong` hairline, drawn as a solid 2 px `fg` stroke between two
  questions already dealt with (answered or declined), so the path covered
  and its holes read at a glance. The hairline may miss 3:1 in dark mode on
  purpose: it repeats what the circles say and carries nothing of its own.
  It spans the WHOLE width it is given and the questions share it equally,
  with no cap: the strip is a map of the paper, and three questions drawn as
  three stubs at the left edge map nothing. Every circle carries its NUMBER
  under it, quiet (`fg-faint`, 11 px) except the current one, which is the
  accent and bold — a student aims at "question 7" instead of counting.
  Roving tabindex like `Tabs`, because twenty questions must not be twenty
  stops on the way to the answer field; the state is in the accessible
  name, not only in the shape.
  Past a certain count the strip COMPRESSES rather than wrapping,
  measured on the strip's own width (a `ResizeObserver`, never
  the viewport: the same strip is 760 px in the player and 358 px on a
  phone). Under 28 px per question the 20 px circles drop to 10 px dots
  without glyph — the shape stays — and the current one becomes a solid
  accent dot with a 3 px halo (its mark is then only in its name). The
  numbers thin out on their own rule: 22 px or more holds two digits and
  its air, so everything is numbered (about 30 questions over 760 px); from
  14 px, the first, the last, the current and every 5th. A multiple landing
  within two slots of the last one is dropped, so "30" and "32" never
  collide. Under 14 px a dot and its connectors no longer fit (40 questions
  on a phone), and the strip SCROLLS instead: every question is
  back in a full 28 px slot with its glyph and number, the student swipes
  the strip, and it brings the current question to its middle whenever it
  changes — scrolling itself, never the page, and without the smooth motion
  under `prefers-reduced-motion` (nor on the first load). Its hidden sides
  fade like the Tabs strip's (`useScrollFade`). Nothing is lost: the number and the state
  live in each circle's accessible name, which never thins out.
  A text before a question (ADR-084) takes a slot of its own just before
  that question: a hollow `fg-faint` dot HALF the size (10 px, 6 px
  compressed) centred in a question's box, no glyph, no number — the
  questions keep theirs — since reading a text is not recorded. Current,
  it is a solid accent dot with the 3 px halo; closed, 45 %. The connectors
  run edge to edge into it, and for the path covered it reads as the
  question after it: it has no mark of its own. Its accessible name is its
  title (the text's first heading, else "Text") and the question it comes
  before.
- ProgressList: the same question list, standing — the zen player's side
  column from 1024 px of viewport up. A laptop has width to spare and height
  to none, so the list and what the current question is worth move out of
  the bar and from over the question into a
  12rem column left of it (sticky, bounded to the viewport). The column is
  PINNED to the left edge of the frame, for every evaluation, and never
  moves from one question to the next (ADR-066): the question is centered
  in the room right of it — a text question in its 760 px, a wide one
  (below) in the whole room. The frame is the screen up to 1872 px and
  centered past it; the bar spans the frame, so the title lines up with the
  list. Same circles, same four facts, same connector
  (drawn down), same accessible names as the strip; each row adds
  "Question n" in words, so nothing thins out and nothing compresses — a
  long paper scrolls inside the list, which keeps the current row in view.
  A text's row carries its small dot and its title in 12 px instead,
  the caption step: it reads one step quieter than the questions around it.
  Roving on ↑/↓ (the rows stand, and stop at the ends), ←/→ stepping with
  wrap as on the strip, Home and End. Under the list, a hairline,
  then the current question's own line — "Question n · p points" — and
  the move keys (`Alt` + ←/→) in `Kbd`. The flag stays in the card's
  corner, "Leave unanswered" and "Clear" under the question: they act on
  the question and its answer, not on the list. One question, or under
  1024 px, the column is absent and the strip is back in the bar; one
  question with a text before it keeps its list while the text can still
  be opened.
- Wide question (`QuestionTypeClient.wide`, ADR-066): the one exception to
  the 760 px, for a statement that must stay in sight beside a program —
  `code` and `codeimage`. From 1024 px of viewport its column takes the room
  right of the rail, up to 1600 px (`max-w-400`); without a rail, the body
  takes 1600 px, gutters included as for the 760 px. Inside, the player
  decides by its OWN width (a container query):
  from 60rem the statement (2fr) stands beside the editor and its tools
  (3fr), the cases or the picture across the whole width under them;
  narrower — a 1280 px screen, a 12" Chromebook, a tablet, the teacher's
  sheets — the same tree stacks, so Monaco never remounts. A canvas
  (`circuit`, `diagram`) is not wide: it has Expand.
- Pastille (`packages/qt-mcq/src/ui.tsx`): the letter of a choice IS its
  checkbox — a circle, 32 px in the teacher's editor, 40 px under a student's
  finger. A hairline `line-strong` circle on `surface` with a bold `fg-muted`
  letter at rest, `accent` border on hover of the row, an `accent` fill with
  `on-fill` ink when it is ticked, 0.94 on press, 120 ms and none under
  reduced motion. It is a native input, visually hidden inside the `<label>`
  the caller draws (the pill in the editor, the WHOLE row in the player), so
  the roles, the grouping of the radios and the keyboard are the platform's;
  the disc is `aria-hidden`, because in the player the name of the control is
  the text of the choice and not a letter. One target, never a letter plus
  a box labelled "Correct", a word that names nothing a teacher looks for.
- LetteredChoice (`packages/qt-mcq/src/ui.tsx`): a choice behind its letter
  in a CORRECTION — the mcq review and the poll's reveal on a phone — where
  nothing is clicked. A 28 px letter in the state of the grading table's tick
  box (`ChoiceMarkState`, one rule, `choiceMark`): the key's filled
  `success`, a wrong tick's filled `danger` on a `danger-soft` row, a tick
  with no key filled `fg-muted`, the rest the pastille at rest. Like the
  correction projection, the key's letter is green; unlike it, an untouched
  distractor stays at rest — the review is one paper, not the room's. A
  filled letter always has its verdict in words beside it.
- VerdictCell: one cell of the live grid and of the grading list, nine
  states in two families. PROGRESS is drawn in SHAPES, not pictograms
  — `blank` (never opened: a faint 10 px hollow square glyph,
  `line-strong`), `inProgress` (opened, nothing written: the cell itself an
  empty box, a `line-strong` edge and no fill), `answered` (holds an answer:
  the box filled `info-mid`, no icon), `done` (validated in a locking
  navigation: the `info` fill AND a check, because two blues alone would be
  colour alone), `skipped` ("Leave unanswered": `surface-2` with a
  DASHED `fg-faint` edge and a dash — a decision to leave the question, not
  progress through it, so not blue) — and VERDICT, which the grid's
  "Results" switch puts in their place: `correct`, `partial`, `wrong`,
  `pending`. The first three are ONE ramp (`.score-ramp`, #1069): the
  share of the points (`rate`) picks a hue from `danger` to `success`
  through amber (oklch), and the tint deepens with it, from 10 % of the hue
  over `surface` at zero to 40 % at full marks, so the steps differ in
  lightness as well as hue and read in grey; the ink is the same hue at
  55 % into `fg` (measured: 5.4:1 or better in light, 4.8:1 or better in
  dark, at every step). Without a rate each sits at its end (1, 0.5, 0).
  Each still has a shape of its own: full marks a check, zero a cross, a
  partial answer a 2 px bar of its share along the bottom of the cell, in
  its ink over a 25 % track — which also tells it from the plain
  `answered` box. The share is in the accessible name ("· 40 %").
  `pending` keeps its hourglass. So every state is shape or icon, **and**
  tint, **and** word, never a tint alone: a dashboard projected on a
  lecture-hall wall loses half its saturation, and a red-green reader the
  rest. Its height is
  `--cell-h` (28 px by default): the live grid sets it from the row height
  it computes to fit the class on one screen (`--row-h`, 24 to 36 px). `value` holds
  the answer in a glyph or two ("A, C", "NULL", "12 L") beside the icon (or
  alone in the box), and
  INHERITS the state's ink rather than carrying `fg` — that is what keeps it
  readable on the filled `done` blue, where `fg` measured 2.9:1. The
  students' review flags are not on the grid (#1069): the column header is
  `Q3` alone, one line tall, level with Student and Actions; the question's
  type is the header's tooltip. A row never started leaves its question
  cells empty; no legend under the grid, the cells speak for themselves.
- Master and detail (the grading panel): from `lg`, the step header
  (picker, chevrons, progress) sticks to the top on a strip of `canvas`; its
  measured height is the CSS variable `--grading-sticky`, under which the
  compact list column (300 px, scrolling inside itself) and the detail's own
  header stick. The answer itself stays in the page's flow — a wheel over it
  scrolls the page, never a pane — and is at least a window tall, so that
  opening another answer can always bring its top back right under the
  sticky header: the teacher never scrolls to find it, and reads every answer
  from the same spot, at 768 px of height as at 1080. The list keeps the
  current row in view by scrolling itself (never `scrollIntoView`, which
  scrolls the page too). The current row is the sidebar's: `accent-soft`
  with its name in `accent`. Anything above the answer that could vanish
  keeps its place instead (the batch banner says "nothing left" rather than
  disappearing). Below `lg` the list becomes a `Select` above the answer and
  the same alignment happens under the phone's top bar.
- Master and detail (the pool, browse to choose): a click on a question row
  or card shows the question as a student reads it (`QuestionPreview`, the
  picker's reading pane too, one request and one cache entry) in an in-page
  pane, never a `Sheet` — the list stays live beside it. Look and edit are
  two gestures (`pool/useQuestionBrowse.ts`). A click and P look; ↑/↓/Home/End
  walk the rows in the order they are DRAWN (sections included), stop at the
  last loaded one (`listboxIndex` with `wrap: false`) and, where the pane can
  dock, show the row they reach — opening the pane if it was closed, since
  browsing with the arrows is the point; on a narrow window they only move,
  and P is the keyboard's way in (`aria-keyshortcuts`, and in the shortcut
  strip). Enter, a double-click and the pencil edit, in the same tab; Space
  and the row's star toggle the caller's favourite (F-POOL-10) — an outline
  `IconButton` with `aria-pressed`, filled in `fg` when starred, never in
  accent or warning: a favourite is a personal mark, not the screen's one red
  thing nor a state that needs attention, and a column of amber stars would
  outshout the draft badges; Escape (handled once, on the
  wrapper of list and pane) and the ✕ close and hand the focus back to the
  row. One row is in the Tab order (roving tabindex), the shown one wears
  `aria-current` and the grading panel's `accent-soft` with its name in
  `accent`; a card is a focusable `listitem`, not a button, since its click
  is not its Enter. The pane is a named `aside` whose heading is a polite
  live region: walking the list announces the name, not the body. From
  `ASIDE_MIN_WIDTH` the pane (30 rem, `surface-2`, hairline, `card` radius,
  sticky and scrolling on its own) docks right, and the page widens past the
  shell's cap by exactly the pane and its gap, computed from `PAGE_COLUMN`
  (`ui/page.tsx`, the one source of the cap and gutter the shell uses too).
  The widened page keeps the list's left edge and grows right, moving left
  only by what the window lacks, so a clicked row stays under the pointer on
  a very wide screen; there every column stays, and a narrower one gives
  them up by `T`'s priorities — the table measures its own container. Below
  `ASIDE_MIN_WIDTH` the pane replaces the list with a Back button, as in the
  picker; on that width a click waits 300 ms for a second one (not under a
  coarse pointer, which has no double-click), or the double-click would lose
  its row under the pointer. No empty pane: it appears on the first look,
  and which question it shows is screen state, never the URL. The cards
  count their columns on their own container for the same reason as the
  table.
- SyncBadge: whether the student's work is safe — `saved`, `saving`,
  `offline`, `closed` — icon plus word, in a polite live region, since it is
  the answer to "did that save?". The word hides under `sm` where the zen bar
  has no room, and the accessible name keeps it.
- MarkdownView: the ONE renderer of untrusted content a student sees
  (prompts, choices, explanations, comments). Markdown through marked, then
  an explicit DOMPurify allow-list, then KaTeX last so its own markup never
  has to be allow-listed; `asset:<id>` images resolve to `/app/api/assets/`
  and every other `src` is dropped. Its typography lives in the `.md-body`
  block of `style.css` — the one place a stylesheet is unavoidable, because
  the content is HTML the component never sees as React elements. `size="sm"`
  is the dense variant for a table cell or an inspection panel. Headings
  follow 24 / 20 / 16 / 14 (700 for `h1` and `h2`; `h1` at 24 was chosen in the
  product owner's gallery review of 2026-10-10, the title being too close to
  the subtitle and the body at 20), one step down in `size="sm"`; KaTeX
  renders at 1.2em of its text; a task item has no bullet, its box inline
  before the text.
  `markdown.tsx` beside it is a different thing: trusted help text turned into
  React elements, never into HTML.
- RichText: the teacher's editor (decision D11, Tiptap). Markdown in, markdown
  out; the surface renders with the student's own `.md-body`, so the field IS
  the preview. Its toolbar ends with ONE toggle to the markdown source — a
  textarea with the caret-level toolbar of `insert.ts`, `Ctrl+B` / `Ctrl+I`,
  Tab as two spaces — because "Write / Source" as two named panes was the one
  thing a teacher did not understand. An image pasted, dropped or picked goes
  through `uploadImage` and comes back as `![](asset:<id>)`, and a drop lands
  where it was dropped, not at the caret. `toolbar="focus"` folds the toolbar
  INSIDE the field and shows it while the field has the caret: that is what a
  row of a list (an mcq choice) wears, since six permanent toolbars are a wall
  of icons. A block field is 128 px high, sized for a prompt; `rows` asks for
  more, in lines of its text, as a textarea's does — the essay's answer field
  takes 12. MarkdownField around it is a label and the upload adapter — no
  hint line: it named the keys the toolbar above it already shows, on every
  field of a four-field screen.
  An IMAGE in the editor carries its own bar, at its top-right corner while
  the pointer is on it or it is the selection: rotate left, rotate right,
  size, delete. It is the one pill allowed a shadow next to the page flow,
  because it genuinely floats over the picture. Rotation happens in the
  browser (canvas) and is uploaded as a NEW asset, so nothing but
  `asset:<id>` ever reaches the markdown; the SIZE is a percentage of the
  column carried as a query on the reference — `![alt](asset:<id>?w=50)` —
  which `render.ts` turns into an `md-img-50` class for the student (a class,
  never a `style`: the sanitiser admits one and refuses the other). An inline
  field answers `Ctrl+Enter` with a NEW PARAGRAPH, so a choice can hold a
  second line or a fenced block; plain Enter still belongs to the list around
  it.
  A FENCE is written as markdown is written, in either field: a line that is
  nothing but ``` or ```c becomes a code block on Enter, Ctrl+Enter or
  Shift+Enter, and a closing ``` gathers the paragraphs above it into one
  block the moment its third backtick lands — which is what rescues the lines
  a teacher already typed. Inside the block the keys mean code, and the
  shortcut strip says so while the caret is there: Enter is a new line,
  `Ctrl+Enter` leaves the block, Tab indents by two spaces. The block carries
  its LANGUAGE in a small field at its top-right corner — the same placement
  as the picture's toolbar, for the same reason — because the tag of the fence
  is what colours the code and what the student's `render.ts` reads. The colour is the STUDENT's
  tokenizer (`markdown/highlight.ts`, four classes), drawn over the document
  as ProseMirror decorations: the same four token colours the reader gets,
  and not one character of it in the markdown.
  A TABLE is a GFM table in the markdown and a real table in the field: the
  toolbar inserts a 3 × 3 one, and while the caret is inside it a menu — not
  seven more icons in the strip — adds and removes rows and columns. It wears
  the student's own `.md-body` hairlines; the editor adds only what an editing
  surface needs, a cell you can still aim at when it is empty and an
  `accent-soft` tint on a selected run of cells.
  A `{{…}}` HOLE of the cloze type is an OBJECT in the field and not five
  characters: a pill in `accent-soft` on `accent`, 13 px mono, showing the body
  as written with a `▾` in front of a dropdown. Clicking it opens the same
  one-field bar the link address uses; Backspace takes it whole. The cloze
  editor has no textarea: a hole written as text comes back with the
  serializer's escapes in it. Inside a fenced block a hole stays text
  — a code block holds no nodes — and is tinted by the same decoration plugin
  as the keywords, through a fifth token class, `tok-hole`.
- FormulaDialog: the one surface a formula is written on. A LaTeX box (which
  takes the focus — experts type), a MathLive `<math-field>` with its symbol
  palette (novices point), a live KaTeX preview of what the student will see,
  and Inline / Display. It opens from the Σ button, from a click on a formula
  already in the text, and by itself when `$$` on an empty line makes an empty
  one. MathLive is loaded on first open and dressed in the tokens through
  `markdown/formula.css`; its fonts are the KaTeX fonts the page already has.

## The question-type surfaces (`@quiz/ui`)

The editors, players and reviews of the question types live in `qt-*`
packages, which cannot import `apps/web`. What they share with the app is
therefore written in `packages/ui/src/styles.ts` and read by both sides, never
copied: `cx`, `inputClass` / `inputSize` / `textareaClass`, the field
label, `buttonClass`, `Segmented` and `Switch`. The rest of that file is the vocabulary
of the question surfaces, one token per role and never two dialects of it:

| Token | Value | Role |
| --- | --- | --- |
| `label` | 13 px, 500, `fg`, a row | the label of a field, the caption of a group of fields (the app's `FieldLabel` row) |
| `hint` | 13 px, `fg-muted` | the sentence that explains a control or a section of an editor (the app's `SettingRow` description) |
| `caption` | 12 px, `fg-faint` | a quiet aside that only supports its surroundings: the instruction under a player's question, "no answer" in a review, the note beside a field in a dense row |
| `reviewPrompt` | 14 px (13 px through the app's renderer), 500, `fg` | the statement at the head of every review, set apart from the answer under it by its weight; not a cloze's text, which IS its answer |
| `sectionTitle` | 16 px, 700, tight | the title of a card or section (the app's `SectionHeading`) |
| `sectionClass` | column, 8 px | a section of an editor laid out as a plain form |
| `card` | `surface`, hairline, card radius | the cards of the code and circuit editors (`EditorSection`) |

Two layouts use these tokens, on purpose. The mcq, short and cloze editors
are short PLAIN FORMS — a few `sectionClass` sections, a `label` over each —
and the code and circuit editors, whose sections are many and long, are
CARDS (`EditorSection`, `PromptSection`, `AdvancedDisclosure`). The tokens
inside are the same; the layout is the editor's.

Likewise, a review states its score in one of two places. The mcq, short and
cloze reviews end with `ScoreHeader`, a quiet line under an answer that is a
line or two long; the code and circuit reviews open with it as a
`sectionTitle`, runner badges beside it, over a long review. Both go
through `pointsOrDash`: an answer nobody graded reads `—`, never `0`.

## The cloze labels (`qt-cloze`, ADR-138)

Origin: `mockups/cloze-labels.html`. ADR-138 owns the behaviour; the values:

- **Tray**: a recessed panel (`surface-2`, hairline, card radius), `sticky`
  at `--sticky-top` (`style.css`: banners plus the player's bar, the Shell
  adds its phone top bar under `lg`), at most `33dvh` with its own scroll,
  not pinned under 640 px of window height (N-A11Y-04).
- **Label**: 14 px chip, `field` radius, hairline, `select-none`
  `touch-none`, grab cursor; selected, the categorize card's `info` border
  and `info-soft` ring; mono when its group has a gap in a code fence.
- **Gap**: 1.5 px dashed on `surface-2`, solid once filled; the target
  group turns `info` / `info-soft`, the others drop to 40 %; with the key,
  the expected answer in mono `success`.
- **Groups**: one group is neutral (`line-strong`, `surface`, no shape);
  several get a hue AND a shape each, in order of first appearance:

  | Group | Hue | Shape |
  | --- | --- | --- |
  | 1 | `--chart-1` (blue) | disc |
  | 2 | `--chart-2` (orange) | square |
  | 3 | `--chart-7` (violet) | triangle |
  | 4 | `--chart-5` (magenta) | diamond |
  | 5 | `--chart-4` (yellow) | ring |
  | 6 | `--chart-3` (aqua) | star |

  The product's one categorical palette (Projection, the donut), without
  `--chart-6` and `--chart-8`, green and red, the verdict's. A hue only
  tints: border 45 % of it over `line-strong`, fill 9 % over `surface`,
  text `fg`. The 10 px shape is inked with the hue pulled 30 % toward `fg`,
  so the yellow holds 3:1 on the light surface.
- The copy under the pointer during a drag is the one shadow (a floating
  layer).

## The blocks workspace (`qt-blocks`, ADR-103)

The `blocks` question is the one surface drawn by a library we do not
style with Tailwind: Blockly paints its blocks into SVG from a theme object
and parses its block colours itself, so the block hues and the hat's are
VALUES in `packages/qt-blocks/src/blocklyBundle.ts` (`BLOCK_COLOURS`), one
set per colour scheme. Everything else of its theme (workspace, flyout,
grid, scrollbar, insertion marker) is read from the app's tokens on
`<html>` when the workspace is built, and the workspace is rebuilt when
`html.dark` (or `lang`) flips. What a theme cannot say (the flyout's group
labels, its hairline) is CSS on the app's variables, registered by the same
file.

| Role | Light | Dark | Why |
| --- | --- | --- | --- |
| Movement blocks | `#55606f` | `#7d8796` | A cool slate: the plain verbs of the robot, the quietest hue of the three |
| Control blocks | `#a35810` | `#c07a2a` | `warning`'s hue: a loop changes the flow, the way the amber band changes a grade |
| Sensors blocks | `#1268a0` | `#3f8ec4` | `info`'s hue, "a set of possibilities": a sensor's `if` is a fork of two |
| The hat "when the robot starts" | `#726d64` | `#6b665e` | `fg-faint`'s warm gray: the frame of the program, never one of its kinds; white ink holds 5:1 on it |
| Workspace | `surface` | `surface` | The program is the content of the card it sits in |
| Flyout (the palette) | `surface-2` | `surface-2` | A recessed panel, one level below, like every tool tray |
| Grid dots, flyout hairline | `line` | `line` | The separation language |

A block's two shades (`colourSecondary`, `colourTertiary`) are its colour
scaled ×1.25 and ×0.8. The renderer is zelos (rounded, the shape students
know from Scratch); the font is Manrope 600 at 12 px; the flyout's group
labels are the 11 px uppercase caption in `fg-muted`. The accent is NOT a
block colour: on the player's screen it stays the one primary, "Test on
every warehouse".

- The player stacks the workspace (full width, 540 px, the permanent palette
  in three labelled groups, `Blocks | Code` above it and the block count at
  its right) over the **Simulation** card: its title and one-line hint, the
  primary in its header; under them the map with its battery meter and the
  secondary Run here / Step / Reset, and the table of warehouses beside it
  from 40 rem of the card's own width (a container query), under it below.
- The map (`WarehouseMap.tsx`) is monochrome on `surface-2` with `line`
  cells: racks `fg-faint` at 60 % with two shelf lines in `surface-2`, the
  dock a dashed `info` cell on `info-soft` labelled in mono, the robot an
  `fg` rounded square whose `surface` chevron points where it faces, the
  trail `fg-faint` dots at 45 %. `danger` only for a robot that hit
  something. The robot glides 200 ms per move, not at all under reduced
  motion. Cell 44 viewBox units, scaled to the column.
- The table keeps the app's table rules with 8 px side padding (four
  columns in half a card), a 5 px-a-cell thumbnail with a hairline beside
  the name, the verdict a `Verdict` badge, `—` before a run.
- The Code tab is a `lockedBlock` of the generated JavaScript: shown, never
  run (the CSP has no `unsafe-eval`).
- Without Blockly (a chunk that failed, jsdom), every workspace is the same
  `lockedBlock` holding the program as indented text, and a caption says why.
- The teacher's grid over a map is a 32 px button per cell on `surface-2`
  with `line` hairlines, the same glyphs as the map, and a segmented tool
  (Racks / Start / Dock) above it.

## Projection (the poll on a beamer)

One screen of the product is not read at arm's length, and it is the only
place where this file's scale does not apply: `PollProjection` is thrown on a
lecture-hall wall and read from thirty rows back. Six extensions, and
nothing else on it leaves the system.

- **A scale of its own, in `clamp()`.** The question is
  `clamp(30px, 4.6vw, 68px)` at 700 and `-0.03em`, a choice
  `clamp(19px, 2.3vw, 36px)`, its percentage `clamp(20px, 2.4vw, 38px)` in
  mono, the session code `clamp(34px, 4.2vw, 64px)`; the context strip and
  the counts stay at reading size. It is the same 2× jump the rest of the
  product uses, multiplied by the room: the viewport IS the projector, so the
  sizes are measured against it rather than picked from the 12–28 px scale.
  Nothing else in `apps/web` may use a `clamp()` type size, except the
  correction projection and the survey's presentation below, which are the
  same wall, and the kiosk station, read from two metres (below).
  The question's own step is picked from its LENGTH (`questionScale`): a
  one-line question gets the full 68 px, and two longer steps follow, because
  a four-line question at 68 px pushes the last bars off the wall — and
  nothing on this screen may be truncated, since a question is read, not
  summarised. From `sm` up the stage IS the viewport (`h-dvh`, no page
  scroll): the session code and the QR stay on the wall whatever the question
  costs, and only the middle band gives way. The distribution shows at most
  eight rows and counts the rest in one muted line: a free-text tally carries
  up to sixty distinct spellings, and sixty bars is a wall of noise.
- **The bars are `info`, never the accent.** A distribution is data, not an
  action, and HEIG red on a wall reads as "wrong" from the back row while
  nobody is being marked. The calm blue carries no verdict (green, amber and
  red are taken, as on the live grid), and at the reveal it still parts
  clearly from the correct row's `success` and the faded rows' `surface-3`.
  The participant's reveal (`PollJoinReveal`) draws its bars in the same blue.
- **Six choices or more go in TWO columns**, column-major, so A–D are the left
  column and E–H the right one and the letters still read downwards
  (`lg:grid lg:grid-flow-col` over `repeat(⌈n/2⌉, auto)` rows, with
  `grid-auto-columns: minmax(0, 1fr)` — a bare `1fr` floors a column at its
  min-content width and pushes the grid off the wall). Eight bars in one
  column is a list so tall that the fit below has to shrink the whole wall to
  a third to hold it, and the room then reads none of it. Below `lg` the
  window is not a wall and the single column stays.
- **The middle band gives way by SHRINKING, never by scrolling.** The length
  of the prompt is not the whole story — eight choices of two lines clear a
  1280 × 720 projector under a one-line question — so what the band cannot fit
  it draws smaller: `useStageFit` measures the block against the room the
  header and the footer left it and applies one `transform: scale(k)` with
  `transform-origin: top center`, `k ≤ 1` (`fitScale`, `src/poll/fit.ts`,
  recomputed on resize, full screen, question and reveal). It is a transform
  and not a root font size because every size here is a `clamp()` of `vw`/`vh`
  units and a root font size would move none of them; one transform moves the
  question, the bars and the percentages together, in the ratios picked above.
  It never magnifies: a question that fits is drawn exactly as designed. The
  band hides its overflow, so no scrollbar can ever appear on a wall.
- **The block is WIDENED before it is scaled.** Scaling a block laid out at
  the width of the band shrinks it away from both side edges: the wall ends up
  two thirds empty and the text half the size the room can read. So the fit is
  a short search — `layoutWidthFor()` gives the widest layout a candidate
  scale may use without spilling sideways (`availW / k`, capped at four times
  the band), the browser measures what that layout costs in height, and the
  largest candidate whose measured height still fits is the one applied. Four
  measurements, each verified rather than predicted (a block's height steps
  down each time a label stops wrapping, so nothing can be extrapolated), and
  the first candidate is the un-widened fit, which cannot fail — the search's
  worst case is a plain scale. On the 8-choice question of the mock that is
  `k ≈ 0.60` and 18 px of choice text at 1280 × 720, and `k ≈ 0.74` and 27 px
  at 1920 × 1080, against 11 px and 16 px for the same fit without widening.
- **The way in is TOP right, and it is the only thing in that corner.** The
  host, the session code and the QR tile travel together, in the first band of
  the stage, never in the footer. The reason is the toaster: `notify.tsx`
  pins the toast stack to `fixed bottom-4 right-4`, and a "student joined"
  notice arriving mid-lecture would land straight on the code the back rows
  are scanning. The two corners are opposite ones
  and neither has to know about the other. The teacher's controls stay in the
  same top strip, pushed against the tile — the room's eye is on the question,
  not up there.
- **The QR tile does not follow the theme.** White background, `#131211`
  modules, in light and in dark alike, because a camera needs the contrast the
  code was designed with and an inverted QR is one half the phones in the room
  will not read. It is the only element of the product allowed a fixed colour
  pair, and it is a hairline-bordered tile so it still reads as a surface.
- **Dark by default, and only here.** The screen turns `html.dark` on when it
  mounts unless this browser has explicitly stored `light`, and puts the
  theme back when it leaves — without persisting anything: a beamer throws
  light, so a white page is the room's lighting. The toggle in its control
  strip writes a real choice, like every other theme toggle.

The rest is the system as written: the bar track is `surface-2`, the fill is
`accent-soft` on an `accent` hairline, the revealed key is `success` with a
tick AND the word "Correct answer" (never a tint alone — a projector eats half
the saturation), and the rows that are not the key FADE to `fg-faint` rather
than turning red. Nobody in the room is being marked wrong.

Votes hidden, a row keeps the PLACE of its count, its percentage and its bar
track, empty and `invisible`: showing the votes fills the rows in without
moving them apart or re-wrapping a label.

**The donut (an ended mcq, Space).** Once the vote is over and the votes are
shown, the chart button of the control strip (or Space) swaps the bars for one
large ring beside its legend (`poll/PollDonut.tsx`). It is the wall's own
choice — local state, never sent to the phones — and it is not offered while
the room votes: a pie growing live is a race to the biggest slice. Nor for an
mcq that allows several answers: its shares are of the respondents and add up
past 100 %, which the parts of one whole cannot show — bars only. The ring is
`clamp(240px, 42vh, 520px)`, 22 % thick, with the total of the votes in the
hole in the mono figure style.

- **Colour is categorical, by choice, in the served order** — never by rank,
  so a choice keeps its colour: `--chart-1` to `--chart-8` in `style.css`,
  the dataviz reference palette (blue, orange, aqua, yellow, magenta, green,
  violet, red), a light and a dark step each, validated against `canvas` in
  both themes. Past eight choices the rest share `fg-faint`. This is the only
  categorical palette of the product; the `pool-*` hues are tuned for text
  and are too light for a filled mark on the dark surface.
- **Never colour alone.** A choice nobody picked draws no slice, so ANY two
  slots may meet on the ring, and with all pairs in play no eight-hue palette
  clears the colour-blind floor (at seven slices, violet next to blue in
  dark is the measured worst case). So: a 2 px surface gap between slices,
  each slice carries its letter on a `surface` chip (from 5 % up), and the
  legend spells every choice and its percentage.
- **Revealed**, the slices outside the key fade to a quarter and the key's
  legend line turns `success` with a tick, as on the bars.

**The bubble cloud (a brainstorm, ADR-071).** A brainstorm's votes are a cloud
of bubbles (`poll/BubbleCloud.tsx`), packed by `d3-force` in a band of
`min(58vh, 760px)`. A bubble's AREA is its share of the participants, and
together the bubbles cover about 40 % of the band. Each bubble is categorical
by idea — `--chart-1…8`, picked from the idea's key so it keeps its colour —
drawn as a 2 px ring of that colour over a 22 % tint of it, with the label in
`fg` and the count under it in mono. The label is always inside, so the colour
never carries meaning alone. Its size is the largest that fits the inscribed
square and keeps the longest word on one line. The ideas awaiting moderation
are counted on the "Moderate" button in `warning`, not in the accent, which
stays the Live pulse's and End's. The moderation board is NOT on the wall: it
opens in another tab, because a queue of raw text is what the wall must never
show.

## Tables

At most seven visible columns, one dominant identity column, numbers right
aligned and tabular, status as a `Badge`, actions last, `—` for an empty
cell. All of it lives in `T` in `ui/table.tsx`.

Seven columns do not fit every width, and the width that matters is the
TABLE's, never the viewport's: the same pool table is 1120 px wide on a
1440 px screen, 720 px beside the sidebar on a 1024 px one and 704 px on a
768 px tablet with no sidebar at all — the viewport told us nothing in two of
those three. So the wrapper that scrolls the table carries `T.container`
(`@container`) and the columns carry a PRIORITY, measured against it:

| Class | Shown while the container is | Goes |
| --- | --- | --- |
| `T.colLow` | ≥ 64rem (1024 px) | first |
| `T.colMid` | ≥ 56rem (896 px) | second |
| `T.colHigh` | ≥ 42rem (672 px) | last |
| `T.wordFrom` | ≥ 32rem (512 px) | gives a badge its word back |

The thresholds are measured, not picked: 1120 px of content keeps everything,
the pool table clips its actions under about 800 px, and 672 px is
what the tablet width leaves. The identity column, the tick box and the
ACTIONS never carry a priority — they are the row and what you do with it.

Below the last threshold the table still scrolls sideways. The actions cell
then takes `T.stickyEnd` (`sticky right-0` on the row's own fill, hover
included), because a row whose actions are off screen is a row you cannot
act on.

Every table head is `TableHead`, sorting or not (a table that does not sort
leaves out `sort` and `onToggle`: the same labels, no button). A sortable
table sorts by its column labels, through one motif. A head is
declared as DATA — one `Column` per column, carrying its label, its
priority class and its width — and `TableHead` (`ui/table.tsx`) draws it, so
the head and the priorities cannot disagree and every table of the
app sorts the same way: click a label to order by it, click it again to flip
it. The affordance is the arrow, and it stays inside the hairline aesthetic:
a faint `ArrowUpDown` that fades in on hover and on keyboard focus, in the
DOM the whole time so nothing shifts when it appears, and the solid
`ArrowUp` / `ArrowDown` in `fg` on the column that is sorted — which also
carries `aria-sort`, the same answer for a reader who cannot see the arrow.
On a right-aligned column the arrow hangs to the LEFT of the label, so the
word stays flush with the figures under it.

`useSortableTable` takes a `null` initial sort, and `null` is not "sorted by
the first column": it is the order the rows arrived in, kept until the
reader asks for another one. The evaluations of a classroom come ordered the
way that classroom works through them and the versions of a question come
newest first; reshuffling either on mount throws away an answer nobody
clicked for. The tick box, the actions column and a column of prose take
`sortable: false` — they never sort, and the actions label stays `sr-only`.

A row with a `colSpan` needs care: a cell spanning a column the container has
hidden leaves that row one column wider than every other one, and the table
shears. An inline edit row gets one cell per column, empty ones included.

Applied today: the pool table (version, updated, concepts), the roster (last
sign-in, accommodation, e-mail), the evaluation list (attempts, points,
questions) and the grade table (duration, e-mail).

`T.container` is also `relative`: an `sr-only` label is `absolute`, and with
no positioned ancestor inside the scroller it is placed against the page, past
the scroller's clip, and widens the whole page on a phone (the admin's
teachers table made a 390 px page 747 px wide). So EVERY wrapper that scrolls
a table sideways carries `T.container`, or `relative` in a package that has
no `T`; `ui/controlsGuard.test.ts` refuses an `overflow-x-auto` wrapper whose
first child is a `<table>` without either. The page itself never scrolls
sideways at 360 or 390 px: a wide grid (the grading table, the gradebook,
the criteria matrix, the live grid, the heatmap) and the tab strip scroll
inside their card. The screenshot script prints `OVERFLOW` for a scene whose
page is wider than the window.

### Row cards (phone)

On a phone a LIST is cards, never a table that scrolls sideways (owner's
decision, 2026-11-24): a teacher's list turns into ROW CARDS under a
28 rem container (`@max-md`), with `T.stack` (`ui/table.tsx`). The `<table>`
takes `T.stack.table`, every row `T.stack.row`, and each visible cell its
role:

| Role | Where it goes on the card |
| --- | --- |
| `lead` | the tick box, first on the first line |
| `main` | the identity, the rest of the first line (it truncates) |
| `end` | the row's actions, last on the first line — always reachable |
| `sub` | the status and the one number that matter, on a second line, 12 px |

`subIndent` is the second line's first cell under a row that has a `lead`,
aligned on the identity. A full-width band (a group label) takes
`T.stack.band`. The cells the column priority hid stay hidden; a cell that is
hidden on a narrow desktop but is the card's status may come back with
`@max-md:block` (the pool's version). The head declares the roles on its
`Column`s (`stack`), so `TableHead` keeps the select-all box and the main
sort on the card's head line and drops the `sub` headers. From 28 rem the
classes do nothing: the desktop table is untouched.

A figure alone on the second line takes its column's label before it, on
the card only: `T.stack.label` on a span ("Calls 12", "Questions 11").
The table, its row groups, rows and cells carry their explicit `role`
(`ui/controlsGuard.test.ts` refuses a `T.stack.table` file without them).

The exceptions are the wide GRIDS, which are not lists: the gradebook, the
live grid, the grading table, the criteria matrix and the heatmap (one
column per evaluation, question, answer part, criterion or hour) stay
tables that scroll sideways INSIDE their card, under a sticky first column.
A list that already fits 390 px through its priorities may stay a table.

A control that IS the row's content stays on the card (a task's switch and
period, a teacher's workspace switch and quota); a row's BUTTONS go into
the card's "…", a single icon included, so a card's actions are always in
the same place. `RowActions` (`ui/actions.tsx`) is that one rule: it renders
the row's form (`Actions`, or `worded`: one labelled button per item, "Run
now", "Anonymize…") and the card's ONE `Menu`, each hidden by the same
28 rem container query as `T.stack` (`@max-md:hidden` / `@md:hidden`), so
the card and its menu cannot disagree; it needs the table's `T.container`.
Its trigger is named for the row (`common.rowActions`, "Actions for Ada
Lovelace"). One exception: an action whose held state carries its reason
(a repository's *Open in workspace*, `disabledReason`) keeps its icon on
the card.

The Activities page shows its cards and no list / cards / schedule switch on
a phone in the hand (`useTouchPhone`: the switch is a feature, § Touch); a
narrow window with a mouse keeps it. The stored choice is never overwritten.

A table a STUDENT reads on a phone does not scroll sideways: under 32 rem of
container (`@lg`) its rows collapse into a divided list of small cards — the
identity bold with kind and date under it, the figure that matters (the
grade) on the right, the status badge below — and the `<table>` is hidden.
Same rows, same order, same "opens on press". Applied today: the student's
Grades (`student/StudentGrades.tsx`) and the criteria table of a
project (`student/ProjectCriteria.tsx`).

### When a row stops being a row

Past seven columns there is no priority left to give: the record is not a row
any more, it is a small form. Then it gets a PANEL — `rounded-card border
border-line bg-surface-2`, a heading that names it ("Case 1"), and its fields
laid out in two or three short lines that stack at 390 px.

Applied today: the test cases of a `code` question
(`packages/qt-code/src/Editor.tsx`). One case carries a name, a command line,
an input, an expected output, the two checks that decide whether it passed,
its points, its time budget and its visibility — ten fields. As a table it is
unreadable at 1440 px; as a panel it reads at 390 px.

The threshold is not the count, it is the question "would a teacher SCAN these
or EDIT them?". A list you scan stays a table however many columns it has to
drop. A list you edit field by field becomes panels as soon as a row needs
more than one line.

## Touch

A phone has no hover and a finger is not a cursor. Two classes and a
variant in `style.css` hold the rules, so no screen writes its own media
query:

- `hover-reveal` goes on whatever a hover reveals (`opacity-0` /
  `invisible` + `group-hover:`): under `@media (hover: none)` it is simply on.
  It is unlayered, so it overrides the opacity and visibility utilities
  there.
  Applied: the grading row's Validate / Adjust, the category's rename pencil,
  the title's rename pencil, the sort arrow, the gaps of the evaluation's
  items, the avatar's camera badge (its "Change picture" overlay needs a hover).
- `touch-hit` gives a small control a 44 × 44 px HIT AREA around its centre
  (an invisible `::before`) under `@media (pointer: coarse)`, without
  changing its drawn size. Built into `IconButton`, `IconLink`, the page's
  "?", `Checkbox`, a sortable column's label (16 px tall) and the phone's
  "‹ Back" link (20 px); on the journal strip's entries, whose strip grows
  8 px of padding under a coarse pointer so its scroller does not clip the
  area. Touch-hit controls stand at least 8 px apart under a coarse pointer:
  a cluster of them (a row's icon buttons, `Actions`, a strip entry's link
  and chevron) takes `touch-group`, which spaces its children by a margin,
  so an overlap of two areas only ever covers the gap between them, never a
  neighbour's disc.

- The `mouse:` variant (a `@custom-variant` in `style.css`: hover AND a
  fine pointer) shows what stands in for a gesture a mouse lacks, and
  nothing else: the journal strip's chevrons, which scroll it where a
  finger would swipe. A touch screen never draws them.

Drag handles stay a pointer affordance: every drag has a menu or button
twin (the group set's →, the category's "Move to…", the pool's bulk Move).

A field a finger types in is written at **16 px at least** under a coarse
pointer (#849): iOS Safari zooms the page in when a field under 16 px takes
the focus, and leaves it zoomed after. One rule in `style.css` covers every
text input, textarea, select and rich-text surface (`contenteditable`), the
question types' included, whatever their desktop size (`max(16px, 1em)`: a
field drawn at its parent's larger size, the inline rename of a title, keeps
it); no screen sets it again. A field that should stay larger inherits its
size from its wrapper rather than carrying it. The viewport never blocks
pinch zoom (`maximum-scale`, `user-scalable=no`): that fails WCAG 1.4.4, and
iOS ignores it anyway — the cure for an unwanted zoom is the 16 px, not a
locked page.

A phone may LOSE a feature only when it is held in the hand: narrow AND
touch, `useTouchPhone` (`ui/layers.tsx`), never the width alone — a desktop
zoomed to 200 % (N-A11Y-04) is as narrow and keeps every control, and a
tablet keeps them too. A change of LAYOUT follows the width alone. Applied:
the help assistant and the page's "?" (ADR-080 §7, amendment of 2026-11-24), the Activities view switch.
What a touch phone removes is HIDDEN where a coach mark points at it (the
page's "?" is `hidden`): the step then waits, unread, for the day it shows.

`screenshots.mjs --touch` renders a scene as a touch screen; add `--fold`
to see what a touch phone hides (a full-page capture drops the touch
emulation while it resizes the window).

## The grading table (ADR-044)

One question's answers as a table (`src/grading/`, origin
`mockups/grading.html`). What is particular to it:

- **Widths.** The answer columns share the width equally (a `<colgroup>`
  of `100% / n`); the verdict, the student, the points and the actions are
  `w-px whitespace-nowrap`. A wide empty last column is the one layout this
  table must never show. Past the page's width it scrolls sideways under
  its sticky verdict (and student) column; every `<td>` carries its own fill
  so a sticky cell never lets the scrolled ones show through.
- **Short headers.** A column that declares a `short` form (`GradingColumn`:
  the multiple-choice letter) shows it alone at every width and is sized to
  it and its marks (`w-px`), out of the equal shares; the whole text
  (`title`, else the label) is the header's tooltip and accessible name, and
  the question's name in the question bar opens the key's panel on the
  statement (owner decision, #1083). When every answer column is short, the
  Points column takes the width left, so the figures and the actions still
  close the row at its right edge. A centred header (`Column.center`) hangs
  its sort arrow past the letter, in the cell's padding, instead of
  reserving its width: the letter stands over its marks and the column
  stays narrow, which matters once the answer panel shares the width.
- **The question's name** in the question bar is a text button with a
  dotted `line-strong` underline at rest (solid on hover): it opens the
  key's panel, and its accessible name says so ("Show the statement: …").
- **The toolbar** wraps its actions — Export, Anonymise, then the primary —
  as one group held to the right (`ml-auto`): the primary closes the
  filters' row and never stands alone at the start of a line. Copying the
  answers is the Export menu's last item (Clipboard), not a button.
- **Verdict glyph.** A 22 px `rounded-md` square: correct = solid `success`
  and an `on-fill` check; partial = HATCHED, `success` stripes over
  `success` at 40 % on `surface` (`color-mix`), a small solid check square
  inside — "some of it" before the eye reaches the check; wrong = solid
  `danger` and a cross; not judged = a dashed `fg-faint` outline and "?",
  its reason in the tooltip. The expected row's mark is a star on `info`.
  It is NOT the live grid's `VerdictCell` (`ui/live.tsx`), on purpose: that
  cell is a tinted tile of a grid where partial reads AMBER beside the blue
  of progress, one of nine states; here there is no progress to tell apart,
  and partial credit must read as green in part (owner decision) — so the
  stripes. The grid keeps its scale, the table its own.
- **The key's row** is `info-soft` (laid as a flat gradient over `surface`,
  so it stays opaque in dark mode where `info-soft` is translucent), with a
  2 px `line-strong` rule under it. `info` because the key is "a set of
  possibilities", never a verdict.
- **Cells** come from the question type (`@quiz/ui` `AnswerChip`,
  `ChoiceMark`, `NoAnswer`): a mono chip on `success-soft` / `danger-soft`,
  the key in `info` without a fill; a 16 px tick box filled `success` or
  `danger`, dashed `success` for a correct choice left out.
- **Counts and words.** A chip counting parts ("3/4 tests", "5/9 right",
  "2/2 stimuli") and a chip naming a column are in the text face
  (`WordChip`); mono is for what the student typed. A run's state is read
  once, by `runStatus` (`@quiz/ui`): "runner…" while a verdict may still
  come, a red "Not run" when it will not, nothing on a teacher's override.
  An empty cell is `Dash` (a faint em dash). A count (`countTone`) that is
  only partly right is `partial`: `success` text, a dashed
  `success` outline and no fill — the "missed" mark's convention, green in
  part. A cell that must not ask its column for width (a column per card)
  wraps its chip in `block w-0 min-w-full`, so the equal shares hold.
- **Clamped code box** (`ClampedCode`, `@quiz/ui`, for `code` and
  `codeimage`): mono 12 px / 1.45 on `surface-2`, `rounded-field`,
  `w-full` — the WHOLE column, never fit to the longest line. Past five
  lines (two past: one more line is shown, not hidden) it is clamped to
  five whole lines plus a foot: "⋯ N more lines" in 11 px `fg-muted` over a
  `surface-2` fade. It is then a button (`aria-expanded`, Enter / Space,
  `cursor-zoom-in` / `-out`): a click unfolds it in place and stops there,
  never opening the panel. The key's box writes in `info`. A chip (tests,
  "runner…") or a 56 px thumbnail sits before it in a fixed 96 px lead, so
  the programs of every row start at one line. A thumbnail is drawn only
  once its row nears the viewport.
- **An essay** is plain text clamped to three lines (`line-clamp-3`,
  13 px, `fg-muted`, at most 110ch), the key's in `info`.
- **No fill for a row waiting for a decision** (owner decision): its glyph
  and its visible action say it — Validate for a proposal the batch would
  take, **Grade** for a 0-point placeholder (an essay), which opens the
  panel on the adjustment form and is never validated unread (nor by V). The selected row is `surface-2` with a
  3 px inset bar on its left (`fg`; `info` on the key's row). Adjust stays
  invisible on a validated row until hover, focus or selection — hidden,
  not removed, so the column keeps its width.
- **The key's actions.** Edit question (only for whoever may write the
  pool) and Re-grade are `IconButton`s. While a newer version of the
  question is published, Re-grade becomes a `secondary` `sm` Button — icon
  and "New version", no number — with "A newer version is published —
  re-grade" as its tooltip and name: a filled secondary, never the accent,
  which stays Validate N.
- **A parameterized question** (ADR-056 §9): the key's row is the question
  as written, its `[[…]]` left in the type's own key chips (mono, `info`),
  or an italic `fg-muted` "per answer" in each cell when only an example
  could be drawn; a `zinc` badge with the dice icon, "Own key per answer",
  stands before the key's actions and explains itself in its tooltip. The
  rows stand sorted by verdict (the Verdict header shows it). The panel adds the student's values as
  `surface-2` mono chips, `name = value`, under the review, and the key's
  panel the variables, one mono line each, the format worded in the text
  face. On the correction projection, "Example values" sits above the
  statement in the caption size with the dice icon, and a parameterized
  short or cloze draws no answer groups: the head's bar holds the verdicts.
- **Accepting an answer** (ADR-128). A cell of a column that names a part
  (`GradingColumn.parts`) and holds an answer the key counts wrong — or one
  accepted already — carries an `xs` `IconButton` with the `BadgeCheck`
  seal right after the answer's chip, in the chip's line, vertically
  centred (the type places it, `GradingCellInput.accept`). An answer to
  accept keeps it transparent but focusable; on row hover or focus it shows
  muted (60 %), at full strength in the hovered cell or while its card is
  open. An accepted answer's seal is `success` and always shown: it is the
  accepted sign, and the same button stops accepting (a reader who may not
  write sees the seal alone). Its `Popover` card (18 rem)
  says the part in the caption face, "Count “x” as right", the count of
  answers concerned and of those adjusted by hand, the scope as a
  `Segmented`, and one full-width action: Accept (`primary`) or Stop
  accepting (`secondary`); a refusal stays on the card as `ErrorText`.
  The key's row lists the answers accepted for everyone after the key's
  chips, each a green chip with the seal in front (`AcceptedChip`,
  `@quiz/ui`), never colour alone.
- **The answer panel** is a `Sheet` with two optional slots added for it:
  `leading` (the verdict glyph before the title) and `actions` (↑ / ↓
  before the close button).
- **A contestation** (ADR-139). A contested row carries a badge after its
  marks: `amber` with the `MessageSquareWarning` icon while open, `zinc`
  with `MessageSquare` once answered, the verdict in its tooltip; a
  question holding open ones carries their count as a `zinc` badge before
  its state in the question bar, and the flag of its segment. In the open
  answer, the record (state in its tone, the reason in an outlined
  `NotePanel` with its date, the reply in a soft one) sits in a hairline
  box ABOVE the review; under Anonymise the reason is a ghost "Show the
  reason" until unfolded. The owner's answer is its own `line-strong` box
  under the review, two `secondary` buttons (Refuse, Accept) at its end:
  the panel's footer keeps the validation, the screen's primary.
  A project's criterion (ADR-139 §13): in the Grading tab's matrix the
  mark is the icon alone after the points (`compact`, its verdict the
  accessible name), a repository's open count an amber `MessageSquareWarning`
  and figure after its name; on the student's criteria table the record
  takes a full-width row under its criterion, no rule between them (the
  card's foot on a phone), and "Contest" is a small `secondary` button
  under the criterion's description.
  An AI assistant's proposal (ADR-139 §14) is a draft box above the owner's
  form: `surface-2`, a dashed `line-strong` edge, the `Bot` in its head, its
  acts below the screen's primary; the marks carry the `Bot` after their icon.
- **The agreement figures** (ADR-139 §15) are readings, never actions:
  a `zinc` badge with the `Sparkles` icon, "AI: 12 of 15 unchanged", before
  the contested badge in the question bar, its mean difference and its split
  by confidence in the tooltip. The results' Questions tab carries the same
  badge and a `zinc` "n contested" beside each question's success rate, and
  two `Stat`s under its summary for the whole evaluation: the count, its
  total as the `aside` ("of 21 compared", "of 176 graded"), the detail as
  hint lines. Counts with their total, never a bare percentage, and nothing
  where there is nothing to count; no chart.

## The gradebook (ADR-074, M5-04)

The classroom's Grades tab (`src/gradebook/`). The teacher's is a MATRIX, not
a table in the sense of the rules above: a row per claimed student, a column
per exam, exercise or graded project, so the seven-column limit and the
priority classes do not apply — the number of columns is the classroom's.
What replaces them:

- **Scroll.** The card is the scroller (`overflow-x-auto`) and is `relative`:
  the cells' `sr-only` spans are absolute, and a scroller that is not
  positioned lets them lay out past its edge, on the PAGE. The student column is sticky on
  the left on its own fill; the mean is sticky on the right from `@2xl`
  (42 rem of card) and scrolls with the rest below it. On a phone the e-mail
  under the name goes, so the first grade column stays on screen.
- **Head.** Every grade column is one width (144 px, `w-36`). Its title is
  13 px semibold, wrapped and clamped to two lines, never spilling over the
  next column; under it the weight alone in 11 px muted — "40 %", a whole
  percentage ("Not counted" when it is left out of the mean). The kind
  (exam, exercise, project) is not on the head: the tooltip carries the full
  title and the kind, and the accessible name both. The menu of its settings
  sits behind a faint chevron: whether it counts, its weight. The heads stand
  on the bottom of the row, so the weights line up. A column NOT released
  carries a `zinc` badge with the eye-off icon ABOVE its title and a
  `surface-2` strip over its whole height; its cells show no grade of the
  activity (a mark of the teacher's stands there) and the column is out of
  the mean.
- **Exercises.** An exercise left out of the mean is practice, and a
  classroom has many: hidden by default, behind a second `SettingRow`
  "Show exercises" under the mean's, present only when such a column exists,
  never remembered. An exercise with a weight counts and always shows. The
  mean and the CSV do not change.
- **Cell.** The grade as `Grade` writes it, centred, tabular. A cell is a
  `Menu` trigger — absent, excused, a score, clear the mark — except on an archived
  classroom, where it is plain text. A pencil beside a grade says "set by
  the teacher"; an amber triangle says "changed since the release".
- **The absence `a1.0`.** A 22 px `rounded-md` chip, mono 12 px semibold, in
  `info` over `info-soft` — a colour of its own. A real 1.0 is a grade, in
  `danger`; the absence is an administrative status that counts as 1.0, and
  the two must never read alike, so the sigil borrows none of the verdict
  colours (green, amber and red all mean a verdict, as on the live grid).
  The text is the notation of the school and of the CSV, the same in every
  language; the tooltip and the screen reader say what it stands for.
- **Excused (#969).** The same 22 px chip holding a short `-`, in the
  neutral ink (`fg-muted` over `surface-3`): it counts in no mean, so there
  is nothing to warn about, and the chip keeps it apart from an empty cell's
  faint em dash. The tooltip and the screen reader say "Excused". On the
  results page the row stays, badged "Excused" (zinc, its comment as the
  tooltip), its grade in the ink; a menu at the row's end excuses or
  removes the excuse. The student reads the word "Excused", never a sign.
- **Class means.** A `<tfoot>` row on `surface-2` (the student's mean row's
  fill), "Class mean" in the sticky student column with a tooltip saying
  what it is: each column's class mean, centred and semibold like a grade,
  a dash for a column not released, and the overall class mean under the
  mean, pinned with it from `@2xl`. Staff only.
- **Components of the mean (ADR-131).** Only on a course that has some;
  without, nothing below is drawn. A column's head names its component on a
  line of its own above the weight, 11 px muted, cut to the column (whole
  in the tooltip and the accessible name); a column that counts in no
  component — so in no mean — shows the `warning` triangle there instead,
  named in words, and one 13 px muted line with the same triangle above the
  matrix counts such columns. The head opens the column's settings dialog
  directly (no menu). One mean column per component (96 px, `w-24`)
  stands after the spacer, before the mean: its name over its weight in the
  head, each student's mean of it right-aligned and semibold as the mean
  is, its class mean in the footer; it scrolls, only the mean is pinned. No
  colour of its own: the components are told apart by their names.
- **A column's settings dialog** ("Set the weight…" in the column's menu,
  or the head itself on a course with components): one select for where
  it counts, then the weight with its rule under the field. The select is
  "Component" (each component, then "Out of the mean") on a course with
  components, "Mean" ("In the mean", "Out of the mean") without; a column
  counted in no component reads "No component", the warning line under it.
  The quick "Count in the mean" / "Leave out of the mean" item stays in the
  menu of a course without components.
- **The students' means move now.** Changing a released column's weight,
  component or whether it counts while students see their mean asks first
  ("Change the students' means?"), on every course, the quick menu item
  included; nothing is asked when no mean moves (a column that counts in
  no mean before nor after).
- **The Gradebook row** (ADR-131 §13, §15, `GradebookSettingRow`): the
  same settings from the activity's own screens, from the draft on: an exam's
  or an exercise's Format step (a card of its own under the timing and the
  retakes, never folded with the advanced options), a graded project's
  draft form (a card under Groups) and Settings tab (a row among the
  others); and a template's Settings tab, at the evaluation's place (the
  tab's heading already says its evaluations start with these settings). A `SettingRow` "Gradebook": the settings in words as its `desc`
  ("In the mean · weight 40 %", a component's name in place of "In the
  mean", "Out of the mean", or the warning triangle and its words), and a
  secondary `sm` "Edit" that opens the column's settings dialog above, the
  matrix's own, with its question before a published mean moves. No
  accent. Not under the evaluation's configuration lock: it stays live
  after the release. Loading, a skeleton where the button goes; failed, a
  sentence and Retry; on an archived classroom, the words without the
  button. A template has no classroom and no published mean: nothing to
  archive, nothing to ask.
- **Primary.** Export CSV, in the page header (`variant="primary"`), a plain
  download link. **Explore statistics** (ADR-150), a secondary link at its
  left, opens the class insights (below). The switch "Students see their mean" is a `SettingRow`
  above the matrix, never an accent; every other action is a menu or a
  dialog (a score has three fields, a weight one).
- **The student's** is a list in a card per group, hairline rows, the same at every
  width: the activity bold, kind · date · weight under it, the value on the
  right in 17 px semibold — a grade, `a1.0`, a dash, "indicative" under its
  points, "grade not shared", or "Excused". The mean is the last row of the group that
  counts, on `surface-2`, present only when the payload carries it.
- **Two groups, on the tab and on the global Grades page alike** (#803,
  `CountsGroups` in `gradebook/groups.tsx`), split by the effective `counts`
  and named by it, never by a kind: "Count toward your average" — every
  column that counts toward the mean, an exercise the teacher included too —
  then "Indicative", what does not count (an exercise by default, an exam the
  teacher left out). Each is an `h3` sub-heading at 14 px
  semibold inside its section, as the student's Coming up days are, 8 px to
  its card, 20 between the groups; an empty group is not drawn. The
  indicative group says once, in a 13 px `fg-muted` line under its heading,
  that its grades do not count unless the teacher includes them; its grades are in the ink (`Grade`'s `neutral`: no red
  under 4, no orange), with no badge on the row — the line says it, once.
  On a course with components of the mean, the group that counts holds one
  card per component on the classroom's tab, under an `h4` (13 px semibold
  muted: the name, then its weight in the regular weight once published),
  6 px to its card and 16 between components, each card closed by the
  component's mean row; the mean of the means follows in a card of its own.
  The global Grades page draws no sub-group: the component is a caption
  under the row's title.

## Poll outcome donut (launcher, "Recent polls")

A 36 px ring beside each row of the launcher's "Recent polls"
(`poll/OutcomeDonut.tsx`): how the question fared over its last five runs.
With the projection's donut, one of the two charts of the teacher's
surfaces, so its rules are written here.

- **Three parts, fixed order**, clockwise from twelve o'clock: correct,
  incorrect, no answer. The order never follows the size of a share.
- **Colours**: correct `success`; incorrect `warning`, NOT `danger`; no
  answer `fg-faint` at 50 %. Red against green was measured with the dataviz
  validator: ΔE 6.7 (deutan) in light and 4.0 in dark — below the floor even
  with secondary encoding; `success`/`warning` is 7.1 / 7.6, legal with it.
  It is also the voice of the projection: a poll marks nobody wrong. No
  answer is an absence, not a category, hence a grey; `line-strong` vanishes
  on the dark surface.
- **Never colour alone**: 2 px surface gaps between the parts, the correct
  share printed in the hole (10 px, tabular), the exact shares in words on
  hover AND focus (`Tip`; the ring is focusable, `role="img"`, and its
  accessible name is the same sentence), and one legend line above the list
  naming the colours ("no answer" only when some ring has it).
- **An opinion poll has no ring**: no key, nothing to be right about — the
  row says "n answers" in `fg-muted`. A question with no finished run shows
  nothing.
- The ring sits BESIDE the pressable part of the row, not inside it: a
  focusable thing nested in a button is one control too many.
- The ring is drawn by `RingChart` (`ui/ring.tsx`, parts in order, `total`
  optional, the figure in the hole, one sentence for the bubble and the
  accessible name); the launcher's `OutcomeBadge` and the project page's
  acceptance both use it, and `RateRing` (one rate as a `ramp` part over a
  `track`, 20 px, the figure beside it) draws a repository's CI rate with
  it. (`Ring` of `ui/live.tsx` is the single-value
  countdown ring, a different primitive.)

## The Activities summary

Four `Stat` tiles above the Activities tabs (`activities/Summary.tsx`), 4
columns from `lg` (3 without projects), 2 on a phone. Each is ONE button that
leads to the rows it counts, so nothing inside it is focusable; and each shows
WHAT its figure counts, not only how many — a figure alone asks for a click to
be understood.

- **One semantic tone per tile, never the accent.** Green for what is live
  (In progress), amber for what waits on the teacher (Results to release),
  `info` for the calendar (Next 7 days), ink for elapsed time (Projects). Red
  stays the page's primary action; four tones in one tile would read as a
  chart legend, not a status.
- **The figure is 32 px extra-bold with its unit beside it** ("7 open
  activities"); a zero is `fg-faint` and says the calm in words ("all
  released"), so an empty tile reads as good news, not as missing data.
- **In progress**: a `success-soft` "live" chip whose dot pulses
  (`motion-safe:animate-ping`, still under `prefers-reduced-motion`: the
  word carries the meaning, the pulse only draws the eye), and a
  `SegmentedBar` of one segment per open activity, as wide as its class (six at
  most, the rest summed in one); no figure on it — the footer gives the
  distinct total. Nothing open: the empty track.
- **Results to release**: the amber "to do" chip and the titles (two, the
  longest waiting first, its age in mono) name only what waits on the staff;
  the figure keeps counting every unreleased run. A closed exercise asks
  nothing, so it never turns the tile amber.
- **Next 7 days**: calendar days of the browser's zone, today first, never a
  rolling 168 h — a teacher plans by days. One bar per day as tall as its
  openings and closings, `info` for the next event's day, `info-mid` for the
  other busy days, a 3 px `surface-3` stub for an empty one; the weekday
  initial under it in mono, today's in bold ink.
- **Projects**: the running project whose deadline comes first, its date, and
  an elapsed `SegmentedBar` in ink (`fg` tone) with "D−4" and "71 % elapsed" in mono under it. Under
  48 hours the bar turns `warning`: the one place amber marks a deadline
  rather than a task, because it is the last moment the teacher can still act
  on it. No bar without both dates.
- Hover is the interactive `Card`'s: `line-strong` and a `surface-2` wash, no
  shadow and no lift — the tiles sit in the page flow.

## The partial audience of an exam (ADR-152)

- **The count is not a badge.** An exam sat by some students only carries a
  `UsersRound` icon (`fg-faint`) and its figure in 12 px muted tabular ink
  after the state badge, on its row of the classroom's tables, of the
  Activities' list, cards and schedule; the sentence ("For 3 students only") is the tooltip and the screen
  reader's. A count is plain text (Components, Badge); the state keeps the
  pill. Never on a student's screen.
- **A checklist of students** (`StudentChecklist`, the make-up dialog and
  "Students concerned"): a search field and the ticked count
  right-aligned above, the rows in a hairline frame that scrolls inside a
  288 px cap so the dialog or the card keeps its size. A row is a
  `Checkbox` named by the student, the address under it, an unclaimed line
  saying so; what qualifies it (a state on the source exam) is a badge at
  the right, amber only where the tick deserves a second look, and the
  warning itself is one 12 px line under the name, shown while ticked and
  read with the box (`aria-describedby`).
- **A warning, not a lock.** A make-up still to be sat is named under the switches it
  concerns (the key, the blank practice) and in the release's confirmation:
  one 13 px muted line behind a `warning` triangle, the switch untouched.

## The project page (staff)

`/projects/:id` for the course's staff (F-PROJ-13), in two faces: before
publication one configures, after it one watches. A scheduled project
(ADR-127) is still before publication: the draft's face.

A **draft is a form** (`ProjectDraftForm`, F-PROJ-01, F-PROJ-03): under the
header, sections in the order a teacher decides, each a `Card` under a
`SectionHeading`, every field written as soon as it is set through the page's
one `PATCH` (`editable` gates each control; a write under way or an archived
project holds them all). *Work handed out*: facts only (source, distribution
or "being built", branches, history, whether the source moved on), fixed at
creation — to change them, delete the draft and create it again; a missing
distribution repository is a warning saying so. *Publication and deadline*:
the three things a novice reads — the start choice (now or at a date, the
`publishMode` column behind it), and the dates. The choice names the
header's one button and its sub-text says what that button does: Publish
for now, Schedule for a date to come (a date already past reads Publish).
A dated draft's start and deadline are written TOGETHER, once both are
filled (switching the choice writes nothing); a draft opening now has a
deadline that is a date or a number of days from the publication (switching
the kind writes nothing).
What the server refuses (`start_past`, `deadline_past`), to a patch or to
the header's Schedule or Publish, is said under the field it concerns and
the pair stays on screen; the browser's zone is named
when it is not the school's. *Groups*: a switch (written at once; off clears
the set, no confirmation) over the set picker, held with a sentence while the
workspace mode is online. *Advanced options*: one folded `Disclosure` (a `zinc`
count of what differs from the defaults) with the grace (0 allowed), the
deadline strategy, the grading mode and scale, the protected files and the
work mode. The **lifecycle rail** stays under them while graded `auto`, so the
checkpoints are set before Publish — and it shows no date the draft does not
have: on a MANUAL draft Published says "at publication", and a deadline
counted in days says "n days after publication", a checkpoint counted from it
showing only its token (D−n in English, J−n in French); a deadline that is a
date (manual or scheduled) is shown with its
checkpoints' dates. No tiles,
no table of repositories, no live workspace: nobody can accept a draft
(ADR-077 §1). With no Source tile, **Sync** (the source is ahead) is a
secondary button of the header, beside Publish.

A **scheduled project** keeps the draft's form, autosaved, the start choice
held on "at a date". It has NO primary button: the header's sentence says
it is announced and when it opens, and its two moves are secondary buttons
of the header, Cancel schedule (back to a draft, reversible, nothing
confirmed) and Publish now (the start becomes now). The rail shows its
planned dates, Published not done until the ticker publishes it.

A **published or locked project reads as a dashboard in tabs** (F-PROJ-13 as
amended 2026-10-13), the header above them and the active tab in the URL
(`?tab=`, the evaluation pages' grammar): *Summary* (the group set, four
tiles, the lifecycle rail, what is live of the workspace), *Repositories*
(the table and its filter line), *Grading* (in `criteria` mode only; the
statistics and the criteria matrix, below) and *Settings*. A `?tab=` the project
has not (Grading out of `criteria` mode) is the Summary. The alerts a header
action raises (a refused release) stay above the tabs: they answer the
header, whatever the tab.

- **Header**: title, state, the status sentence and the ONE primary button the
  server names (Publish / Sync / Release / Grade / Open repositories, the last
  an `online_seb` project's once frozen and released, ADR-145: its confirmation says what
  becomes readable, that a clone stays, and names the projects on the same
  source still to come; *Close access* is a secondary of the Repositories
  tab, beside the line that says since when they are open), the same on every tab — no
  tab has a primary of its own. No counts line: the figures live in the
  tiles. Nothing in a tile is `primary`. **Close project** (#1147) is the
  live evaluation's Close, in the header left of the primary but
  `danger-quiet` (the fill belongs to its confirmation), for the course
  owner while the project is published and its deadline ahead; the
  confirmation says the deadline now, the lock or the commit, the grace.
- **Four tiles** (`ProjectOverview`, the `Stat` tile variant; 4 columns from
  `lg`, 2×2 at `sm`, one column on a phone):
  *Accepted* — a 56 px ring beside "26 / 30", parts in fixed order: ready
  `success`, pending `warning`, not accepted `fg-faint` at 50 %. A group
  project's ring has two parts (an invitation is one member's). A provisioning
  error, a student in no group and a repository whose student left are not
  parts: they are said in a line of words. *Deadline* — the date, "passed" once
  the server applied it (its word, never the browser's clock; while open the
  time left is the rail's, the page's one clock), the strategy
  as a zinc badge, grace, frozen k / n, how many have their own deadline, and
  Change (secondary sm), which opens the deadline's `InstantDialog`, written
  on Apply only (the reopen confirmation follows Apply; `deadline_past` is
  said in the dialog). *Progress* — "n pushed". *Source* — the repositories, branches,
  history, publication, scoring, the sync state, the last sync and its
  message to the students (12 px muted, four lines at most), and Sync
  (secondary) when `offersSync`.
- **The Sync dialog** (`SyncDialog`, ADR-132 §10): every Sync button opens
  it; nothing is sent before its own primary, Sync. A `lg` reading dialog
  (`scroll`): what the sync would send, read on opening (a line and three
  skeleton bars while it loads; the refusal in words with Retry; "Nothing
  to send" in a `surface-2` well with a success check), else the paths
  grouped Added / Modified / Deleted, each heading 13 px semibold with its
  count faint, the paths 12 px mono in a `surface-2` well, a protected path
  with a zinc "protected" badge — never a warning, it is a fact. The notes
  that apply sit under a hairline, 13 px muted. Then the optional message,
  opened with the current one and absent on a draft
  (its count on the label line, the hint under it). Sync is disabled while
  it loads, on an error, and with nothing to send unless the last sync
  failed somewhere (a retry).
- **After an update** (ADR-132 §10): while repositories of a criteria v3
  project were graded before the latest update, the Summary opens on a
  warning `Alert` counting them, its action a secondary link to the grading
  screen. Regrade itself stays there: no second button.
- **Sub-figures filter the table.** "n pending", "n not accepted" (Accepted)
  and "n no commit", "n CI failing", "n to verify", "n alerts" (Progress) are
  small `aria-pressed` buttons; a zero is muted and disabled unless it is the
  filter in force. Pressing one opens the Repositories tab narrowed to it;
  pressing the active one clears it and stays on the Summary, and a line
  above the table says "Showing: <filter> · Show all". The figure and the rows it opens
  come from one rule (`projectPage.ts`, `matches`). The staff's test
  repository is counted by no figure and listed under All only. Alerts are the
  one red figure of the page.
- **Lifecycle rail** (`ProjectRail`): Published → checkpoints → Deadline →
  Freeze (`+ grace`, later own deadlines) → Release, horizontal
  from `xl` (six columns of a date need the width), vertical below it. A date
  never breaks or truncates (one rule for all of them, `When`) while the
  sentences around it ("at publication") may wrap, and a checkpoint's token
  (D−n, J−n) sits on the line of its status badge, never cut from it. Done
  steps have a filled marker. **While published** and until the server
  applies the deadline, the rail carries the page's one clock (ADR-104 §3,
  amendment of 2026-10-13): the line from Published to Deadline fills with a
  3 px `accent` bar in proportion to the time elapsed (each segment by the
  dates of its two markers), and the time left (`TimeLeft`, "3 h") sits
  under the deadline's date, `text-lg` semibold `accent`. Not a control, so
  it does not compete with the header's primary button. One
  `role="progressbar"` carries the value; the fill moves only under
  `motion-safe`. After the deadline the rail is the plain one. A void
  checkpoint follows the Freeze, greyed, "never fires", still deletable. Graded
  `none`: no checkpoints and no Release. "Add a checkpoint" is offered until
  the project is locked (a draft takes
  them too, F-PROJ-01). Archived: that, a checkpoint's deletion and Sync are withheld.
- **Table**: no Deadline column — everyone shares it; a repository with its own
  gets an amber "own deadline <date>" badge in State. The commit cell is
  `sha · when · n commits`. "0 commits" is `warning` text; it turns `danger`
  only once the repository's deadline was applied with no commit and no last
  commit received: before the freeze the work may still come, after it there
  is nothing left to wait for, and red is kept for what is certain. A zero with
  a last commit stays amber. On a phone the "own deadline" badge shows the date
  alone (the sentence is there for a screen reader): the State column has no
  room for more. The score is bold points over the grade as text,
  with the source (CI, review, teacher) as faint text under it. The CI's
  score of a project graded by criteria (`ciShareOnly`: source `ci` under
  `criteria`) is only the CI's share — the AI and the teacher grade the rest
  later —, so it has NO grade (the server sends none): a 20 px `RateRing` before the points, its arc
  the CI's points over the CI's own maximum, on the live grid's red-to-green
  ramp (`.score-ramp-stroke`: the hue by the rate, the stroke deepening
  with it, so it reads in grey) over a `surface-3` track, the rate in words
  in its name and bubble. Every other source keeps its grade.
  A group's identity cell lists its members one per line, in three columns
  from `@2xl` (name, mono login, tag; wrapping below it) (ADR-070,
  amendment of 2026-11-19); a member not in the repository on GitHub wears
  one tag — invitation pending `amber`, invitation expired `red`, no GitHub
  account `zinc` — and a joined member none, so a complete group reads
  plain. A student's own row wears the same tag after their account. While
  some members of a group are out, a `zinc` "x/y joined" badge follows its
  name. The Repository cell holds the link only: the invitations are the
  people's, beside them.
- **Settings** stay editable after publication, in their own tab: one `Card`
  of setting rows (strategy, protected files, work mode, the criteria in that
  mode). A draft has no such tab: its settings are the form above.
- Archived: every write disabled; the figures still count its repositories and
  still filter the table. Group mode: counts per group.
- **Graded by criteria** (ADR-106 §8): **Grade** is the header's primary
  while a frozen repository waits for its validation. Its screen
  (`project/grading/`) is the evaluation grading screen's grammar, one
  repository at a time: the shared `StepBar`, the evidence line with the one
  primary (Validate → Next → Release, a `HeldButton` while held), then five
  columns — criterion (rationale folded, plain text), max, points (an `sm`
  number input bounded to the range), source, state. Row cards on a phone.
  An automatic criterion set by a CI pass folds its CI output like the
  rationale, read when unfolded (monospace, a text node, scrolled within
  its box); its fraction is the rationale. Below the table, a folded `Disclosure`, *Repository
  history* (ADR-119 §8): no action of its own, read only when unfolded, kept
  unfolded from one repository to the next. The graph's lanes are
  `fg-faint` hairlines; a node and the dot before a declared author wear
  their member's `--chart-n` slot (the legend's order), anyone else
  `fg-faint`; a merge is a ring. Marks and branch heads are badges.
- **The Grading tab** (`project/grading/GradingTab.tsx`, rules in
  `matrix.ts`; ADR-106 §8 as amended 2026-10-13): read only, no primary —
  the grading screen is a ghost link of the matrix's heading. On top, the
  statistics of the VALIDATED repositories, "n of N validated" in the
  heading: the results' `Summary`, `Histogram` and `GradeStats` (`charts/`), then
  a card of horizontal `SegmentedBar`s, one per column of the matrix's
  current fold, weakest first, filled by the band of the mean share
  (`danger` / `warning` / `success`), the penalties and bonuses counted in
  a line each under a hairline. An `EmptyState` while none is validated.
  Below, the MATRIX — the gradebook's rules (no seven-column limit, the
  card scrolls, the name sticky on the left, the total and the mark pinned
  right from `@2xl`): the heads are the criterion ids in mono 12 px
  (truncated at 8 rem, id and description in the tooltip and the
  accessible name) over their maximum in 11 px faint; a section is folded
  by default, its head a button (`aria-expanded`, a chevron, its maximum),
  its cell the sum; unfolded, it spans its columns on a header row of its
  own and folds back from there. A section with one criterion is that
  criterion. Penalties and bonuses come last, never summed. A cell is
  tinted by the band of its share (`ratioBand`: under 60 % fail, under 70 %
  borderline, whatever the project's scale; `*-soft`; a penalty applied is `danger-soft`, a
  bonus never tinted); a proposed point is italic `fg-muted`; a repository
  not frozen yet is `fg-faint` with no tint; no points is `Dash`. A row is
  `pressable` and opens the grading screen on it (`?repo=`). The mark is
  the server's grade, adjusted (ADR-135): on a repository frozen for good
  that has one, it is a button of its own (a dotted underline in
  `line-strong`, `surface-3` on hover; its click never reaches the row)
  that opens the grade adjustment — a `FormDialog`: the members of a group,
  a warning `Alert` when a pinned grade's base moved, a `Segmented`
  Relative / Absolute, the value with its range under it, the preview
  "base → result" in two `Grade`s (16 px semibold), the justification, and,
  under a hairline, who adjusted it with **Remove the adjustment**
  (`danger-quiet`, sm: the fill is the primary's, Adjust). An adjusted grade
  wears a 14 px `SlidersHorizontal` in `fg-faint` after it, the
  justification in its `Tip`; a pin whose base moved wears `TriangleAlert`
  in `warning` instead, the move said first. The same mark follows the
  grade in the repositories' table and the repository's page, whose Scores
  card shows the adjustment read-only.

## The repository page (staff)

`/projects/:id/repos/:rowId` (`project/RepoPage.tsx`, ADR-137): what a row
of the Repositories tab opens, by a click or Enter, in place of a sheet:
every row, one not accepted yet included. It reads the project's detail and
finds its row; it never waits for GitHub.

- **Header**: the trail (the project's crumb back to its Repositories tab,
  filter kept), the row's name with ONE state badge (open `green`; locked,
  freezing, frozen, not accepted, being created `zinc`; creation failed
  `red`) and the `zinc` "x/y joined" while some members are out; under
  it the repository in mono and the deadline, then the row's tags (review,
  flags; the collection and the sync are the rail's, said once). At the right: ‹ n of N › (`IconButton`s, the
  position tabular), *Open in workspace* (secondary, its read-only fact in
  its tooltip), and the ONE primary by state — none during the project;
  frozen for good, Grade under criteria, the teacher's score under the CI's
  (its form in a `Modal`). Re-enable the protection is the `Menu`'s.
- **`Stat` tiles**: two columns on a phone, one row from `lg`. Commits
  (the unattributed in the hint), last commit (the sha in mono), CI (the
  checks, the status badge as hint), and, graded, the final score (its
  source as hint): three tiles ungraded, who joined being the header's
  badge. None on a row not accepted.
- **Two columns from `lg`**: the main one (`minmax(0,1fr)`) and a 20 rem
  rail; below `lg` the rail stacks under it. A row with nothing for the
  rail (a student who has not accepted) is one column.
- **Members**: a table (member bold with the login in mono under it; Access,
  dropped under `@2xl` where the tag follows the login; Commits; the
  action). The access tag only for a member not in. Commits: the figure
  bold and tabular, then a 6 px `SegmentedBar` of the share in `info` (a
  share, no verdict) over the repository's count, the unattributed
  included; they are a last muted row when there are any. ONE Resend
  (secondary, sm) in the section's heading while a member is pending or
  expired: the repository's resend reaches all of them.
- **Activity**: a `HeatTable` of members × weeks (Mondays, labelled
  "Oct 5"), the admin heatmap's ramp and cell, every column 40 px
  (`fixed`: the table starts at the left and never stretches a few weeks
  across the card). The weeks run from the project's start to its
  deadline, the weeks to come empty, or to today once past it; a cell's
  `title` names the person, the week and the count.
  `HeatLegend` without the off-hours part. No commit: one muted line.
- **Runs**: `RunHistory` in a card, its time on one line.
- **The rail** is one `Card` of sections parted by hairlines, each a 14 px
  semibold heading: the deadline and the lock (the effective deadline, the
  freeze, the state, the own deadline as a date with Change (its
  `InstantDialog`), Follow the project's
  and Lock / Unlock, secondary sm — their one place on the page), the
  scores (the slots as `Fact`s; the teacher's score as a secondary sm
  button where it is not the header's primary), the class (the rank, a
  24 px `surface-2` strip of every final score as a 2 px `fg-faint` tick,
  this one's full-height in `fg`, the median), the repository's facts
  (group set, sync, collection).

## The survey page (staff)

`/surveys/:id` (`survey/SurveyPage.tsx`, ADR-153), behind `SURVEYS`. One
face per state, each with at most one primary (ADR-127 §2):

- **Draft and scheduled**: the editor, saved as it is typed (`useSurveyDraft`
  over `useAutosave`, held by the page; its `SyncBadge` beside the Questions
  heading). The Dates card is the generic `PeriodField` with
  `usePeriodDraft`, as the evaluation's Schedule card (opening optional:
  empty means "on publication"; its clear button on a draft only).
  Each item is an `ItemCard` (its heading "Question n · Type" in small caps,
  up, down and a `Menu` with Duplicate and Remove), then the comments
  setting, a `Segmented` whose sub-text quotes the sentence the students
  will read. An item not complete is saved as the server holds it (left
  out if never stored) and says so under its card, while the rest is
  saved; the badge then reads "Not saved" and leaving the page asks. Removing a complete item asks first.
  Primary: Publish, or Schedule when the opening is to come; a scheduled
  survey has Publish now as a secondary and no primary. Each waits for the
  title's and dates' writes and flushes the editor first, the editor
  disabled while the move runs, and is a `HeldButton` while an item is
  incomplete. The editor shows the stored survey (an assistant's token
  may change a draft, ADR-153 §25): a version read again (mount, focus),
  never an older one, replaces an editor with nothing unsaved, without
  saving it back, and a dirty one keeps the teacher's copy. A move names the version the page
  shows; refused as stale, the survey is read again and the refusal says
  to read it before scheduling or publishing.
- **The scale editor** follows `mockups/survey-scale.html`: the presets as
  a radiogroup of cards (picture, then the first and last words, or "Ideal
  middle"), the checked one in accent border and `accent-soft`; Custom
  opens five `Field`s (point 3 named the middle) and the reading
  `Segmented`; then the comment, "Not applicable" and required switches as
  `SettingRow`s. A choice's options are `Field`s with up, down and remove
  `IconButton`s; the last option cannot be removed (`disabledReason`).
- **Open**: the Answers card (`n of N`, the rate, a thin green bar), the
  close date and *Move the close date* (`InstantDialog`); the items
  read-only, each with its labels and its switches as zinc badges. The
  course owner's Close is `danger-quiet` in the header and its confirmation
  says the close is final; an assistant reads a line instead.
- **Closed**: the Responses card, then the Results (`SurveyResultsSection`,
  F-SURV-22): one `ItemCard` per question, its prompt and "Answers: n",
  then its drawing (`ItemResult.tsx`), then its free texts. Under the
  minimum (the server sends the count and no item) or with nobody, an
  `EmptyState` says so and the items follow read-only as when open;
  nothing that promises a date. A question under its own minimum says its
  count and that there are too few to show the distribution.
  The primary is Present, from the minimum only; Export is a secondary
  menu of four links (responses and free texts, CSV and JSON).
- **The AI analysis** (`SurveyAnalysisSection`, F-SURV-38, ADR-153 §22)
  sits between the Responses card and the Results, from the minimum only.
  Its heading carries the one action, a `secondary` sm button (*Analyse
  with AI*, then *Analyse again*, which asks first through `useConfirm`,
  saying when the edits go too); Present stays the page's primary. Without
  a model the section is absent; under five free texts it shows its
  heading and one muted line saying why, no button; past the model's cap
  the launch's refusal says so under the button. Running: the button's
  spinner and a `role="status"` line, the view polled every 5 s; a
  failure is one danger line with its reason, the analysis before it
  kept. The text is a `Card`: the grading's blue *AI* badge, a zinc
  *Edited* one when edited, the date, and a ghost *Edit*; the text shown
  as stored (`whitespace-pre-wrap`, never Markdown), so an edited text
  reads as it was typed. Edit swaps it for a `Textarea` with Cancel and
  an explicit Save (no autosave: one text, saved whole).
- **The class synthesis** (`SurveySynthesisSection`, F-SURV-29, ADR-153
  §22, 2026-12-13) sits under the analysis, in the same shell
  (`SurveyAiTextSection`, which owns the heading, the lines, the launch
  and its confirmation, and the card; each kind adds its card's parts): a
  `Presentation` icon, the one `secondary` sm button in its heading
  (*Write with AI*, then *Write again*, which asks first and says the new
  one stays off the presentation), the same running and failed lines.
  Without a model or under the minimum it is absent; under `never` and
  under five texts shown, its heading and one muted line saying why. The
  text is a `Card` with the blue *AI* badge and the date, no *Edit*: in
  the badge row, right-aligned, the visible label *Show on the
  presentation* and a `Switch` (off by default; held with a tooltip once
  withdrawn, or while a new one is written if it is off: taking it off
  always works). Withdrawn: a `warning` `Alert` above the
  text says a comment it read is now hidden and that only a new one can
  be shown. Standing, a muted line counts the comments shown since that
  it does not cover. A text's mark in the Results reads it again.
- **The drawings** follow `mockups/survey-scale.html` and reuse `ui/bar.tsx`:
  a `diverging` scale is a `SegmentedBar` placed about a 2 px `fg` axis at
  the middle, each half reaching the next quarter above its larger side,
  in the diverging pair `warning`, `warning-light`, `muted`, `info-light`,
  `info` (amber against blue, never red against green: nobody is marked
  wrong); a `centered` one is `Bars`, the ideal middle `info`, the rest
  `info-light`. Under either, the three ends summed in one 12 px line,
  then a legend table (swatch, label, count, whole percent); beside it,
  from a 42 rem card (`@2xl:`), a dashed box with "Not applicable", "No
  answer" and the base of the shares. A choice is one row per option, its
  label and its count and share, over an 8 px `info` `SegmentedBar`.
- **The free texts** are a hairline list under a small-caps heading with
  their count ("Comments", "Other labels", "Answers"), each as written,
  its own item's answer a zinc `Badge` when the server sent one. Under
  `picked` and `all` each carries a neutral `ToggleChip` whose visible
  label and icon say the state: "Hidden" (outline, `EyeOff`, the text
  `fg-muted`) or "Shown to the class" (filled `fg`, `Eye`); its accessible
  name stays "Shown to the class", answered by `aria-pressed`, and the heading says how many are
  shown; under `never`, one muted line under the Results heading says so,
  and no chip. A chip whose mark is on its way is disabled; several marks
  may be in flight, and the results are read again when the last settles
  after another ran beside it.
- Open or closed, the comments setting is one muted line under the items'
  heading.
- **The presentation** (`/surveys/:id/present`, `SurveyPresentation.tsx`) is
  the correction projection's wall: the same strip (back, title, stepper,
  theme, full screen), dark by default, a snapped screen per question. The
  first screen is the title at 68 px, the close date, and the count of
  responses in large mono; a question is "Question n" and its count in
  small caps, the prompt at `clamp(26px,3.6vw,56px)` (two smaller steps by
  length), the page's drawing at the wall's density, then the texts the
  class sees at `clamp(17px,1.6vw,26px)`, no chip. No accent: walking the
  questions is its one action. It keeps no copy of its results: opened,
  by Present, the back button or a reload, it starts from its skeleton and
  reads afresh, so a text just hidden is never projected. A wall left open
  in another window reads afresh every 10 s and when it is focused, so a
  synthesis withdrawn or a text hidden there leaves it within seconds; the
  same reply keeps the same screen, and a screen that goes leaves the last
  one current.
  When the server serves the class synthesis, it is the last screen, its
  stepper chip *AI*: "Class synthesis" in small caps with the blue *AI* badge,
  the muted line "Written by an AI from the comments shown", then the
  text as stored at `clamp(17px,1.7vw,28px)`, at most 70 ch wide.
- **The preview** (`/surveys/:id/preview`, `SurveyPreview.tsx`, ADR-153
  §8 amended 2026-12-13): *Preview*, a secondary with an `Eye`, first in
  the header in every state (never the primary), stores the last edits as
  Duplicate does, then opens it in the same tab, as Present. The page is
  drawn outside the frame under the preview's `ModeBanner` ("Preview:
  answers are not saved", its one pill *Back to the survey*), in the
  shell's own column (`pageColumnVars`), no trail: the title, then the
  student's open face itself (`SurveyAnswerFace`, the component the
  student's page draws), choices kept in the tab, Send a `HeldButton`
  with the preview's reason. No status badge, no time left, no
  `SyncBadge`, no preview `Alert` (the banner says it). A draft without a
  close date says the notice's last sentence without the date.
- **Menu**: Duplicate (a `FormDialog` with the classroom `Select`, the
  current one preselected) and the course owner's Delete
  (`useSurveyActions`), the same in the "…" of the survey's row in its
  classroom's Activities.

## The survey, the student's side

`/surveys/:id` for a student (`survey/StudentSurveyPage.tsx`, ADR-153). What
it does for each reader, and when, is F-SURV-15; this section keeps the
visual rules. One page, never paged; its one primary is Send, in the card
after the last item, with the count answered beside it.

The notice is a `Card` before the first item, a shield beside its title, and
no button of its own: the items follow, in sections (`answerSections`;
ADR-153 §4 as amended 2026-12-14). Each intro starts a section: its Markdown
stands 12 px above, outside any card, and the items up to the next intro
share one `rounded-card` (`overflow-clip`, which rounds the corners without
making a scroll box, so a grid's head still sticks), a hairline between them
(`divide-y divide-line`); a section without items is its intro alone, and
sections stand 24 px apart. Each section's card is its own `ol` with an
explicit `role="list"` (WebKit drops the role of a list without bullets),
named by its intro (`aria-labelledby`) or "Questions" before the first one,
so a screen reader counts the section's questions and the intros read
between the lists. An item draws no card of its own: 16 px of padding (22 by
24 px from `sm`), then its header line, "Question n" in small caps and a
zinc Required badge, then the question as its fieldset's legend (16 px
semibold). "Clear my answer" ends the header line on the right, a 13 px
`fg-muted` text link, while a scale or a single choice has something chosen;
it precedes the question in the tab order, so it is described by the
question's legend. The radios of a required scale or single choice are
`required` (no form, so the browser never validates them): a screen reader
says so on entering the group.

A scale is a réglette (`mockups/survey-scale.html`, `ScalePoints`): five
points in a row at most 680 px wide, each a 22 px circle (1.5 px
`line-strong`, `surface` fill) with its label under it, the circles joined
by a 1 px `line-strong` line from the first centre to the last. Each point
is one label holding the native radio, hidden but reachable: the whole
column takes the click, `surface-2` on hover, the global focus ring. The
chosen circle takes a 6 px accent border (a ring round a light centre) and
its label `fg` semibold, so the choice reads with the accent stripped. The
labels of words are 12.5 px `fg-muted`, balanced: off the type scale, so
that five labels share the row and the longest agreement label holds in two
lines. The `faces` preset has no line and no circle: each face sits in a
round slot, 40 px, 44 px from a 36 rem item, `fg-muted` at rest; chosen, it
stays ink (`fg`, never the accent: a happy face drawn red reads as a
contradiction) on an `accent-soft` disc with a 2 px inset accent ring. Below
a 36 rem item (a container query, `@xl:`, so the layout follows the width
alone), a scale of words becomes a list of 48 px rows, the negative end on
top, the circle then its 14 px label, the line vertical; the faces stay a
row of five at every width, their labels free to wrap, 11.5 px, 12.5 px from
a 36 rem item. The reading of a scale (`diverging`, `centered`) belongs to
the results: no point is ever marked for the student. "Not applicable" is a
`Checkbox` after a dashed hairline as wide as the row, never a sixth point;
the comment is a `Textarea` with "Optional" as its hint, as wide as the row.

Consecutive scales sharing their scale are one grid (`ScaleGrid`,
`answerBlocks`; ADR-153 §3 as amended 2026-12-14), automatically: a run of
two or more with the same preset (custom: the same five labels), the same
"Not applicable", no comment and no line break in the prompt. The run is one
block of its section's card, with no card of its own: its head and its rows
span the card, inset 24 px as an item is. Its head row, sticky under the
banners and the top bar (`top-(--sticky-top)`) while the grid scrolls past,
gives the five labels once (12 px `fg-muted`, centred, balanced; faces with
their pictogram above, the pictograms aligned, and "Not applicable" then on
the line of their words) over a hairline; a row's controls keep a scroll
margin taller than the head, so the focus never lands under it; each
statement is a row under a hairline: its number (12 px semibold `fg-faint`),
its prompt (14 px, 500), its Required badge and its `FieldError` under it,
then five 92 px columns each holding the 22 px `PointMark` (no line) in a 48
px target, `surface-2` on hover, then "Not applicable" in a column of its
own behind a dashed rule, then a reserved 36 px column where a small eraser
`IconButton`, "Clear my answer to question n", shows while the row is
answered. A row is a radio group named by its prompt (Required and the error
in its description), each radio named by its column head alone: one Tab stop
per row, the arrows within it. A missing row is marked by its own 2 px
`danger` rule at its left, as a missing item is (`MISSING_RULE`), never the
card, and carries the item's DOM id, so Send puts the reader on its first
point. A section's list has one `li` per grid, so a screen reader counts
fewer list items than questions; the rows' numbers stay the questions'. The
grid needs an 836 px box (a 200 px prompt, five columns, "Not applicable",
the clear, the 24 px inset on both sides), measured on the element; below it
each item is its own réglette, an ordinary item of the same card, exactly as
alone, and a swap between the two gives the focus back to the same item's
same control.

A choice is a list of answer cards (48 px tall, `rounded-field`, the
native input hidden but reachable), a dot for one answer and a square box
for several, "Other" last; the chosen card takes the accent border, a 1 px
accent ring and `accent-soft`. A free text is a `Textarea` with its
`n / max`. An intro is Markdown between the cards, above its section's.

A missing item takes its own 2 px `danger` rule at its left, in its padding
(`MISSING_RULE`, the grid row's too; `CanvasText` under forced colours),
never its card's border, and its message under the question (`FieldError`,
named by its controls); the line above Send is an `ErrorText`. The header
carries the trail, the card's status badge in the same words (none to a
preview), the time left and the `SyncBadge` while the student answers. Sent
is a success `Alert` in Send's place. A preview and an impersonation each
open with a neutral `Alert` (an eye); Send is a `HeldButton` with its
reason. Scheduled and closed are an `EmptyState` under the header; a `410`
met while answering keeps the items, disabled, under a warning `Alert`.

The card among the student's Activities is `student/SurveyRow.tsx` (an
`ActivityRow`, a heart-bubble kind icon). Its badge is short and lowercase,
in the cards' one tone rule: amber "to answer" or "in progress", green
"sent", zinc "not sent" once closed; none while scheduled. An impersonation
reads "sent" or "not sent" only, and a staff seat's preview no badge; both
get View, never the accent. Its button is secondary once sent, nothing
being owed.

## The pool's concept map (Concepts tab, "Map")

A drill-down treemap of the pool's concepts (`pool/ConceptMap.tsx`, view
model in `pool/conceptMap.ts`, layout in `pool/treemap.ts`, ADR-116): ONE
level of the vocabulary's hierarchy per view, each cell's AREA its covered
count — its questions and those of its narrower concepts, what its click
opens. A question on two siblings counts in both, so a level's areas are
never nested in the parent's. The area is the whole message, so the chart has
no colour: every cell is `surface` (`surface-2` on hover) and the hairlines
between them are the box's `line` fill showing through a 1 px gap — the
hairline language of a table, not a border per cell, which would draw them
2 px where two cells meet.

- **The levels**: the root draws the top concepts (a broader concept no
  question carries included, as a grouping), never an "itself" cell. A
  concept's level draws its narrower concepts and, when some of its questions
  are on none of them, an **"itself"** cell ("Itself" in `fg-muted`, then that
  count). A concept with several broader ones is drawn under each, never twice
  in one level. The path is in the address (`?at=`, the ids from the top).
- **The trail** above the box, at its left: the map's trail is the
  `Breadcrumb` with `current="location"` ("Path in the concept map"), "All
  concepts" then the path NAVIGATED (not a structural trail: it lives in the
  tab, never in the page's eyebrow). Each level is a real link, the address
  with `?at=` cut there; the current one is `aria-current="location"`. Below
  `sm` it is "‹ Parent" and the current name: no heading sits below it to
  name the level.
- **The link**: at a concept level, one secondary button at the trail's
  right, "Show its n questions", opens the concept's questions; the root has
  none. The row wraps, so on a phone it goes under the trail.
- **The box**: the page's width, 288 px tall on a phone and 416 px from
  `sm`, `rounded-card` with a `line` border. It is measured, so the layout
  runs on its real aspect and a square cell stays square. A level of one cell
  fills it. While the map loads, a `Skeleton` of the box's size holds its
  place; a failure is a `QueryError` with its retry.
- **A cell is a button**, in reading order (top to bottom, then left to
  right; the first is the largest, top left): the concept's name at 13 px /
  600, a `ChevronRight` in `fg-faint` after it when the cell zooms (decoration,
  `aria-hidden`), the count in `fg-muted` at 12 px, and for a proposed concept
  the word at 11 px in `fg-faint` — a status said by text, never by a hue.
  Under 44 × 40 px only the count is drawn. Its accessible name and `title`
  start with the visible words and say what the click does ("Zoom in", "Show
  its questions").
  A cell with narrower concepts zooms; a leaf and the "itself" cell open the
  Questions tab filtered on the concept. The box clips, so the focus ring is
  drawn INSIDE the cell (`-2px` offset) instead of the usual 2 px outside,
  which an edge cell would lose.
- **Focus**: after a zoom in, the first cell of the new level, inside the
  box's `role="group"` named by the level; after a step back up the trail,
  the cell of the concept just left.
- **The caption** under the box says an area is proportional to its number of
  questions, narrower concepts included, and that a question with two
  concepts counts in both.

## The activity heatmap (Administration, Activity tab)

`AdminActivity.tsx` (F-ADMIN-09, ADR-107): an observation screen, no action;
its one control is a `Segmented` (Everyone / Students / Staff) on the grid's
card. A row of four `Stat` tiles above it (active now, last 24 hours, last 7
days, each "n students · n staff"; the students' off-hours share, its window
written in its hint).

- **The grid is a real table**: seven dated rows (today last, in `fg` and
  600), 24 hour columns, `table-fixed`, 2 px `border-spacing` as the gap
  between cells, 28 px rows, 3 px radius. A screen reader reads each figure
  under its day and hour; the `title` of a cell says it in a sentence.
- **One sequential hue**: `--heat-1..5`, `info` mixed into `surface` in five
  steps, re-cut for the dark theme. The step is the cell's share of the
  grid's largest cell, rounded up; an empty hour is `surface-2`. Ink held to
  4.5:1 on every step: `fg` on steps 1–3, `--heat-ink-4` on step 4 (`fg` in
  light, `on-fill` in dark), `on-fill` on step 5. Every non-empty cell
  prints its count (11 px, tabular).
- **Off-hours are a texture, not a colour**: a 135° hatch of `fg` at 11 %
  over whatever the cell holds, so a busy evening keeps its blue and its
  figure; the legend names the window and the time zone.
- **The week per hour** closes the table as a `tfoot` row of bars on the
  same columns (`heat-4`, 40 px), so it aligns by construction.
- **Narrow screens**: the table keeps a 46 rem minimum and scrolls inside
  its card; the page never scrolls sideways.
- **One component** (`ui/heatmap.tsx`: `HeatTable` for any columns,
  `HourHeatmap` its 24-hour case, `HeatLegend`) draws it wherever it
  appears; a repository's weeks use `HeatTable` (ADR-137). The classroom's Drill tab uses it too (ADR-041 §8,
  amendment of 2026-10-14): seven weekday rows, Monday first, none set apart,
  the last 30 days folded on one week, no `tfoot`; under the table of
  students, and in a student's sheet below the weekly charts. Its
  off-hours share is one line above the grid, not a `Stat`; no review in 30
  days is that one line instead of a grid.
- **Compact** (`compact`), for a sheet: the 24 hours fit the box instead of
  scrolling — no minimum width, 20 px rows, a 40 px day column, an hour
  label every three hours, 10 px figures printed only when the grid's own
  box is at least 32 rem (`@container`, `@lg:`); below that the cells are
  colour and hatch only, and their title and screen-reader text keep the
  figure. The student's sheet uses it; the admin and roster grids do not.

## Class insights (ADR-150)

`/classrooms/:id/grades/insights` (`src/insights/`): a classroom's statistics
for its staff, reached by the Grades tab's secondary **Explore statistics**
(left of Export CSV, which stays the tab's one primary). A READING page, as
the Drill tab: no primary in its header, which holds the title, the "?"
and the **Hide names** switch. One scrolling page under `SectionHeading`s:
the tiles, Evolution (its chart, then the exercises' table), Associations,
then Students last: a roster of a hundred would push the associations out
of reach. The five states: `PageSkeleton`, `PageError` with Retry, an
`EmptyState` without a student seat (its one action opens the roster), and
without a released column one sentence each in Evolution and Associations
while the tiles, the exercises and the students stand.

- **Tiles**: the `Stat` tile of the project page, 2 columns on a phone, 4
  from `lg` (3 without the drill): the class mean (the components' means as
  its hint), "x / n" passing on the mean, the exercises handed in over
  students × exercises, the students who practised in 30 days (the opted
  out in the hint); each share a 48 px `RingChart`, `success` over the
  track.
- **`SpreadChart`** (`charts/SpreadChart.tsx`): columns in date order, on
  the grade scale with the dashed pass line (`charts/plot.tsx`, shared with
  the scatter). Per column a 24 px box from the first to the third quartile
  (2 px border of the column's colour over a 16 % tint of it), a 3 px
  median across it, a 2 px whisker with caps from the lowest to the highest
  grade, the mean a 10 px `fg-muted` dot ringed in `surface`, the means
  joined by a 1.5 px `fg-muted` line. A column's colour is its component's
  slot in the product's categorical order (`CATEGORICAL_HUES` of
  `@quiz/ui`, the cloze groups' too: `--chart-1, 2, 7, 5, 4, 3`, never the
  verdict's green and red); without components, every column is the
  neutral ink. A column out of the mean is drawn at 35 % and its bubble
  says so. Positioned in percent with one stretched SVG (non-scaling
  strokes) for the lines, so it holds at every width; under 5 rem per
  column it scrolls inside its card. Each column is a button (opens the
  exam's results or the project page), its sentence the bubble on hover
  and focus and its accessible name. The followed student is a 2 px `fg`
  line with 12 px rings; an absence (`a1.0`) or an excuse (`-`) is a mono
  chip at the column's foot and breaks the line: never drawn as the 1.0 it
  counts as. The chart draws its legend itself from the words it is given,
  with its own shapes (`ChartLegend` of `ui/bar.tsx`, the bar charts'
  too): the components, the box, the whisker, the mean, the pass mark,
  "Out of the mean" when one is, and the student. Both charts publish their
  figures through `ChartTable`, the hidden table every chart shares.
- **`Scatter`** (`charts/Scatter.tsx`): a count across, a grade up. Pairs
  at the same count and the same quarter of a grade are ONE `info` dot
  (a dot is wider than a tenth of a grade on a 288 px plot), its area
  growing with them (9 px for one, 22 at most), the count in `on-fill`
  10 px, each student's own grade in its bubble; never a random jitter, so
  the picture is the same at every render. The
  split between the two halves is a dashed `fg-muted` line half-way past
  the server's threshold floored to a count (a count is an integer: the
  sentences say "more than 2" and "2 or fewer", never "2.5"); each half's
  mean a 2 px `fg` segment over its part, its grade in a `surface` chip
  above its end at the split, where the dots (on whole counts) leave room.
  The binning, the split and the segments are one pure function
  (`insights/scatterModel.ts`). The followed student's dot is ringed in `fg`, drawn
  on top. Every dot is focusable (`role="img"`), its bubble and name the
  students and both values.
- **The matrix of associations**: a real table, an effort per row (sticky
  label) and a result per column (the mean, each component, each released
  exam; the head cut to its short title, whole in its bubble). A cell is a
  button holding the coefficient to two decimals with its sign always
  written (a plus, or the typographic minus U+2212). A positive one is
  tinted on the heat ramp by its strength (`heatCell(heatStep(|rho|, 1))`
  of `ui/heatmap.tsx`); a negative one never shares that blue: it stands on
  the neutral surfaces, `surface-2` under 0.4 and `surface-3` from it, in
  `fg`. So the hue says the sign and the sign is written, never colour
  alone. No coefficient (under 15 pairs, or no variance, its bubble saying
  which): a dashed `line-strong` hairline around a faint `—`. The
  selected cell is ringed in `fg`; it opens the scatter in a card beside
  its sentences (two halves, the coefficient with its n, who was left out),
  stacked under `lg`. One 13 px muted line closes the section: a link is no
  cause, a class a small sample.
- **Tables**: the exercises (title, due date, a 6 px `info` `SegmentedBar`
  with "n of N", retakes, after the due date) and the students (at most
  seven columns, sortable by `TableHead`, roster order until a head is
  pressed; the drill's two only where it is active; an opted-out student's
  drill cells a dash whose bubble says why) are row cards on a phone. No
  rank, no percentile, no "top" anywhere.
- **Following a student**: pressing a row follows them (`aria-current`,
  `surface-2`), pressing it again lets go; the choice is in the address
  (`?student=`). A strip pinned at `--sticky-top` names them with their
  mean and a chip to let go.
- **Hide names**: names are shown by default (product owner: a staff
  working page, like the gradebook); the switch, remembered per browser,
  puts the student's opaque handle wherever a name stands — the table, the
  strip, the bubbles, the hidden tables, every attribute — and lists the
  students by handle there (the table's default order and its name sort,
  a dot's bubble), so the order of the codes never spells the roster. With names
  shown, the handle sits beside the name as a 11 px mono chip on
  `surface-3`, so a report written with handles can be read back.

### The unlock of the rows (ADR-151)

`/classrooms/:id/grades/insights/unlock?connection=…`
(`insights/InsightsUnlockPage.tsx`): the link an AI assistant hands the
teacher when it asks for the students' rows. Unlike the Statistics page it
HAS one primary action, **Unlock**, at the foot of one reading column
(`max-w-180`), Cancel (secondary, back to the Statistics page) at its left.
One hairline card, its blocks divided by hairlines: who asks (a 36 px
`surface-2` disc with `Bot` for a connected assistant or `KeyRound` for an
API token, the name in 16 px semibold with its kind as a `zinc` badge (one
`ConnectionName`, the list's too), the day it was connected or the token
created, and a faint line saying the name is the assistant's own claim or
the token's), the classroom and course; what it will read
(rows under codes, no name, no address; the codes those of the Statistics
page); the reminder, a `warning` `Alert` whose sentences are one key each
(their wording is owed to the data protection officer, and replaced key by
key); the duration, a `Segmented` of 1 hour, 24 hours, 7 days,
`INSIGHTS_UNLOCK_DEFAULT` preselected. Granted, a `success` `Alert` above
the card says until when, to ask the assistant again, and links to the
Statistics page; the buttons go. A staff member who is not the course's
Teacher role (`useClassroomOwner`, the one role mechanism of the page and
the list) reads the request and one muted sentence in place of the
buttons, which wait while the role is unknown; Super Powers without a seat
read owner in the course list, so the server's `owner_required` is worded
in place. A link that names no connection of the caller's, a disconnected
one, a course off the caller's staff (all `404`), or a missing or malformed
connection (refused without a request), is one `EmptyState` with the way
back. No accent but Unlock.

The Statistics page closes on **Unlocked assistants** (`UnlocksSection`),
absent while there is none: one hairline row per standing unlock, the kind's
icon, the name, its kind badge, "Unlocked by … until …", and **Revoke**, a
`secondary` `sm` button, for a teacher of the course only. Revoke asks
nothing first: rule 3 of the quiz-ui skill keeps `useConfirm` for what
destroys or cannot be undone, and a revocation destroys no work, only
narrows what an assistant reads, and the same link unlocks again. A toast
says the assistant no longer reads the rows.

## Correction projection (the graded evaluation on a beamer)

`/evaluations/:id/correction` (`results/CorrectionProjection.tsx`, ADR-033):
the Results "Questions" tab on the wall. It takes the projection's
`clamp()` scale and its dark-by-default theme. The wall itself (the
strip, the snapped screens and their footers, the keys, theme and full
screen) is `ui/projectionWall.tsx`, shared with the survey's presentation;
it words its own controls and the common keys (`wall.*`), and each screen
adds its way back and its own keys (the correction's R and E). A move scrolls the wall's own box, never the
document (`scrollIntoView` would scroll the document too and take the
sticky strip away).

- **One screen per question**, snapped, under a 64 px sticky strip: the way
  back, the title, a stepper of question numbers only, the controls. The one
  primary action is "Reveal the answers" (R).
- **Head**: "Question n · type · points" (never the internal name), a 10 px
  bar of the class with its legend (the same list of parts), and the success
  rate in large mono with a half-size `%`, "out of n papers" under it.
- **Thin bars are the one reading** (`SegmentedBar`, `ui/bar.tsx`): 8 px per
  choice or test case, 6 px under a cloze blank. A choice's bar is the share
  of the papers that ticked it and a test case's its passes, each with its
  figure at the right (tabular, like a short answer's row, whose count is the
  row's content). Every bar also speaks in the hover and focus bubble and its
  accessible name, one sentence built from the parts ("wrong: 4 · no
  answer: 1", "correct answer · ticked: 13"), so colour is never its only
  reading.
- **Colours**: full credit `success`, partial `success` hatched over the
  track, wrong `danger`, no answer `warning`. Red, unlike the poll donut,
  because a graded paper marks answers wrong (ADR-033); colour is never
  alone — 2 px gaps, texture for partial, a fixed order, the figures in words.
  A choice's bar is ONE part: `success` on a key, `danger` on a distractor,
  the rest the track; a blank's is right `success` and wrong `danger` over
  the track, an empty blank being the track too. Amber, the absence, is never
  a part of either — a choice nobody ticked is not a choice left blank.
- **The key is not framed**: a key's letter is filled `success` / `on-fill`, a
  distractor's is `danger-soft` / `danger` with its text in `fg-muted`.
- **Hidden first**: a choice's bar keeps its length in `muted` and says
  "ticked" only (how the room voted, which the ticks alone do not tell the
  key from), its letter stays neutral; a blank keeps its width without ink
  over one muted length, the share that filled it in — the right / wrong
  split IS the key; a program shows, captioned "Starting code", the template
  the class started from on `surface-2`, and the reveal fills in its
  regions with the reference (captioned "Reference solution", whole, its
  locked text around its pieces); a program with no template keeps the
  reference hatched `surface-2` / `surface-3`, and says in its caption that
  it is hidden — never an unnamed grey field. A categorize board shows its
  cards above empty columns; revealed, each card sits in its key's column
  (`success-soft` / `success`, numbered when the order counts), the
  distractors above, "in no column". An essay's model answer (never its
  rubric) appears at the reveal. A drawing — a diagram, a schematic, a
  program of blocks — stands in one frame (`KeyFrame`, `@quiz/ui`) of a fixed
  height, `clamp(240px, min(56vh, 70vw), 760px)` on the wall and 320 px on
  the page: hidden, it holds what the class started from on `surface-2`
  (a diagram's starter, a program of blocks' starter), captioned "Starting
  diagram" / "Starting program", or it is hatched like a program with no
  template; revealed, the reference on `surface`. Never the counts of a
  diagram's elements, never a hidden warehouse. A program of blocks is text
  on the wall (`pseudoCode`, `clamp(16px,1.5vw,22px)` mono), the visible
  warehouses as thumbnails under the bars of their passes; the page draws
  the read-only workspace. R reveals; E adds the explanation, only where
  there is one.
- **The same pieces on the page**: the Results "Questions" tab draws them
  with the `page` density, always revealed. The sizes of both densities
  live in three places, each once: those the host and the keys share
  (count, answer, note, caption, a program's two columns) in
  `CORRECTION_SCALE` of `@quiz/ui`, those only the host draws (prompt,
  answer row, test case) in `SCALE` of `results/CorrectionQuestion.tsx`, and
  those only one type draws (an mcq's choice row and letter, a cloze's text,
  a program's code) in that type's `Key.tsx`; a drawing's frame, shared by
  three keys, in `KeyFrame`. A type with an answer key of its own
  (a type that declares `QuestionTypeClient.Key`, ADR-109) is drawn whole by
  it, the host lending it the test cases' bars; any other type keeps its own
  review for the statement and gets the answer groups below it. "Present",
  in the Results header beside "Grading panel", opens this screen once the
  evaluation is over.
- **An exercise's correction, published while it runs** (ADR-050): a
  tertiary action, so it sits in the live header's overflow (`Actions` with
  `menu`, one item whichever state, so the header keeps its shape) —
  "Publish the correction" before, "Present the correction" after, with a
  zinc badge beside the state saying it is published. Its confirmation is
  the plain `useConfirm` dialog, not `danger`: it is irreversible but
  destroys nothing; the last line says so. The projection's header adds, in
  13 px muted, "Handed in so far: n" while the exercise is open — worded apart from a question's "out of n papers", which counts graded answers only.

## Voice

Sentence case everywhere. Buttons start with a verb ("Create question",
"Publish"). Status words are lowercase in badges. Every surface, teacher and
student alike, goes through `t()` with an `en` and an `fr` entry (N-I18N-01).

The two languages are WRITTEN, never translated: the French of a key is the
sentence a French-speaking teacher in Yverdon would write for that place, not
the English rendered word for word. Both are written short, at the same time,
by the same person, before the component is styled. The words are those of
the interface glossary, `docs/spec/01-glossaire-et-domaine.md` §1.5, in
both languages; the i18n lint (`src/i18n/copy.test.ts`, N-I18N-04) refuses
what it can detect of the rules below. This rule is for the written
languages, English and French; a translated language (German, Italian) is
drafted from the English and tracked for review, by ADR-140.

- **A label is a label.** A heading, an option, a badge or a condition is a
  noun phrase ("Sorties de page enregistrées"), never a sentence with a
  verb and a subject ("Quitter la page … sont enregistrés"), never a
  question. A button is a verb. Ceilings: a button 24 characters, a tab or
  a segmented option 18, a badge 14, a column header 16, a `.desc`, `.hint`
  or `.help` 110, a toast 80. A string over its ceiling is a finding, not
  a wrapping problem; `src/i18n/copy.test.ts` enforces the ones a key's
  suffix lets it see.
- **A sub-text earns its place.** A `.desc`, `.hint`, `.body` or `.help`
  exists only when it carries a fact the label does not: a consequence, a
  limit, a number. It never restates the label ("Projet publié" / "Un
  projet de votre classe est publié"), never defends a choice ("Les valeurs
  par défaut conviennent à la plupart des évaluations"), never reassures
  ("Rien n'est bloqué", "Rien n'est supprimé", "Vous pouvez revenir à tout
  moment"), never repeats a sentence another key already says on the same
  screen. One sentence; two when the second is a number or a limit.
  `SettingRow`'s `desc` is optional: drop the prop rather than fill it.
- **Plain prose.** Short sentences. No em-dash aside, no semicolon chain,
  no triad, no rhetorical contrast ("des suggestions, jamais des décisions"),
  no "ne … que" twist where a positive sentence says it, no "jamais … ni".
  Vouvoiement. Neutral register, the same for students, teachers and the
  coach's bubbles: no "Prêt ?", no "ça", no exclamation.
- **No generic masculine.** "L'étudiant … il" becomes "les étudiants", a
  passive, an infinitive or the thing itself ("la place est prise à la
  première connexion"). A sentence about a named person never guesses their
  gender ("Plus aucune réponse ne sera acceptée", not "Il ne pourra plus").
- **One word per concept** (§1.5): banque, sondage, notion, correction /
  corrigé / réponse attendue, points / note / score, verrou (an
  evaluation's checkpoint) / point de contrôle (a project's), salle
  d'attente, bloc-notes, modèle (a template) / IA (never LLM nor "modèle"
  for the model), exécuteur, équipe enseignante, réglages, modifier,
  enregistrer, rendre / publier, figé / verrouillé. The student never reads
  an internal word: no "anneau", no "runner", no "jalon".
- **French typography.** Straight apostrophe (`'`), guillemets « » with a
  narrow no-break space inside, a narrow no-break space (U+202F) before
  `:` `;` `?` `!`, "p. ex.", a plural key (`.one` / `.many`) rather than
  "(s)", "recorriger" without a hyphen, "par défaut", "cliquez sur".
- **English** keeps the same ceilings and the same ban on filler: the
  verbosity of the French came from the English source. Sentence case,
  serial comma, no em-dash aside either. The spelling is British: colour,
  favourite, recognise, cancelled, and "practise" for the verb ("Practise
  anyway") beside "practice" for the noun ("Practice with instant
  feedback"). A report of "Practise" as a typo is not one (#987).

## The bottom bar (phone)

A student opens the app on a phone far more often than a teacher does, and
reaches for it with a thumb; a teacher's real use of a phone is launching or
following a poll. So under `lg` — the frame's own breakpoint, where
the sidebar gives way to the top bar; between `lg` and `xl` the sidebar only
folds to its icons — both UIs get a bar at the bottom: ONE component
(`BottomNav.tsx`, rules in `bottomNavSlots.ts`), two sets of slots.

- **The student's slots** for a student, or a teacher in student view, who
  is looking at exactly what a student gets; **the teacher's slots** in the
  teacher UI.
- **Navigation, never an action.** No slot wears the accent fill; the current
  one is the sidebar's selection (an `accent` icon on an `accent-soft`
  pill), so the screen's one primary button is still the one
  red FILL on it (invariant 2).
- **Slots**, each an icon alone (24 px; the label is for a screen reader,
  `sr-only`: four or five icons met every day need no caption, and captions
  make the bar heavy),
  sharing the width equally.
- **The student's**: Activities (the home, "Open now"), Courses (the student's
  classrooms, `/courses`, and lit on a classroom's pages — F-ORG-14, D07),
  Grades (the student's finished work, `/grades`, and lit on a feedback
  page), Profile (the settings), and Drill (`/drill`) in the MIDDLE.
  Every slot is a route, never an anchor of the home, which has no Past
  section: past work is the Grades page.
- **The teacher's**, with the teacher sidebar's icons: Activities
  (`/activities`, lit on a project and on an evaluation's results too),
  Courses (the home, lit on a course, a template and the pools, which a
  phone reaches from a course: there is no Pools slot), **Polls** in the
  MIDDLE (`/polls`, the launcher, lit on a brainstorm's moderation board),
  Classrooms (`/classrooms`, the sidebar's "right now" list as a page of its
  own, `course/ClassroomsPage.tsx`, lit on every page of a classroom) and
  Profile (the settings). Polls is a navigation slot, never "New poll": the
  launcher's own "Launch" stays the one accent fill of its screen
  (invariant 2), and the slot is drawn like the others.
- **Administration lives under Profile on a phone.** For an admin in the
  teacher UI, the settings page opens on an "Administration" row (under
  `lg` only) leading to `/admin`, which lights Profile; the desktop sidebar
  keeps its Administration row. Admin on a phone is rare, and five slots
  are the most a bar holds. The Teacher | Student switch is a row there
  too, beside the top bar's: it is about the person, like the theme.
- **Drill is drawn only when it leads somewhere**: for a student with at
  least one classroom whose drill is on (`visibleSlots`); the four others
  share the width otherwise. Its label is the page's title, `nav.drill`, in
  the bar and the sidebar alike: the feature is "Entraînement" everywhere
  in French (glossary §1.5); in the bar it is what a screen reader
  announces.
- **The desktop sidebar mirrors the bar** (D07). The student's sidebar rows are the bar's slots, in the
  bar's order and under the same conditions, minus Profile, which is the
  account menu's at the foot of the sidebar: Activities, Courses, Drill,
  Grades (`sidebarSlots`). They take the slots' icons, lead where the slots
  lead, and the lit row is the bar's (the route's `bottomSlot`), not a
  sidebar section: those stay the teacher's.
- **The badge is a dot, never a count.** "Today's drill is available"
  (ADR-041 §6) is an 8 px `accent` dot on the icon's top right, ringed in
  `canvas` so it reads on the lit pill too, with the words for a screen
  reader. The sidebar row carries the same dot as its trailing mark. A
  number of cards left would be a streak by another name, which the product
  rules out; the accent is right because the dot points at the one
  thing to do there, like the primary it leads to.
- **Shape.** It floats, the way a phone's own apps draw it:
  a 56 px `rounded-full` pill, 16 px in from the sides (at most `max-w-sm`),
  lifted off the bottom edge by `--bottom-nav-gap` — 12 px, or the iOS
  home-indicator inset less 8 px when that is larger, so the pill tucks into
  the inset rather than stacking on it. `surface` at 85 % with a blur, a
  hairline all round and the popover shadow: it is a floating layer, not page
  flow. The lit slot is a 44 px `accent-soft` pill under an `accent` icon
  drawn a little heavier. `--bottom-nav-h` is the whole band it covers
  (pill, gap and 8 px of air) while it is in the page (pure CSS,
  `:root:has(nav[data-bottom-dock])` under `lg`; zero otherwise): a spacer
  under the page, the toast stack and a list's floating selection bar (the
  pool's bulk actions, `SelectionBar`) read it, so neither the end of a page,
  a toast nor the bulk bar is ever behind the bar. On a page with a floating
  action button the spacer grows by `--fab-h` too (below).
  An anchor (a journal heading) lands under the sticky top bar through one
  `scroll-padding-top` on the root, from `--topbar-h`.
- **Where it is drawn: an allowlist**, the views the route table gives a
  `bottomSlot` for the UI on screen (`routePaths.ts`, `{ student, teacher }`;
  the student's: the home, the Grades page, a feedback page, the settings,
  the drill, the Courses and a classroom's pages) and nothing else. Hidden on
  the attempt (lobby and player), the poll join page, every projection and
  preview, a SEB-confined page, and any screen with a sticky bottom bar of its
  own (the player's, PollJoin's "Send", the launch step's dock): two bars at
  the bottom fight for the thumb, and the one that is the screen's action must
  win. In the teacher UI, also hidden on its full-screen working surfaces:
  the live dashboard, the question editor (it autosaves; Publish is in its
  header), the
  evaluation's configuration (whose last step is the launch dock) and the
  grading screen. A new page does not get the bar until its route has a slot
  for its UI; a teacher screen without one keeps the drawer.
- **No repeats.** Where the bar shows, in either UI, the top bar loses the
  drawer's trigger (the drawer held the home, which the bar and the wordmark
  both reach) and the avatar menu loses Settings (the Profile slot). The avatar stays, for
  what is about the person: the inbox, the theme, signing out.
- A `<nav>` named "Main navigation", `aria-current="page"` on the lit slot,
  real links (a long press or a modified click opens the address).

## The floating action button (phone)

On a phone the header's action row is at the top, out of the thumb's reach.
So a screen's one primary action, WHEN IT CREATES something on a list page,
moves to a floating action button at the bottom right under `lg`
(`ui/fab.tsx`).

- **One mechanism.** `PageHeader` takes a singular `primary` (`{ icon,
  label, onClick, coach? }`): from `lg` it is the accent button of the
  action row (after `actions`, before "?" and "…"); under `lg` the header
  leaves it out and renders the `Fab` (a portal) instead. A screen cannot
  have two. `coach` is the `data-coach` target, carried by whichever is drawn,
  so a tour finds it on either.
- **Where.** Teacher screens only (a student has no creation primary): the
  courses home (New course), the pools (New pool), a pool's questions (New
  question) and a course's tabs whose primary creates (New classroom, New
  template, Add condition, Add a staff member). Link a pool is a menu and
  stays in the row. Never on a form or a flow (save, submit, launch: the
  sticky bottom action bar), never a destructive action, never a primary
  that is not a creation — the polls launcher's "Launch" stays in its header.
  On the courses home and the pools, while the list is empty, the screen
  passes no `primary` at all: the empty state's button is the one action,
  and there is no FAB. A pool's FAB is on its Questions tab only.
- **Shape.** A 56 px `rounded-full` in the `accent` fill (it IS the screen's
  primary, the one red fill), `on-fill` ink, the overlay shadow: a floating
  layer. 16 px from the right edge, 16 px above the bottom bar
  (`bottom: calc(var(--bottom-nav-h) + 16px)`), on `Z.tool`: over the page
  and its sticky bars, under the coach and every dialog.
- **Extended, then a circle.** At the top of the page it shows the 24 px
  icon and its label (15 px semibold), so the action reads in words; once
  the page scrolls (past 8 px) the label folds away (200 ms, the panel
  easing; no animation under `prefers-reduced-motion`) and the circle
  stays. Scrolled back to the top, the label returns. The `aria-label` is
  always the label.
- **Focus order.** The FAB is a portal at the end of `body`: a keyboard or a
  screen reader reaches it last, after the page and the bottom bar.
- **Collisions.** `--fab-h` (3.5 rem and its 1 rem of air) is set only while
  a FAB is up (`style.css`, `:root:has([data-fab])`, under `lg`), as
  `--bottom-nav-h` is for the bar:
  - the toasts rise above it;
  - the help assistant's button (a tool dock) sits ABOVE it, and its panel
    with it: the primary keeps the place nearest the thumb (on a phone held
    in the hand there is no assistant, and its `--tool-dock-h` is zero);
  - the page's end spacer grows by it, so the last row's actions are never
    behind it;
  - the coach treats it as a bottom dock (`data-bottom-dock` on a wrapper
    that reaches the window's edge): no bubble covers it;
  - while a list's selection bar is up (`data-bulk-bar`, the pool's bulk
    actions), the FAB steps aside and `--fab-h` falls back to zero: the bar
    spans the bottom edge there and the selection is the task of the moment.
- **Low screens.** A phone in landscape keeps the FAB where it is; what
  gives way there is what would stack on it: the toasts move to the top and
  the assistant's panel becomes a sheet ("Low screens", below).

## Low screens (#450)

A low screen is under `lg` and at most 480 px tall (`useLowScreen`,
`ui/layers.tsx`): a phone in landscape, about 390 px of window, 330 on iOS
once its own bars are drawn. The bottom right holds the bottom bar, a FAB
and a tool dock there, so nothing more stacks on them:

- **Toasts go to the top** — every toast, not only the `top` corner's
  (`notify.tsx`). A toast may cover the top bar's avatar for its 6 s; that
  beats covering the actions at the bottom.
- **The help assistant opens as a sheet** (a narrow window with a mouse: on a
  phone held in the hand there is no assistant at all): full width, the window's height
  less a 12 px strip of the page, its top corners rounded, over a dimmed
  page — the bottom sheet of `Sheet` under `lg`. Above the docks, the
  floating panel had a few lines left (about 98 px at 844×390, 40 on iOS).
  The sheet is MODAL: focus trapped, the page's scroll locked, Escape or the
  cross closes it and focus returns to the button. This is the one
  deliberate exception to the non-modal panel of ADR-080 (§7, amendment of
  2026-10-13): reading the page behind a 40 px chat is not an option, and
  the conversation itself survives the close. No click on the dimmed strip
  closes it, as for a form sheet: the draft would go. A phone held upright
  gets the same sheet ("The help assistant", below).
- The page's end spacer is the same as everywhere: `--bottom-nav-h`,
  `--fab-h` and `--tool-dock-h` together (`Shell.tsx`).

## The question editor on a phone (#450)

A teacher edits on a computer; a phone is for a quick fix seen in class or
on the train. What the editor supports at 390 px:

- **Editable**: the statement, the choices (an MCQ's choice puts its handle
  and its actions on a line under its text, under `sm`, so the text keeps
  the row's width), the properties, the explanation, the student preview
  and **Publish** (in the header). The editor autosaves; there is no save
  bar.
- **Canvas editors** — circuit, diagram, blocks, code — are shown, not
  designed for a phone: the circuit and the diagram are edited through
  **Expand** (the full-screen layer, `EditorExpandLayer`), since their
  canvas and toolbars need the whole window; the blocks workspace and the
  code editor have no Expand yet and stay in the page's width. Making all
  four comfortable on a phone is a backlog item, not a promise.
- The assistant's button stays over the page; the end spacer
  (`--tool-dock-h`) keeps the last control of the page, a diagram's
  Expand among them, clear of it.

## The student's "Coming up", by day

The home and a classroom's page group their Coming up section by the day
each card opens (`UpcomingByDay` in
`student/cards.tsx`, the rule `groupByDay` of `@quiz/domain`): Today,
Tomorrow, This week, Later, an empty day not drawn. The day is a
sub-heading INSIDE the section, never a second `SectionHeading`: an `h3` at
14 px semibold, `fg` for Today and `fg-muted` for the others — the teacher
schedule's week heading (`activities/views.tsx`), where this week is the
one in `fg`. 8 px from the heading to its cards, 12 between the cards as
everywhere on the page, 20 between two days, 32 between sections. The cards
are the activity cards below and carry no button, so the accent rule of
the page (`mostUrgent`, one red fill) is untouched; their kind is an icon
and a project's status badge is not drawn until it starts. No calendar or week grid until
the projects bring deadlines (D07).

## The student's activity card

One grammar for every card of the student's home and classroom page — an
evaluation, a poll, a project, a group set, the drill (`ActivityRow` in
`student/ActivityRow.tsx`):

- A **kind icon** (lucide, `size-4`, `fg-faint`) before the title: exam
  `FileCheck2`, exercise `PencilLine`, poll `ChartNoAxesColumn`, project
  `FolderGit2`, groups `Users`, drill `Repeat`; the kind is never a badge.
  It is an `IconTip`: named by a `Tip` on hover and by its accessible
  name (`role="img"`), so the kind word stays in the card's accessible text.
- The **title** (17 px bold; a link for a project and a group set) and the
  **status badge** beside it, wrapping under it on a phone. Tones: amber when
  a step waits on the student (to accept, open, no group yet, a live poll to
  answer), green when it is under way or done (in progress, handed in,
  scores published, drill available), zinc when it is over or neutral
  (locked, time was up, not started). One table per kind
  (`PROJECT_STATUS_TONE` for projects); a locked project wears `Lock` in
  its badge. Never the accent. A count is not
  a status: it stays plain text among the items.
- The **meta line** (`MetaLine` of `MetaItem`s), never one string joined by
  " · ". A project's card has two deliberate lines: first the timing
  (`CalendarClock`: the date and the time left, or "Closed … ago", then what
  the state adds), then, once a repository is ready, the work: the commit
  (`GitCommitHorizontal`: short hash in mono, date, number of commits), the
  CI badge ONLY when a run exists (never a dash in prose), the indicative
  score (`Gauge`, or `Lock` once frozen, with "indicative" and "at the
  deadline" as visible text; none after the release). The timing and the
  commit are one definition shared with the project page's header.
- **One button**, right. Its label may wear the GitHub mark (`GithubIcon`,
  `RowAction.icon`) when it leads to GitHub or to linking the account;
  never the accent for the mark. The accent is the button's alone, and
  the page decides which button has it (the home lights every open card,
  the classroom page its most urgent one); a ready repository never does.
- On a phone (390 px) the card is one column: icon, title and badge on the
  first lines, the items wrapping under them, the button on its own row.

The student's project page (`/projects/:id`) is the same card grown to a
page: the shell's width, a `Breadcrumb` in the eyebrow, the title alone in
the `h1`, then one line with the same status badge, the same timing and
commit (named "Last commit" or "Evaluated commit" in words), and the same
button; below, the repository (the invitation only while pending), the
latest CI run, and the score (or the result after the release) as stat
cards and a teacher's comment in one frame, at the rhythm of an
evaluation's results page. The CI and the score are not repeated in the
header. The teacher's message of the latest sync (ADR-132 §10), when there
is one, comes first under the header: an outlined `NotePanel`, "Update from
your teacher" as its eyebrow and the date beside it, the text as plain text
(line breaks kept). On a project graded by criteria the score before the
release is the CI's share, never a grade (the server sends none,
`ciShareOnly`; `CiShareStat`): one `Stat`, the CI's points over its own
maximum, "out of n points" (the criteria's total) on its label line, then a
`SegmentedBar` of the whole — `success` what the CI awarded, `danger` what
it missed, `muted` what the AI or the teacher grades —, its `BarLegend`
("AI or teacher"), and one line saying the points they grade and that no
grade comes before the release. Never "later": the criteria table below
may already hold their indicative points. The bar names its parts
to a screen reader and on hover. After the release the result is the
released grade, as on any project. A **Criteria** section follows the
score (ADR-106 §9): three columns — the criterion (its description, its
rationale shown unfolded under it as plain text, at most 70ch wide, once
the server sends one — the staff's grading table keeps its fold), the
maximum, the points obtained (`—` until graded, a zinc "indicative" badge
until final, a `Lock` for a milestone's row); the caption says
"Provisional…" or "Final". It has no action. Under 32 rem of container its
rows become the divided list of small cards a student's table becomes
(Tables), the points over the maximum on the right, the marks under them.

## The drill's targeted revision (ADR-115)

`/drill/classrooms/:id/revise`, under the Drill slot of the bottom bar.
Reached only from the secondary **Revise a concept** of a classroom's
Concepts section on the drill page, drawn while revision is open there; the
day's empty state never links to it.

- **One primary per step.** The pick: the concepts as `RadioRow`s in one
  bordered fieldset whose 17 px legend is the question, **Start** disabled
  until one is picked, and under it two 13 px notes (practice only; the
  teacher sees the rounds). The round: **Check**, then **Next** or
  **Finish**. Its end: **Another round**, with **Back to the drill** as
  the secondary. A concept with no card: an `EmptyState` that says so.
  Revision closed (the server's `available`, or nothing on offer): one
  neutral sentence, no reason guessed by the page. Both with **Back to the
  drill**.
- **The card is the daily session's** (`PracticeCard`): same progress line
  (the concept on the right instead of the course code), same player,
  confidence scale and key. Only the result line differs:
  "Practice · not counted in your schedule", plus "comes back later in this
  round" when a wrong first pass is requeued; the count "Question i of n"
  grows by one each time. No timer, no rating, no next review.
- **The recent rounds** sit under the pick as a plain list: the concept (a
  removed one in italics), the date, "n of m right" right-aligned; the last
  ten only.
- **The teacher's side** is a read: a **Targeted** column in the activity
  table (rounds, `—` for none), a **Targeted revision** section between the
  hours and the mastery (per concept: students · rounds, the last date), and
  a block in the student's sheet (rounds · score · last date, the concepts as
  neutral badges). Never a card, a question or an answer.

## The participant's poll page (`/p/:CODE`)

One question on a phone in a lecture hall, reached by a QR code and often by
a reader with no account (F-AUTH-05, F-LIVE-13). It is the one screen the app
draws before the session gate, so it carries its own door.

- Column **560 px**, not the zen player's 760: a poll is a single question, and
  760 px of paper around it is a frame with nothing to frame. The gutter is the
  page's own — 16 px on a phone, 24 above it.
- The chrome is a 12 px uppercase eyebrow over a 16 px name; the reading size
  belongs to the question, drawn by the type's own player through
  `QuestionHost`. `PlayerShell` is NOT reused: there is no clock (a poll ends
  when the teacher says so), no progress strip over one question, and no
  hand-in dialog.
- ONE primary action, "Send", in a sticky bottom bar with a hairline over it —
  the thumb's half of the screen. It becomes "Update" once an answer is
  stored, and it is disabled while the stored answer is the one on screen.
  There is **no autosave**: a poll is one deliberate tap, and an answer that
  saved itself mid-gesture is an answer nobody meant to send. The whole sync
  report is a `success` check and the word "Sent", in a polite live region.
- **Only End takes the control away** (ADR-014, addendum 2026-09-29). While
  the poll runs, what the teacher shows — the key, the votes — sits in a
  second card UNDER the question, which keeps its "Send"/"Update" bar: a
  reveal that removed the control would read as "you may not answer" to
  everyone who joined after it. That card names no verdict (no "your
  answer — wrong" beside a field the reader may still change). Once the poll
  has ended the same block REPLACES the question and the verdict joins it.
  The key wears `success`, a wrong own pick `danger`, and both carry a WORD
  beside the tint (`PollJoinReveal`), because a lecture hall projector and a
  red-green reader both lose a tint alone. An mcq whose key and votes are both
  shown draws one list — the distribution with the key ticked in it.
- The type's own `Review` is deliberately not reused for that reveal: it is a
  GRADED surface (it always prints a score line, and `short` reads its verdict
  from grading details) and a poll produces none of that. A poll reveals the
  two facts it has — which answer is right, and which one this browser sent.

## The kiosk station (`/kiosk`) and the phone's pairing (`/pair`)

ADR-051 §7. A school Chromebook locked on `/kiosk` is read from a chair two
metres away, by a student holding a phone, and nobody clicks it. It is the
second screen, after the projections, where the 12–28 px scale does not
apply, and it borrows their rule: **type sizes in `clamp()` of the
viewport**, which here is the station's own screen (1366 × 768 for most of
them). Nothing else of the screen leaves the system.

- **The code is the one thing on screen.** `XXXX-XXXX` in mono,
  `clamp(56px, 7.5vw, 112px)` at 700 with `0.04em` tracking, never wrapped:
  it is typed letter by letter, and the mono face keeps `8` from `B` apart.
  The station's name above it is the page's heading at
  `clamp(28px, 3.4vw, 48px)` — the student compares it with the name on
  their phone, so it is read second, and smaller than the code.
- **No accent at all.** There is nothing to click on a kiosk; the one red
  element of a screen is the thing to click, so a station shows none.
- The code and the QR share one `surface` sheet (`rounded-sheet`, hairline),
  the QR on the left at `clamp(160px, 20vw, 280px)`. It is `PollQr`, the
  projection's tile, white in both themes for the same reason. The two steps
  under the sheet are an ordered list at `clamp(17px, 1.5vw, 22px)`.
- The countdown to the next code is `fg-muted`, tabular, and ticks each
  second through the app's one clock (`useNow`).
- **A station that cannot show a code says so in one sentence** —
  "Station not recognised" or "The station cannot start", then "Call the
  supervisor." — with no technical detail: the audit holds the reason. It
  stays on screen while the station tries again every 30 seconds; it does
  not flash back to "Starting" between tries.

The phone's page, `/pair`, is an ordinary gate page (`GateFrame`, 460 px):
the code field (mono, formatted as it is typed), then the station's name in
a `surface-2` panel at 20 px bold — the thing to check against the screen —
and the exams as one radio group. ONE primary action at a time: Continue
while there is only a code, then "Start on this station". Under the field,
where the browser can open a camera, "Scan with camera" (`ScanQrCode`) is a
secondary button: it opens the rear camera inline in the card — a square
video, one muted line ("Point the camera…", amber when a QR is not a
station's), one Cancel — never a modal. A station's code fills the field
and goes the way of Continue; a camera refused or missing closes the video
and leaves one muted line, "Camera unavailable — type the code".

The supervisor's side (ADR-051 §6–8) lives in the live grid, not on a page
of its own:

- **How a student sits it is a badge in the name line**, after the name:
  nothing for the portal (most of the class, and silence is the default),
  `SEB` in zinc, or the station's label in zinc behind a `Monitor` icon,
  capped at 128 px and truncated (the whole label in its tooltip). A
  station whose attestation is not fine adds one more badge with
  `ShieldAlert`: `suspended` in red (its writes are refused), `not attested`
  in amber (Google cannot check it; nothing is blocked). The tooltip says
  which, in a sentence.
- **"Assign a station"** is a fourth row button (`MonitorCheck`), first in
  the row, on the rows still sitting, and only on an exam that accepts the
  kiosk; the actions column then widens from 104 to 120 px for every row
  (`ACTIONS_KIOSK`), so no row jumps. It opens a one-field `Modal`: the code
  as on `/pair` (mono, formatted as typed), one primary action, Assign. The
  station's label comes back in the success toast.
- A suspension and a session opened elsewhere are also said once in a toast
  (error, warning), naming the row as the grid shows it — the anonymous
  number when the names are hidden.
- On the station, a suspension covers the question exactly like the pause
  (`StationSuspendedOverlay`, the same panel): no action, what is saved is
  kept, and it lifts by itself.

## The launch checklist (evaluation, step 3)

The last step before a class can enter. Its one
primary action is "Open the waiting room" — "Open" when the evaluation has no
waiting room — and "Schedule…" is its only secondary.

- A 20 px readiness heading ("Ready", "N things to look at", "Not ready yet")
  over ONE card of rows, hairline-separated. No score ring: a "5/7" would count
  information rows as checks, and it would borrow the shape of the lobby's
  presence ring for a different meaning.
- Four levels: a blocker (`danger` icon on a `danger-soft` row) is exactly
  what the API refuses, a warning (`warning` on `warning-soft`) has a fix, a
  passed check wears a `success` check, and an information row a neutral icon
  in `fg-faint`. Blockers and warnings sort first. The tints are semantic;
  the accent stays on the button.
- The levels and their icons are shared (`CheckLevel`, `LEVEL_ICON` in
  `ui/feedback.tsx`): also the GitHub checks of a classroom's Settings,
  where `unknown` is a `fg-faint` circle-question, never green.
- A row that leads somewhere is a button across its width: the name of the
  step it opens, underlined, on a desktop; a chevron on a phone. A fix done in
  place (updating stale versions) is a real secondary `sm` button instead, and
  so is a fix that needs a confirmation first (pulling a template revision,
  F-EVAL-26): its label ends in "…", and the button opens the dialog.
- The action bar is a card in the flow on a desktop and a **sticky dock** on a
  phone (`sticky bottom-0`, a hairline over it, full bleed): one status line,
  then the primary at full width with the secondary as a 40 px round button
  beside it. One DOM for both, so a label or a disabled state cannot differ.
  The status line says what the button will do, or why it cannot.
- "What students will see": the student's own `LobbyScreen` in `compact`
  (148 px ring, 20 px title, in a `div`), on `canvas` inside a hairline
  frame, in a 320 px sticky column from `lg` up; below `lg`, one chevron row
  that opens it in a sheet. It is a picture, never the connected lobby
  (ADR-018, fifth addendum), and it is absent when there is no waiting room.

## Connection recovery

A native modal dialog sits in the browser's top layer, above sheets and help,
and makes all underlying controls inert without unmounting their editors.
Its backdrop uses `canvas` at 65% with a 4 px blur, so the current task stays
recognisable. The centred panel uses the sheet radius, a hairline, 32 px
padding, a 20 px bold heading and 14 px muted copy. No accent and no primary
button: recovery is automatic. The existing spinner is still under reduced
motion. An ordinary failure has a 1.2 s grace to avoid flashes; an explicit
server shutdown appears immediately. Escape cannot dismiss the interruption;
focus returns to the previous control when it clears.

## The calculator (ADR-069)

A tool docked on the player when the evaluation provides one
(`apps/web/src/calculator/`), on the shared `ToolDock` (`src/ui/toolDock.tsx`).

- **The button**: a 48 px round button at the bottom right, 16 px from the
  edges (24 from `sm`), above the phone footer through `--player-footer-h`.
  `surface`, hairline and popover shadow: it floats over the page. Open, it
  takes the neutral ink fill of a pressed `ToggleChip` (`bg-fg`), never the
  accent, which stays the player's primary action.
- **The panel**: a non-modal floating layer 12 px above the button,
  `rounded-sheet`, hairline, overlay shadow; 288 px wide in standard,
  352 px in scientific, never wider than the screen less 32 px. It sits on
  `Z.tool`, over the sticky bars and under the pause overlay, the coach marks
  and every dialog. It traps nothing: the question stays readable and
  typable while it is open. Escape and its X close it, and focus returns to
  the button. The toasts rise above the button (`--tool-dock-h`).
- **The display**: the number at 28 px semibold, tabular, shrinking to 22
  then 18 px for a long one rather than wrapping; the expression above it is
  the 13 px muted line, cut on its LEFT when too long, because its end is
  what was just typed. Both sit in a `surface-2` well.
- **The keys are soft squares** (`rounded-field`), the one place where
  something pressed is not a pill: forty pills in a grid read as beads. Three
  tones, no accent: digits (and `.`, `+/−`) semibold on `surface-2`;
  functions and operators on `canvas` with a hairline, the four operators
  at 20 px (at the label's size `÷` and `−` are specks); `=` in the ink fill.
  4 px between keys; 40 px tall in scientific, 48 px in standard, the six
  trigonometry keys 32 px. DEG/RAD, `2nd` and `hyp` are neutral
  `ToggleChip`s above them; `2nd` swaps six keys in place (x² → x³, √x → ∛x,
  xʸ → ʸ√x, 10ˣ → 2ˣ, log → logᵧx, ln → eˣ) and the trigonometry to its
  inverses, as on Windows.

## The notepad (ADR-090)

The calculator's sibling on the player (`apps/web/src/notepad/`), on the
same `ToolDock`.

- **The dock group**: with both tools on, the two 48 px buttons stack at the
  bottom right, 8 px apart — the calculator at the bottom (`slot` 0), the
  notepad above (`slot` 1, one `--tool-dock-step` of 56 px higher). The
  second slot raises `--tool-dock-h` by that step to 7.5 rem
  (`data-tool-dock-slot`, `style.css`), so every
  panel and the toasts rise above the whole stack, and the phone footer
  (`--player-footer-h`) still lifts both. One panel at a time: the player
  (`PlayerTools`) holds which is open through `ToolDock`'s `open` /
  `onOpenChange`; opening one closes the other, and each keeps its state
  (`keepMounted`). Alone, the notepad takes slot 0.
- **The panel**: as wide as the scientific calculator's (352 px), 480 px
  tall at most, the same layer, hairline and shadow. A header (13 px
  semibold "Notepad", the faint "No copy-paste" when blocked, the cross),
  the page, then one row of `sm` icon buttons: delete at the left, previous
  · "Page x of y" (12 px muted, tabular) · next in the middle, new page at
  the right (disabled at 20 pages, its tooltip saying why).
- **The page**: plain text, no toolbar, nothing rendered. The field's chrome
  (`inputClass`) in the code face at 13 px, with a 24 px line height and a
  `line-strong` hairline under every line (`.notepad-ruled`), scrolling with
  the text, in both themes through the token. Focused, its border turns to
  the ink (`fg`) with no ring: the whole panel is this one field, and the
  accent's red frame around it reads as an error. Delete asks nothing: an
  `info` toast with Undo (`notify.tsx`'s one action) puts the page back. A
  write the device refuses shows one 12 px `warning` line under the page.

## The battery and the time (issue #1151)

Safe Exam Browser hides the system's task bar and a kiosk station has none,
so an attempt sat there shows the machine's battery in the player's bar
(`student/BatteryClock.tsx`), left of the theme toggle. Never in a browser
tab: the system shows both already, and a second battery is noise.

- **Only where it can be true**: a `seb` or `kiosk` session (the server's
  `me.session.kind`, the player's `confinement`) and a browser whose Battery
  Status API answers (`useBattery`). Absent or refused (WebKit: SEB on
  macOS and iPad), nothing is drawn.
- **The pill**: one line, `rounded-control`, hairline `line` on `surface`,
  13 px `fg-muted`, tabular; the battery glyph and the level. A click
  unfolds the local time and "charging" or the time left (`aria-expanded`;
  the label says all of it). On a phone the time takes the level's place.
  A machine with no battery (full, charging, never empty) shows a watch
  glyph alone: the countdown wears the clock, and two clocks side by side
  read as one.
- **Low**: discharging, `warning-soft` / `warning` at 20 %, `danger-soft` /
  `danger` at 10 %; no dialog, no sound. Charging, it stays neutral.
- **Second to the countdown**: smaller, quieter, no accent. The time is the
  browser's, for reading only; nothing closes or counts on it (invariant 5).

## The document viewer

One PDF or one Markdown document the server rendered, read in place
(`src/documents/DocumentViewer.tsx`): a host gives it the room (a panel of
the player, a preview) and it fills it, down to 400 px. Never an iframe: a
copy made in it is a copy of the page (ADR-088).

- **The staff preview** (Documents tab of a course, `library/DocumentPreview.tsx`):
  the viewer in the expand layer (`ExpandPanel`), the document's title on
  the left of the bar and "Close", the layer's one action. A row's title is
  the way in (a plain button, underlined on hover), and "Preview" is the
  first item of its actions; a document whose file is missing has neither.
  The rendering's warnings stay in the list. Under 24 rem of viewer the page
  arrows step aside, so the toolbar keeps one row above the search.

- **The toolbar**: one row under a hairline, 32 px icon buttons, groups
  set apart by a hairline on their left: the outline toggle; the page (a
  PDF's: previous, a `sm` field holding the page, "/ n" in 13 px muted
  tabular, next); the zoom (out, the value in 13 px muted tabular, in, and
  fit to width for a PDF; a Markdown document's zoom is its text size);
  then, at the right, the search: a pill on the control scale's `md`
  height, the field, the count ("3 / 17" in 12 px faint, "No results" in
  `warning`) and its two 24 px arrows. Under 520 px of viewer the search
  takes a row of its own. Nothing to download, print or open.
- **No accent**: every control is a toggle, a step or a field, and the
  screen's one action is the host's (the player's "Hand in"). A pressed
  toggle (the outline, fit to width) is the neutral ink chip, `surface-3`
  under `fg`, as the player's own tools are (`ToggleChip`'s `neutral`).
- **The outline**: a 240 px column at the left on `surface-2` under a
  hairline, two levels (13 px, the second 12 px muted and indented 12 px),
  the entry being read on `surface-3` and semibold. Under 520 px it covers
  the document instead, with the popover shadow (it floats), and folds once
  an entry is chosen.
- **The page**: a PDF's pages stay white paper in both themes, one hairline
  of `line-strong` around each, on the `surface-2` desk. A Markdown document
  wears the journal's long-form type (`.md-body.md-doc`) on `surface`, in
  the journal's 48 rem column, centred, with 16 px of air under 30 rem.
- **The search's two tones**: every match in a soft amber (`--match`), the
  current one in the full amber with the ink on it (`--match-current`,
  `--match-current-ink`): two tones apart without the accent. Over a PDF
  page the current one is translucent (`--match-current-over`) with an
  outline in the full tone, since the text layer lies over the drawn word.
  One set of tokens for both kinds, in `style.css`; every rule of the
  viewer in `documents/viewer.css`.
- **Links**: a link of a document opens nothing. One that leaves it reads as
  text with a dotted underline, no pointer, its address as its tooltip; one
  within it (a heading, a page) keeps the link's look, a pointer and the
  keyboard (Tab, Enter).
- **Focus**: the document itself takes the focus (arrows and Page Up/Down
  scroll it); its ring is drawn 2 px INSIDE the edge, the one place the ring
  is inset, because the viewer fills a panel that would clip it outside.
  Ctrl+F (⌘+F) inside the viewer goes to its search; Escape there hands the
  focus back to the document, query and highlights kept.

## The documents panel (ADR-144 §7)

The documents an evaluation provides, beside the questions
(`student/DocumentsPanel.tsx`), as the product owner's validated mockup
does it.

- **The button**: a tool dock of its own (`ToolDockButton`), above the
  calculator's and the notepad's in the stack (each tool on takes the next
  slot), a book; it closes neither of them. Shown only while the attempt
  view lists documents and the evaluation is not paused.
- **Split view** (900 px and up): the panel is a fixed column on the right,
  under the player's bar, a hairline on its left. The bar's surface runs
  across the window; its content, the player's frame and the docks move
  left of the panel (`--tool-dock-inset`), the frame centered in the room
  that is left, so the title, the clock and "Hand in" stay over the
  questions. The
  separator is a 5 px grip on that hairline, `line-strong`, `fg-faint`
  and taller under the pointer or a drag, the accent with its ring when
  focused; 46 % of the window by default, the panel at least 360 px, the
  questions at least 420 px.
- **Overlay** (under 900 px): the panel covers the page under the player's
  bar, with the overlay shadow; Escape puts it away.
- **The header**: the app's `Tabs` (`truncate`: the kind's icon and the
  title cut at 12 rem, the whole one its tooltip), a strip that scrolls,
  with a menu of every document beside it once they do not all fit
  (`trailing`); then full screen and close, two icon buttons, the hairline
  running on under them. The viewer's toolbar sits under it, its tooltips
  opening downward (`tipSide="bottom"`), clear of the bar above.
- **A document not available** (its route answered 404 and the attempt
  still lists it: a missing file): its tab stays, its panel an empty state
  with the one sentence; the other documents read on.
- **Full screen**: the same node as the expand layer's recipe — 16 px of
  air, the sheet radius, the overlay shadow over the dimmed page — the bar
  holding the countdown, the save state and the layer's ONE primary
  action, "Back to the questions". Never the browser's Fullscreen API.

## The help assistant (ADR-080)

A chat docked on every teacher screen (`apps/web/src/assist/`), the
calculator's sibling: both are a `ToolDock` (`src/ui/toolDock.tsx`), which
owns the button, the non-modal panel, Escape and the focus's return, the
placement over an `offset` and `Z.tool`.

- **The button**: 48 px round, bottom right, 16 px from the edges (24 from
  `sm`), above the bottom bar through `--bottom-nav-h`, and above the
  floating action button where one is up (`--fab-h`). `surface`, hairline,
  popover shadow; a speech bubble with a question mark, which says "ask"
  without the help drawer's bare "?". Open, it takes the ink fill
  (`bg-fg`), never the accent: the screen's primary action keeps the one
  red. It is a tool dock (`data-tool-dock`), so the toasts rise above it
  (`--tool-dock-h`). Under `lg`, while the pool's bulk bar is up
  (`data-bulk-bar`), it steps aside (`style.css`): the bar spans the bottom
  edge there, and the selection is the task of the moment. Under `sm` it
  steps aside too while a screen's sticky action bar is up — a bar that
  carries `data-action-bar`, the launch step's dock and the phone pairing's
  — rather than sit on its primary (`style.css`, #450); a new sticky bottom
  action bar carries the attribute. Every page's end
  spacer includes `--tool-dock-h` (`Shell.tsx`), so the button never sits on
  the page's last control.
- **The panel**: a non-modal floating layer 12 px above the button on
  `Z.tool`, `rounded-sheet`, hairline, overlay shadow; 384 px wide, never
  wider than the screen less 32 px, at most 576 px tall and never taller
  than the window under the top bar. The page stays usable behind it;
  Escape or the cross closes it and focus returns to the button.
- **Not on a phone held in the hand** ("Touch"; ADR-080 §7, amendment of
  2026-11-24): no button, no sheet, nothing asked of the server, and the
  page's "?" is hidden with it. The conversations stay in the history, for
  a computer. With no dock drawn, `--tool-dock-h` falls back to zero and the
  page's end spacer shrinks by itself.
- **On a phone** (`usePhoneScreen`): under `sm` wide (held upright, #849)
  or a low screen (in landscape, #450), the panel opens as a modal
  full-height bottom sheet instead (`ToolDock`'s `sheetOnPhone`) — the
  deliberate exception to the non-modal panel ("Low screens", ADR-080 §7
  amendments of 2026-10-13 and 2026-10-14). Upright, the floating panel
  was the window less 32 px over a page nobody could read beside it.
  The sheet covers the dock's button and the FAB; its cross, top right, is
  the one way out (Escape on a keyboard), and focus returns to the button.
  It fits the part of the window the person SEES (`visualViewport`): a soft
  keyboard on iOS shrinks neither `100dvh` nor the layout, it covers the
  bottom of the window, so a sheet sized to the window kept its composer
  under the keys. Fitted, the composer and its send button sit right above
  the keyboard and the header stays in view. While the page is pinch-zoomed
  the sheet keeps the window's size. The composer's 16 px (Touch, above) is
  what keeps iOS from zooming the page when it takes the focus.
- **Inside**: a header (the 15 px bold title, a `zinc` badge when the
  development stub answers, then History, New and Close as small icon
  buttons); the conversation; the data notice, one 12 px `fg-faint` line
  above the composer, always there (what the assistant reads, students'
  names and results included, goes to Anthropic); the composer, pinned at
  the bottom. A
  question is a `surface-2` bubble on the right, at 14 px; an answer is
  plain 14 px text on the surface (the help drawer's Markdown: paragraphs,
  bullet and numbered lists, bold, code; a link only when it leads to the
  app's own origin — any other stays text, ADR-080 P2),
  never a bubble, so the reading weight is on the answer. The send button
  is a 36 px ink disc with an up arrow, dimmed while empty or waiting.
  Enter sends, Shift+Enter breaks the line.
- **Driving the interface** (ADR-080 P2b): an answer may open a screen or
  run an effect-free command of this one, once it is shown. The panel stays
  open over the new screen; under the answer, one 12 px `fg-muted` line
  with a corner arrow says "Opened: Question pool" or "Done: Try it", and
  a `danger` line with an alert icon says when it could not ("Stayed on
  this screen" when the leave guard kept the teacher there). A command that
  needs the teacher's own click (the preview's new tab) is a small
  `secondary` button under the answer instead. Nothing else moves: no
  toast, no focus change, the composer keeps the focus.
- **Proposals** (ADR-080 P3): a card under the answer for each — a
  hairline `rounded-card` on the surface, a 13 px semibold title with a
  muted icon. An editor proposal lists each field: its label (Statement,
  Choice 2, Explanation) in 12 px muted, the text before on a pale
  `danger-soft` struck through, the text after on a pale `success-soft`; a
  prepared write lists what the server read back as a two-column list
  (label muted, value in ink; several values as bullets), then its notes
  ("created as a draft", "the course's whole staff becomes contributor")
  in `fg-faint`. Its actions
  sit right-aligned at the bottom: **Cancel** `secondary`, then **Confirm**
  or **Apply to the draft**, an `ink` button (never the accent: the
  screen's primary keeps the one red). Acted on, the buttons give way to
  one 12 px line — muted with a corner arrow ("Done.", "Applied to the
  draft…" with a ghost **Undo**, "Cancelled."), or
  `danger` with an alert icon ("no longer applies", "expired").
- **States**: empty — a muted bubble icon, "Ask about this screen" and
  what it answers (the screen, the teacher's own data), kept 30 days and
  readable by an administrator; waiting — the question shown at once and a
  spinner "Looking it up…"; refused or failed — a
  `danger` `Alert` under the conversation, the draft kept; history — the
  retention line, then one row per conversation (its first question, its
  relative time, a danger icon button that deletes through `useConfirm`).

## The discovery page (`/discover`)

The one surface of the product read BEFORE an account exists: someone who
reached the door without access sees what is behind it. It is a page to
read and to be convinced by, not a tool, so it departs from the rules above
in four places, all confined to `src/discover/` (`discover.css` scopes them
under `.discover`):

- **The wordmark's four colours as section identity** (`--q-red`,
  `--q-yellow`, `--q-blue`, `--q-green`, the bubbles of `assets/quiz.svg`).
  Decoration only: a dot, a glow, a rule. Text stays in `fg` / `fg-muted`,
  and the one accent is still the sign-in button — the page's single primary
  action, the same door as the landing page.
- **Display type above the scale**: the hero headline goes to 72 px
  (800, `-0.035em`), section titles to 48 px. A product page has to be read
  from across a room; the 28 px page title is for screens one works in.
- **Looping motion.** Every scene is a miniature of a real screen drawn with
  the tokens (so it follows the theme by itself), runs only while it is on
  screen (`useInView`), and shows its end state under
  `prefers-reduced-motion` (`useStep` returns `STILL`). Scenes are
  `aria-hidden`: the text beside each says the same.
- **Shadows on the scenes' windows** (`--shadow-overlay`, `--shadow-popover`):
  they are pictures of floating windows, not cards in the page flow.

Language and theme are chosen in its top bar for this browser only (no
account to persist them to). It is drawn with no session and without
waiting on `/me`, like the kiosk station. The question-types section lists
exactly the types of `packages/registry/src/server.ts`; a type added there
gets a card here (`typeScenes.tsx`) and its strings in both dictionaries.
