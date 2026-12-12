/**
 * The student's answer to one item of a survey (ADR-153 §3–§5), drawn as
 * `mockups/survey-scale.html` validated it. A scale is five labelled
 * points: a vertical list where the item is narrow, the negative end on
 * top, in the order of the desktop's row and of the arrow keys; a row of
 * five where it is wide (a container query: the layout follows the width
 * alone). Faces carry their word beside them. "Not applicable" is a box
 * apart, after a dashed hairline, never a sixth point; the comment is
 * always visible when the item has one. Nothing is preselected, and "Clear
 * my answer" takes a choice back (§5). A choice is the same cards, round
 * for one answer and square for several, "Other" last with its label.
 *
 * Each item says when a send found it missing (`missing`), under its
 * question, and its card turns red; the page puts the reader there.
 */
import { AlertTriangle, Check } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";

import type { SurveyItem } from "@quiz/contracts";
import { SURVEY_LIMITS, type SurveyItemAnswer } from "@quiz/domain";

import { useT } from "../i18n";
import { Markdown } from "../markdown";
import { Badge, Button, Checkbox, cx, FieldLabel, TextInput, Textarea } from "../ui";
import { clearScale, itemDomId, pickPoint, setNotApplicable, toggleOption, toggleOther } from "./answering";
import { scaleLabels } from "./model";
import { Face } from "./ScalePicture";

type ScaleItem = Extract<SurveyItem, { type: "scale" }>;
type ChoiceItem = Extract<SurveyItem, { type: "choice" }>;
type TextItem = Extract<SurveyItem, { type: "text" }>;

interface AnswerProps<I> {
  item: I;
  answer: SurveyItemAnswer;
  onChange: (next: SurveyItemAnswer) => void;
  disabled: boolean;
  /** The id of the item's error line, which its controls name while it shows. */
  errorId: string | undefined;
}

/**
 * One item of the answering screen: an intro's Markdown, or a question's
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
  if (item.type === "intro") {
    return (
      <div id={itemDomId(item.id)} className="space-y-2 px-1 text-sm">
        <Markdown source={item.markdown} />
      </div>
    );
  }
  const props = { answer: answer ?? {}, onChange, disabled, errorId: missing ? errorId : undefined };
  return (
    <article
      id={itemDomId(item.id)}
      className={cx(
        "@container space-y-4 rounded-card border bg-surface p-4 sm:p-5",
        missing ? "border-danger ring-1 ring-inset ring-danger" : "border-line",
      )}
    >
      <p className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-fg-faint">
        {t("survey.item.question", { n: number })}
        {item.required ? <Badge tone="zinc">{t("survey.item.required")}</Badge> : null}
      </p>
      {item.type === "scale" ? (
        <ScaleAnswer item={item} {...props} error={<MissingLine id={errorId} shown={missing} />} />
      ) : item.type === "choice" ? (
        <ChoiceAnswer item={item} {...props} error={<MissingLine id={errorId} shown={missing} />} />
      ) : (
        <TextAnswer item={item} {...props} error={<MissingLine id={errorId} shown={missing} />} />
      )}
    </article>
  );
}

/** "This question needs an answer.", under the question a send found missing. */
function MissingLine({ id, shown }: { id: string; shown: boolean }) {
  const t = useT();
  if (!shown) return null;
  return (
    <p id={id} className="flex items-start gap-2 text-[13px] font-medium text-danger">
      <AlertTriangle className="mt-px size-4 shrink-0" aria-hidden />
      {t("survey.answer.needed")}
    </p>
  );
}

/** The question, as its group's legend. */
const LEGEND = "mb-3 whitespace-pre-wrap text-base font-semibold leading-snug text-fg";

/**
 * One answer card of a scale or a choice: the native input, hidden but
 * reachable (Tab enters, arrows move within a radio group, Space ticks),
 * its mark and its words. Chosen, the card takes the accent's outline.
 */
function OptionCard({
  type,
  name,
  checked,
  disabled,
  onChange,
  errorId,
  wide = false,
  children,
}: {
  type: "radio" | "checkbox";
  name: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
  errorId: string | undefined;
  /** A scale's point in the row of five, once the item is wide. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label
      className={cx(
        "group relative flex min-h-12 items-center gap-3 rounded-field border border-line-strong bg-surface px-3.5 py-2.5 text-fg transition-colors",
        "has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:checked]:ring-1 has-[:checked]:ring-inset has-[:checked]:ring-accent",
        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-fg-faint",
        wide && "@xl:min-h-[92px] @xl:flex-col @xl:justify-start @xl:gap-2 @xl:px-2 @xl:pb-3 @xl:pt-3.5 @xl:text-center",
      )}
    >
      <input
        type={type}
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="sr-only"
        {...(errorId ? { "aria-invalid": true, "aria-describedby": errorId } : {})}
      />
      {children}
    </label>
  );
}

/** The round mark of a single answer: a dot, filled when chosen. */
function Dot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cx(
        "grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] border-line-strong bg-surface group-has-[:checked]:border-accent",
        className,
      )}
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
function OptionLabel({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <span className={cx("min-w-0 text-sm leading-snug group-has-[:checked]:font-semibold", wide && "@xl:text-balance @xl:break-words")}>
      {children}
    </span>
  );
}

/** "Clear my answer": shown while something is chosen, it takes the choice back (§5). */
function ClearButton({ shown, disabled, onClear }: { shown: boolean; disabled: boolean; onClear: () => void }) {
  const t = useT();
  if (!shown) return null;
  return (
    <div className="flex justify-end">
      <Button variant="ghost" size="sm" disabled={disabled} onClick={onClear}>
        {t("survey.answer.clear")}
      </Button>
    </div>
  );
}

function ScaleAnswer({ item, answer, onChange, disabled, errorId, error }: AnswerProps<ScaleItem> & { error: ReactNode }) {
  const t = useT();
  const name = useId();
  const commentId = useId();
  const group = useRef<HTMLFieldSetElement>(null);
  const faces = item.preset === "faces";
  const chosen = answer.point !== undefined || answer.notApplicable === true;
  return (
    <>
      <fieldset ref={group} disabled={disabled} className="min-w-0">
        <legend className={LEGEND}>{item.prompt}</legend>
        <div className="grid grid-cols-1 gap-2 @xl:grid-cols-5">
          {scaleLabels(item, t).map((label, i) => {
            const point = i + 1;
            return (
              <OptionCard
                key={point}
                type="radio"
                name={name}
                checked={answer.point === point}
                disabled={disabled}
                onChange={() => onChange(pickPoint(answer, point))}
                errorId={errorId}
                wide
              >
                <Dot className={faces ? "@xl:hidden" : undefined} />
                {faces ? <Face point={i} className="size-7 shrink-0 text-fg-muted group-has-[:checked]:text-accent @xl:size-9" /> : null}
                <OptionLabel wide>{label || t("survey.scale.point", { n: point })}</OptionLabel>
              </OptionCard>
            );
          })}
        </div>
        {item.notApplicable ? (
          <div className="mt-4 border-t border-dashed border-line-strong pt-3">
            <Checkbox
              label={t("survey.scale.notApplicable")}
              checked={answer.notApplicable === true}
              disabled={disabled}
              onChange={(e) => onChange(setNotApplicable(answer, e.target.checked))}
              className="min-h-11"
            />
          </div>
        ) : null}
      </fieldset>
      {error}
      {item.comment ? (
        <div className="flex flex-col gap-1.5">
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
      <ClearButton
        shown={chosen}
        disabled={disabled}
        onClear={() => {
          onChange(clearScale(answer));
          group.current?.querySelector<HTMLInputElement>("input[type=radio]")?.focus();
        }}
      />
    </>
  );
}

function ChoiceAnswer({ item, answer, onChange, disabled, errorId, error }: AnswerProps<ChoiceItem> & { error: ReactNode }) {
  const t = useT();
  const name = useId();
  const otherId = useId();
  const otherInput = useRef<HTMLInputElement>(null);
  const type = item.multiple ? "checkbox" : "radio";
  const Mark = item.multiple ? Box : Dot;
  const chosen = answer.options ?? [];
  const otherOn = answer.other !== undefined;
  return (
    <>
      <fieldset disabled={disabled} className="min-w-0">
        <legend className={LEGEND}>{item.prompt}</legend>
        <div className="grid grid-cols-1 gap-2">
          {item.options.map((option) => (
            <OptionCard
              key={option.id}
              type={type}
              name={name}
              checked={chosen.includes(option.id)}
              disabled={disabled}
              onChange={() => onChange(toggleOption(item, answer, option.id))}
              errorId={errorId}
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
              disabled={disabled}
              onChange={() => {
                onChange(toggleOther(item, answer, !otherOn));
                // Chosen, its label is what the student writes next.
                if (!otherOn) requestAnimationFrame(() => otherInput.current?.focus());
              }}
              errorId={errorId}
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
      {error}
      {item.multiple ? null : (
        <ClearButton shown={chosen.length > 0 || otherOn} disabled={disabled} onClear={() => onChange({})} />
      )}
    </>
  );
}

function TextAnswer({ item, answer, onChange, disabled, errorId, error }: AnswerProps<TextItem> & { error: ReactNode }) {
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
          {...(errorId ? { "aria-invalid": true, "aria-describedby": errorId } : {})}
        />
        <p className="text-right text-xs tabular-nums text-fg-faint" aria-hidden>
          {t("survey.answer.count", { n: text.length, max: item.maxLength })}
        </p>
      </div>
      {error}
    </>
  );
}
