/**
 * `@quiz/ui` — the design-system primitives the question-type surfaces share
 * (docs/spec/05-architecture.md §5.2, docs/history/PLAN-MVP.md §8).
 *
 * The five `qt-*` packages cannot import `apps/web/src/ui/` (a package
 * never depends on an app), so each of them used to carry its own copy of the
 * same class lists and the same small components — and the copies drifted.
 * They live here once.
 *
 * Rules of the package:
 *
 *  - It imports React, `react-dom`, `@quiz/core` and the pure rules of
 *    `@quiz/domain` only (the output diff draws `outputDiff`'s): never
 *    `apps/web`, never a `qt-*` package (decision D1 keeps the graph acyclic).
 *  - No string of its own. Every word a primitive shows arrives as a prop,
 *    already translated by the caller's `strings` (invariant 1, N-I18N-01).
 *  - Semantic tokens only (`bg-surface`, `text-fg-muted`, `rounded-field`…):
 *    `apps/web/DESIGN.md` owns their values and they swap under `html.dark`
 *    by themselves, so nothing here carries a `dark:` variant (invariant 2).
 *    `apps/web/src/style.css` lists this package in its `@source` so Tailwind
 *    generates the utilities written here.
 */
export {
  badge,
  buttonClass,
  canvasStyles,
  CATEGORICAL_HUES,
  caption,
  card,
  areaClass,
  codeArea,
  controlSize,
  cx,
  gripClass,
  hint,
  fieldPillClass,
  inputClass,
  inputSize,
  label,
  lockedBlock,
  reviewPrompt,
  sectionClass,
  sectionTitle,
  setting,
  table,
  textareaClass,
  type BadgeTone,
  type BadgeVariant,
  type ButtonSize,
  type ButtonVariant,
  type ControlSize,
} from "./styles.js";
export { breakdownOf, isLocked, markdown } from "./content.js";
export { answeredCount, CORRECTION_SCALE, CorrectionCount, ExpectedAnswers, KeyFigure, KeyFrame, KeyHatch, type Density } from "./correction.js";
export { type CriterionLine, PointsByCriterion } from "./criteria.js";
export { ExpandableCanvas, type ExpandableCanvasProps, type ExpandableCanvasStrings } from "./expand.js";
export { Button, IconButton, iconButtonClass, type IconButtonSize, Select, TextInput } from "./controls.js";
export { CheckboxField, FieldCell, NumberField, Segmented, Switch } from "./fields.js";
export { prefersReducedMotion, useMediaQuery, usePageDark } from "./media.js";
export {
  AcceptedChip,
  AnswerChip,
  answerToneClass,
  WithAccept,
  ChoiceMark,
  ClampedCode,
  countTone,
  Dash,
  headerOf,
  NoAnswer,
  runStatus,
  WordChip,
  type AnswerTone,
  type ChoiceMarkState,
  type RunStatus,
} from "./grading.js";
export { AcceptedIcon, AlertIcon, CloseIcon, GripIcon, PlusIcon, StrokeIcon, TrashIcon, typeIcon, WandIcon } from "./icon.js";
export { ErrorText, IssueList } from "./issues.js";
export {
  AsideSection,
  NotePanel,
  TryPanel,
  tryStatusOf,
  useReferenceTry,
  type TryState,
  type TryStatus,
} from "./panels.js";
export {
  OutputCells,
  OutputControls,
  OutputDiff,
  OutputHeads,
  useOutputMode,
  WhitespaceText,
  type OutputMode,
  type OutputStrings,
} from "./output.js";
export { HeadRow, ReviewPrompt, Th } from "./review.js";
export { DeleteRowButton, patchAt, removeAt, RemoveRowButton, RowHead, RowList, RowListHeader } from "./rows.js";
export { AdvancedDisclosure, EditorSection, PromptSection } from "./sections.js";
export { PromptField } from "./PromptField.js";
export { pointsOrDash, ScoreHeader, Verdict, verdictTone } from "./verdict.js";
export { useHistory, type History } from "./history.js";
export { useWandRunner } from "./wand.js";
export { isTextField, useCanvasShortcuts, type CanvasShortcutLine } from "./canvasShortcuts.js";
