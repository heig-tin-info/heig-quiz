/**
 * The browser-side question-type hookup (PLAN-MVP §1.4, §8 WP7).
 *
 * `@quiz/registry/client` holds the static registry; this module is what the
 * pool and the editor talk to. It does four things and nothing else:
 *
 * 1. mounts a type's `Editor` / `Review` behind `Suspense`, so the chunk of a
 *    type (Monaco included, N-PERF-05) is fetched only by a screen that shows
 *    that type (its `Player` has one host, `student/QuestionHost.tsx`, for the
 *    student and the teacher alike);
 * 2. hands each component the translated strings from `question/typeStrings`
 *    through its `strings` prop — a `qt-*` package may not import the app, so
 *    the host translates (N-I18N-01, deviation W2-3);
 * 3. injects the app's sanitised `MarkdownView` as `renderMarkdown` and the
 *    pool's asset upload as `uploadAsset`;
 * 4. picks the editor's "try it yourself" adapter for a type
 *    (`tryAdapterFor`), so the editor screen never branches on a type id.
 *
 * The cast on the components is deliberate: the registry erases five
 * type parameters (`AnyQuestionTypeClient`), so the props a concrete type
 * adds to the contract's — `strings`, `onTry`, `renderText` — are not
 * visible through it. Every value passed below is still built from that
 * package's own exported defaults, so a renamed key shows up as a missing
 * key in `questionTypes.test.tsx`.
 */
import { lazy, Suspense, type ComponentType, type ReactNode } from "react";

import type { GenerateTarget } from "@quiz/contracts";
import type {
  ConfigIssue,
  EditorProps,
  ReviewProps,
  ReviewSections,
  QuestionTypeGroup,
  RichTextComponent,
} from "@quiz/core/client";
import type { ClozeTextRenderer } from "@quiz/qt-cloze/client";
import {
  clientRegistry,
  QUESTION_TYPE_IDS,
  type QuestionTypeId,
} from "@quiz/registry/client";

import { HelpIcon } from "./help";
import { useT, type Dict, type TFunction } from "./i18n";
import { ClozeMarkdownText } from "./markdown/ClozeMarkdownText";
import { MarkdownView } from "./markdown/MarkdownView";
import { EditorExpandLayer } from "./question/EditorExpandLayer";
import { tryReferenceInBrowser, type TryOutcome } from "./question/tryAdapters";
import { canvasStringsProp, editorStrings, KIND_LABELS_OF, reviewStrings } from "./question/typeStrings";
import { useLentCanvasShortcuts, useShortcuts } from "./shortcuts";
import { ScrollableCode, Skeleton, type IconType } from "./ui";

export * from "./question/tryAdapters";
export {
  blocksCanvasStringsOf,
  CANVAS_STRINGS_OF,
  canvasStringsProp,
  circuitCanvasStrings,
  circuitKindLabels,
  diagramCanvasStrings,
  editorStrings,
  gradingStrings,
  KEY_HOST_MAPPED_KEYS,
  keyStrings,
  logicCanvasStrings,
  logicKindLabels,
  MATH_PROBLEM_KEYS,
  MCQ_HOST_MAPPED_KEYS,
  playerStrings,
  reviewStrings,
} from "./question/typeStrings";

/**
 * The WYSIWYG editor, injected into a type's `Editor` exactly as
 * `renderMarkdown` is: a `qt-*` package cannot depend on `apps/web`, so the
 * host owns Tiptap and lends it (`EditorProps.RichText` in
 * `packages/core/src/client.ts`).
 *
 * `lazy`, and not a plain import, for the reason the four types are lazy
 * (N-PERF-05): this module is also what the student's player and the review
 * screens go through, and a static import would drag ProseMirror, Tiptap and
 * KaTeX into the chunk a student downloads to answer a question. It resolves
 * inside the `Suspense` the editor host already opens.
 */
export const LazyRichText = lazy(async () => ({
  default: (await import("./markdown/RichText")).RichText,
})) as unknown as RichTextComponent;

export { QUESTION_TYPE_IDS };

/** The registry entry, or `undefined` for a type this build does not carry. */
export function questionType(id: string) {
  return clientRegistry[id as QuestionTypeId];
}

/**
 * The family a picker files a type under, from the type's own `group`
 * (#991); `undefined` for an unregistered id.
 */
export function typeGroup(id: string): QuestionTypeGroup | undefined {
  return questionType(id)?.group;
}

/**
 * The types "New question" offers, in the registry's order. A `poll` type
 * (brainstorm) is left out: it only runs as a poll (ADR-071), and the poll
 * launcher creates one ("Ask a new question", then "Keep this question" for
 * the pool), as do the MCP server and a duplicate.
 */
export const CREATABLE_TYPE_IDS = QUESTION_TYPE_IDS.filter((id) => typeGroup(id) !== "poll");

/** The type's icon, or a neutral placeholder for an unregistered id. */
export function typeIcon(id: string): IconType {
  return questionType(id)?.Icon ?? (() => null);
}

/** "Multiple choice" / "Choix multiple", from the type's own `labelKey`. */
export function typeLabel(t: TFunction, id: string): string {
  const client = questionType(id);
  return client ? t(client.labelKey as keyof Dict) : id;
}

export function typeHint(t: TFunction, id: string): string {
  const client = questionType(id);
  return client ? t(client.hintKey as keyof Dict) : "";
}

// --- Hosts -----------------------------------------------------------------

/** What a lazy chunk shows while it arrives: the shape of what replaces it. */
function EditorSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-3" role="status" aria-label={label}>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}

function Unknown({ children }: { children: ReactNode }) {
  return <p className="text-sm text-fg-muted">{children}</p>;
}

/**
 * Every prop any of the editors accepts. The registry types its entry as
 * `ComponentType<EditorProps<unknown>>`, which knows nothing of `strings` or
 * `onTry`; this is the shape the cast restores.
 */
type EditorHostProps = EditorProps<unknown> & {
  strings?: unknown;
  /** `circuit` and `diagram`: the canvas ships a dictionary of its own (`qt.<type>.c.*`). */
  canvasStrings?: unknown;
  /** `circuit` and `logic`: the kinds' names (`qt.<type>.kind.*`, `KIND_LABELS_OF`). */
  kindLabels?: unknown;
  onTry?: (config: unknown) => Promise<TryOutcome>;
  /** `code`: `CodeEditorProps.onTryInBrowser`, called only beside `onTry`. */
  onTryInBrowser?: typeof tryReferenceInBrowser;
};

/**
 * The app's sanitised renderer, injected into every type's components.
 *
 * Two shapes, because the hosts differ: an editor places the preview in a
 * block of its own, while a review renders the statement INSIDE a `<p>`
 * (`qt-mcq/Review.tsx`, and the same pattern in the others). A `<div>` there
 * is invalid HTML and React says so, so the review gets the span variant; the
 * sanitising, the KaTeX pass and the `asset:` resolution are identical. (The
 * player's own renderer is `QuestionHost`'s.)
 */
const renderBlock = (source: string) => <MarkdownView source={source} />;
const renderInline = (source: string) => <MarkdownView as="span" size="sm" source={source} />;

/**
 * The app's contextual help, lent to an editor the same way: a `qt-*` package
 * cannot import `help.tsx`, but the "?" next to a label belongs to the app's
 * chrome and opens the app's drawer (`EditorProps.renderHelp`).
 */
const renderHelp = (topic: string) => <HelpIcon topic={topic} />;

export function QuestionEditorHost({
  type,
  config,
  onChange,
  issues,
  disabled,
  uploadAsset,
  aside,
  ungraded,
  published,
  onTry,
  onGenerateItem,
  onGenerateTarget,
}: {
  type: string;
  config: unknown;
  onChange: (next: unknown) => void;
  issues?: readonly ConfigIssue[];
  disabled?: boolean;
  /** The pool's image upload: `EditorProps.uploadAsset`. */
  uploadAsset?: (file: File) => Promise<string>;
  /**
   * The element of the screen's right column a type's editor may portal its
   * settings into (`EditorProps.aside`). It is the host's layout decision,
   * never the type's, so it travels as a prop and an editor that ignores it
   * simply keeps everything in one column.
   */
  aside?: HTMLElement | null;
  /** No marks to give (the poll launcher): `EditorProps.ungraded`. */
  ungraded?: boolean;
  /** The question has a published version: `EditorProps.published`. */
  published?: boolean;
  /**
   * `code` and `circuit`: runs (or simulates) the teacher's own answer. The
   * screen decides where it runs — `src/runner/` picks the browser or the
   * backend from `CodeConfig.runtime` for a code question, and a circuit is
   * always the server's, since only it may assemble a netlist (invariant 14).
   */
  onTry?: (config: unknown) => Promise<TryOutcome>;
  /** The wand of one element of the type's list (`EditorProps.onGenerateItem`, ADR-059). */
  onGenerateItem?: (index: number) => Promise<void>;
  /** The wand of one target of the type (`EditorProps.onGenerateTarget`, ADR-118). */
  onGenerateTarget?: (target: GenerateTarget) => Promise<void>;
}) {
  // A focused canvas (the reference, the starter) lends its keys to the
  // sidebar strip, on top of the page's, like a rich-text field (issue #549).
  const t = useT();
  const [canvasKeys, onCanvasShortcuts] = useLentCanvasShortcuts();
  useShortcuts(canvasKeys ?? [], canvasKeys !== null);
  const client = questionType(type);
  if (!client) return <Unknown>{t("qt.unknown")}</Unknown>;
  const Editor = client.Editor as unknown as ComponentType<EditorHostProps>;
  const strings = editorStrings[client.id](t);
  const kindLabels = KIND_LABELS_OF[client.id];
  return (
    <Suspense fallback={<EditorSkeleton label={t("qt.loading")} />}>
      <Editor
        config={config}
        onChange={onChange}
        {...(disabled === undefined ? {} : { disabled })}
        issues={issues}
        strings={strings}
        {...canvasStringsProp(client.id, t)}
        {...(kindLabels === undefined ? {} : { kindLabels: kindLabels(t) })}
        renderMarkdown={renderBlock}
        renderHelp={renderHelp}
        RichText={LazyRichText}
        uploadAsset={uploadAsset}
        {...(aside === undefined ? {} : { aside })}
        {...(ungraded === undefined ? {} : { ungraded })}
        {...(published === undefined ? {} : { published })}
        {...(onTry === undefined ? {} : { onTry })}
        {...(onGenerateItem === undefined ? {} : { onGenerateItem })}
        {...(onGenerateTarget === undefined ? {} : { onGenerateTarget })}
        onTryInBrowser={tryReferenceInBrowser}
        // Every editor host lends the layer; the save state in its bar is the
        // question editor's (`EditorExpandChrome`), absent elsewhere.
        Expand={EditorExpandLayer}
        onCanvasShortcuts={onCanvasShortcuts}
      />
    </Suspense>
  );
}

type ReviewHostProps = ReviewProps<unknown, unknown, unknown, unknown> & {
  strings?: unknown;
  canvasStrings?: unknown;
  /** `cloze`: its text with the blanks in place (`ClozeMarkdownText`). */
  renderText?: ClozeTextRenderer;
};

export function QuestionReviewHost({
  type,
  student,
  answer,
  solution,
  details,
  points,
  maxPoints,
  audience = "teacher",
  sections,
}: {
  type: string;
  student: unknown;
  answer: unknown;
  solution: unknown;
  details: unknown;
  points: number | null;
  maxPoints: number;
  audience?: "teacher" | "student";
  /** The type's own parts to hide (#109); absent, everything is drawn. */
  sections?: ReviewSections;
}) {
  const t = useT();
  const client = questionType(type);
  if (!client) return <Unknown>{t("qt.unknown")}</Unknown>;
  const Review = client.Review as unknown as ComponentType<ReviewHostProps>;
  return (
    // `qt-code`'s review prints the compiler output and the reference solution
    // in `<pre>` blocks that scroll sideways on a phone. The package is not
    // ours to edit from here, so the host makes them focusable (W10).
    <ScrollableCode label={t("markdown.codeBlock")}>
      <Suspense fallback={<EditorSkeleton label={t("qt.loading")} />}>
        <Review
          student={student}
          answer={answer}
          solution={solution}
          details={details}
          points={points}
          maxPoints={maxPoints}
          audience={audience}
          {...(sections === undefined ? {} : { sections })}
          strings={reviewStrings[client.id](t)}
          {...canvasStringsProp(client.id, t)}
          renderMarkdown={renderInline}
          renderText={ClozeMarkdownText}
        />
      </Suspense>
    </ScrollableCode>
  );
}
