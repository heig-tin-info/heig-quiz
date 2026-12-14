/**
 * The student's answer to one item of a survey (ADR-153 §3–§5), drawn as
 * `mockups/survey-scale.html` validated it. A scale is a réglette: five
 * points on a line, each label under its point, the line and the points
 * neutral until one is chosen. Where the item is narrow, a scale of words
 * turns into a vertical list, the negative end on top, in the order of the
 * row and of the arrow keys; the faces stay a row of five at every width
 * (a container query: the layout follows the width alone). "Not
 * applicable" is a box apart, after a dashed hairline, never a sixth
 * point; the comment is always visible when the item has one. Nothing is
 * preselected, and "Clear my answer", on the item's header line, takes a
 * choice back (§5). A choice is a list of cards, round for one answer and
 * square for several, "Other" last with its label.
 *
 * The items of a section share one card (`SurveyAnswerFace`), so an item
 * draws no card of its own: its padding, and the hairline between it and
 * the next, are the section's. A missing item (`missing`) says so under
 * its question and takes its own red rule at its left (`MISSING_RULE`),
 * never the card's border; the page puts the reader there.
 */
import { Check } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";

import type { SurveyItem } from "@quiz/contracts";
import { SURVEY_LIMITS, type SurveyItemAnswer } from "@quiz/domain";

import { useT } from "../i18n";
import { MarkdownView } from "../markdown/MarkdownView";
import { Badge, Checkbox, cx, FieldError, fieldErrorProps, FieldLabel, textLink, TextInput, Textarea } from "../ui";
import { clearedAnswer, itemDomId, pickPoint, scaleRequired, setNotApplicable, toggleOption, toggleOther, type ScaleItem } from "./answering";
import { pointLabels } from "./model";
import { Face } from "./ScalePicture";

type ChoiceItem = Extract<SurveyItem, { type: "choice" }>;
type TextItem = Extract<SurveyItem, { type: "text" }>;

interface AnswerProps<I> {
  item: I;
  answer: SurveyItemAnswer;
  onChange: (next: SurveyItemAnswer) => void;
  disabled: boolean;
  /** The id its error line takes (`FieldError`), which its controls name while it shows. */
  errorId: string;
  /** What a refused send says under the question; null while it is not missing. */
  error: string | null;
  /** The question's id, which "Clear my answer" names. */
  promptId: string;
}

/**
 * The mark of an item a send found missing, on the item itself (an item of
 * a section's card, a row of a grid): a 2 px `danger` rule at its left, in
 * the padding. Its holder is `relative`. Under forced colours a background
 * is dropped, so the rule takes the system's text colour.
 */
export const MISSING_RULE =
  "before:absolute before:inset-y-2 before:left-2 before:w-0.5 before:rounded-full before:bg-danger forced-colors:before:bg-[CanvasText]";

/**
 * One item of the answering screen: an intro, through the one renderer a
 * student sees (`MarkdownView`), or a question as an item of its section's
 * card — its number, "Required", the controls, and the error a refused
 * send left on it.
 */
export function AnswerItem({
  item,
  number,
  answer,
  onChange,
  disabled,
  missing,
}: {
  item: SurveyItem;
  /** The question's number among those that ask something. */
  number: number;
  answer: SurveyItemAnswer | undefined;
  onChange: (next: SurveyItemAnswer) => void;
  disabled: boolean;
  missing: boolean;
}) {
  const t = useT();
  const errorId = useId();
  const promptId = useId();
  const holder = useRef<HTMLElement>(null);
  if (item.type === "intro") {
    return (
      <div id={itemDomId(item.id)} className="px-1 text-sm">
        <MarkdownView source={item.markdown} />
      </div>
    );
  }
  const current = answer ?? {};
  const cleared = clearedAnswer(item, current);
  const props = { answer: current, onChange, disabled, errorId, promptId, error: missing ? t("survey.answer.needed") : null };
  return (
    <article
      ref={holder}
      id={itemDomId(item.id)}
      // `sm:px-6` is a grid's inset too (`INSET_PX`, ScaleGrid): keep them equal, so a grid lines up with the items of its card.
      className={cx("@container relative space-y-4 p-4 sm:px-6 sm:py-5.5", missing && MISSING_RULE)}
    >
      <div className="flex min-h-5 items-center gap-2">
        <p className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-fg-faint">
          {t("survey.item.question", { n: number })}
          {item.required ? <Badge tone="zinc">{t("survey.item.required")}</Badge> : null}
        </p>
        {cleared ? (
          <ClearButton
            question={promptId}
            disabled={disabled}
            onClear={() => {
              onChange(cleared);
              // The button goes with the answer: the focus goes back to the first point or option.
              holder.current?.querySelector<HTMLInputElement>("fieldset input")?.focus();
            }}
          />
        ) : null}
      </div>
      {item.type === "scale" ? (
        <ScaleAnswer item={item} {...props} />
      ) : item.type === "choice" ? (
        <ChoiceAnswer item={item} {...props} />
      ) : (
        <TextAnswer item={item} {...props} />
      )}
    </article>
  );
}

/** The question, as its group's legend. */
const LEGEND = "mb-3 whitespace-pre-wrap text-base font-semibold leading-snug text-fg";

/** The global focus ring, drawn by the label around its hidden input. */
export const FOCUS_RING = "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent";

/**
 * One answer card of a choice: the native input, hidden but reachable (Tab
 * enters, arrows move within a radio group, Space ticks), its mark and its
 * words. Chosen, the card takes the accent's outline.
 */
function OptionCard({
  type,
  name,
  checked,
  required = false,
  disabled,
  onChange,
  errorId,
  error,
  children,
}: {
  type: "radio" | "checkbox";
  name: string;
  checked: boolean;
  /** One of a required single choice's radios: said when the group is entered. */
  required?: boolean;
  disabled: boolean;
  onChange: () => void;
  errorId: string;
  error: string | null;
  children: ReactNode;
}) {
  return (
    <label
      className={cx(
        "group relative flex min-h-12 items-center gap-3 rounded-field border border-line-strong bg-surface px-3.5 py-2.5 text-fg transition-colors",
        "has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:checked]:ring-1 has-[:checked]:ring-inset has-[:checked]:ring-accent",
        FOCUS_RING,
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-fg-faint",
      )}
    >
      <input
        type={type}
        name={name}
        checked={checked}
        required={required}
        disabled={disabled}
        onChange={onChange}
        className="sr-only"
        {...fieldErrorProps(errorId, error)}
      />
      {children}
    </label>
  );
}

/** The round mark of a single answer: a dot, filled when chosen. */
function Dot() {
  return (
    <span
      aria-hidden
      className="grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] border-line-strong bg-surface group-has-[:checked]:border-accent"
    >
      <span className="size-2.5 scale-0 rounded-full bg-accent transition-transform group-has-[:checked]:scale-100 motion-reduce:transition-none" />
    </span>
  );
}

/** The square mark of one of several answers: ticked when chosen. */
function Box() {
  return (
    <span
      aria-hidden
      className="grid size-[18px] shrink-0 place-items-center rounded-[4px] border-[1.5px] border-line-strong bg-surface group-has-[:checked]:border-accent group-has-[:checked]:bg-accent"
    >
      <Check className="size-3 text-on-fill opacity-0 group-has-[:checked]:opacity-100" strokeWidth={3} />
    </span>
  );
}

/** The words of an answer card: bold once chosen. */
function OptionLabel({ children }: { children: ReactNode }) {
  return <span className="min-w-0 text-sm leading-snug group-has-[:checked]:font-semibold">{children}</span>;
}

/** "Clear my answer", on the item's header line while something is chosen: it takes the choice back (§5). */
function ClearButton({ question, disabled, onClear }: { question: string; disabled: boolean; onClear: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      // Before the question in the tab order, and alike on every item: it names its question.
      aria-describedby={question}
      disabled={disabled}
      onClick={onClear}
      className={cx("touch-hit ml-auto shrink-0 text-[13px] text-fg-muted disabled:pointer-events-none disabled:opacity-50", textLink)}
    >
      {t("survey.answer.clear")}
    </button>
  );
}

/** The two looks of a scale's point: words on a line, or faces. */
const POINT = {
  words: {
    row: "grid-cols-1 @xl:grid-cols-5",
    point: "min-h-12 items-center gap-3 px-2 @xl:min-h-0 @xl:flex-col @xl:justify-start @xl:gap-2 @xl:px-1 @xl:py-2 @xl:text-center",
    label: "text-sm @xl:text-[12.5px]",
  },
  faces: {
    row: "grid-cols-5",
    point: "flex-col items-center gap-1.5 px-0.5 py-1.5 text-center @xl:gap-2 @xl:px-1 @xl:py-2",
    label: "text-[11.5px] @xl:text-[12.5px]",
  },
} as const;

/**
 * The mark of a scale's point, inside its `group/point` label: the 22 px
 * circle, a thick accent ring once chosen, or the face in its round slot,
 * ink on `accent-soft` once chosen.
 */
export function PointMark({ faces, index }: { faces: boolean; index: number }) {
  if (faces) {
    return (
      <span
        aria-hidden
        className="grid size-10 shrink-0 place-items-center rounded-full text-fg-muted group-has-[:checked]/point:bg-accent-soft group-has-[:checked]/point:text-fg group-has-[:checked]/point:ring-2 group-has-[:checked]/point:ring-inset group-has-[:checked]/point:ring-accent @xl:size-11"
      >
        <Face point={index} className="size-7 @xl:size-[30px]" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="relative size-[22px] shrink-0 rounded-full border-[1.5px] border-line-strong bg-surface group-has-[:checked]/point:border-[6px] group-has-[:checked]/point:border-accent"
    />
  );
}

/** A scale's réglette (DESIGN.md, "The survey, the student's side"); its reading is the results', never drawn: no point is the one to pick. */
function ScalePoints({
  labels,
  faces,
  name,
  point,
  required,
  disabled,
  onPick,
  errorId,
  error,
}: {
  /** The five labels, the negative end first. */
  labels: readonly string[];
  faces: boolean;
  /** The radio group's name. */
  name: string;
  /** The chosen point, 1 to 5, if any. */
  point: number | undefined;
  required: boolean;
  disabled: boolean;
  onPick: (point: number) => void;
  errorId: string;
  error: string | null;
}) {
  const look = POINT[faces ? "faces" : "words"];
  return (
    <div className={cx("grid", look.row)}>
      {labels.map((label, i) => (
        <label
          key={i}
          className={cx(
            "group/point relative flex rounded-field transition-colors",
            look.point,
            FOCUS_RING,
            disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-surface-2",
          )}
        >
          <input
            type="radio"
            name={name}
            checked={point === i + 1}
            required={required}
            disabled={disabled}
            onChange={() => onPick(i + 1)}
            className="sr-only"
            {...fieldErrorProps(errorId, error)}
          />
          {!faces && i > 0 ? <span aria-hidden className={cx(LINE, "top-0 @xl:left-0")} /> : null}
          {!faces && i < labels.length - 1 ? <span aria-hidden className={cx(LINE, "top-1/2 @xl:left-1/2")} /> : null}
          <PointMark faces={faces} index={i} />
          <span
            className={cx(
              "min-w-0 text-balance break-words leading-snug text-fg-muted group-has-[:checked]/point:font-semibold group-has-[:checked]/point:text-fg",
              look.label,
            )}
          >
            {label}
          </span>
        </label>
      ))}
    </div>
  );
}

/**
 * Half of the line between two neighbouring circles, drawn by each point
 * from its circle's centre to its edge: vertical in the list, horizontal in
 * the row, so the halves meet whatever the labels' height. The circle
 * (22 px, 8 px from the edge) covers the joint.
 */
const LINE = "absolute left-[18.5px] h-1/2 w-px bg-line-strong @xl:top-[18.5px] @xl:h-px @xl:w-1/2";

/** The width of a scale's row, which "Not applicable" and the comment share. */
const ROW_WIDTH = "max-w-[680px]";

function ScaleAnswer({ item, answer, onChange, disabled, errorId, error, promptId }: AnswerProps<ScaleItem>) {
  const t = useT();
  const name = useId();
  const commentId = useId();
  const labels = pointLabels(item, t);
  return (
    <>
      <fieldset disabled={disabled} className="min-w-0">
        <legend id={promptId} className={LEGEND}>
          {item.prompt}
        </legend>
        <div className={ROW_WIDTH}>
          <ScalePoints
            labels={labels}
            faces={item.preset === "faces"}
            name={name}
            point={answer.point}
            required={scaleRequired(item, answer)}
            disabled={disabled}
            onPick={(point) => onChange(pickPoint(answer, point))}
            errorId={errorId}
            error={error}
          />
          {item.notApplicable ? (
            <div className="mt-3 border-t border-dashed border-line-strong pt-2">
              <Checkbox
                label={t("survey.scale.notApplicable")}
                checked={answer.notApplicable === true}
                disabled={disabled}
                onChange={(e) => onChange(setNotApplicable(answer, e.target.checked))}
                className="min-h-11 px-2"
              />
            </div>
          ) : null}
        </div>
      </fieldset>
      <FieldError id={errorId}>{error}</FieldError>
      {item.comment ? (
        <div className={cx("flex flex-col gap-1.5", ROW_WIDTH)}>
          <FieldLabel htmlFor={commentId} hint={t("survey.answer.optional")}>
            {t("survey.scale.comment")}
          </FieldLabel>
          <Textarea
            id={commentId}
            rows={2}
            maxLength={SURVEY_LIMITS.comment}
            disabled={disabled}
            value={answer.comment ?? ""}
            onChange={(e) => onChange({ ...answer, comment: e.target.value })}
          />
        </div>
      ) : null}
    </>
  );
}

function ChoiceAnswer({ item, answer, onChange, disabled, errorId, error, promptId }: AnswerProps<ChoiceItem>) {
  const t = useT();
  const name = useId();
  const otherId = useId();
  const otherInput = useRef<HTMLInputElement>(null);
  const type = item.multiple ? "checkbox" : "radio";
  const Mark = item.multiple ? Box : Dot;
  const chosen = answer.options ?? [];
  const otherOn = answer.other !== undefined;
  // A radio says the group is required; a box of several would say it must itself be ticked.
  const required = item.required && !item.multiple;
  return (
    <>
      <fieldset disabled={disabled} className="min-w-0">
        <legend id={promptId} className={LEGEND}>
          {item.prompt}
        </legend>
        <div className="grid grid-cols-1 gap-2">
          {item.options.map((option) => (
            <OptionCard
              key={option.id}
              type={type}
              name={name}
              checked={chosen.includes(option.id)}
              required={required}
              disabled={disabled}
              onChange={() => onChange(toggleOption(item, answer, option.id))}
              errorId={errorId}
              error={error}
            >
              <Mark />
              <OptionLabel>{option.label}</OptionLabel>
            </OptionCard>
          ))}
          {item.other ? (
            <OptionCard
              type={type}
              name={name}
              checked={otherOn}
              required={required}
              disabled={disabled}
              onChange={() => {
                onChange(toggleOther(item, answer, !otherOn));
                // Chosen, its label is what the student writes next.
                if (!otherOn) requestAnimationFrame(() => otherInput.current?.focus());
              }}
              errorId={errorId}
              error={error}
            >
              <Mark />
              <OptionLabel>{t("survey.choice.other")}</OptionLabel>
            </OptionCard>
          ) : null}
        </div>
        {otherOn ? (
          <div className="mt-2 flex flex-col gap-1.5">
            <FieldLabel htmlFor={otherId} hint={t("survey.answer.optional")}>
              {t("survey.answer.otherLabel")}
            </FieldLabel>
            <TextInput
              ref={otherInput}
              id={otherId}
              maxLength={SURVEY_LIMITS.other}
              value={answer.other ?? ""}
              onChange={(e) => onChange({ ...answer, other: e.target.value })}
            />
          </div>
        ) : null}
      </fieldset>
      <FieldError id={errorId}>{error}</FieldError>
    </>
  );
}

function TextAnswer({ item, answer, onChange, disabled, errorId, error }: AnswerProps<TextItem>) {
  const t = useT();
  const id = useId();
  const text = answer.text ?? "";
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className={cx(LEGEND, "mb-1.5")}>
          {item.prompt}
        </label>
        <Textarea
          id={id}
          rows={4}
          maxLength={item.maxLength}
          disabled={disabled}
          value={text}
          onChange={(e) => onChange({ text: e.target.value })}
          {...fieldErrorProps(errorId, error)}
        />
        <p className="text-right text-xs tabular-nums text-fg-faint" aria-hidden>
          {t("survey.answer.count", { n: text.length, max: item.maxLength })}
        </p>
      </div>
      <FieldError id={errorId}>{error}</FieldError>
    </>
  );
}
