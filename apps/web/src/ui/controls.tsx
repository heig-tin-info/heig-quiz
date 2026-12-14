import { CalendarRange, Check, CircleAlert, LayoutDashboard, LayoutGrid, List, ListTree, Loader2, Minus, Search, X } from "lucide-react";
import { useId } from "react";
import type { ReactNode } from "react";

import {
  areaClass,
  buttonClass,
  controlSize,
  cx,
  ErrorText as ErrorTextBase,
  inputSize,
  label as fieldLabel,
  Button as ButtonBase,
  Segmented,
  Select as SelectBase,
  Switch as SwitchBase,
  TextInput,
  textareaClass,
  type ButtonSize,
  type ButtonVariant,
  type ControlSize,
} from "@quiz/ui";

import { useT } from "../i18n";
import { HelpIcon, Tip, type IconType } from "./layers";

// --- Buttons ---

/*
 * The class list of a button (`buttonClass`, seven variants, three sizes) is
 * written once, in `@quiz/ui`, where the question types read it too; <Button>,
 * <LinkButton> and the raw anchors of the app wear the same list.
 */
export { buttonClass };
export type { ButtonVariant };

/** A link in running text: the parent's ink until hovered, then `fg` and an underline. */
export const textLink = "underline-offset-2 transition-colors hover:text-fg hover:underline";

export function Button({
  children,
  variant = "primary",
  size = "md",
  loading,
  className = "",
  ...props
}: React.ComponentPropsWithRef<"button"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner in place of the leading icon and disables the button. */
  loading?: boolean;
}) {
  return (
    <ButtonBase {...props} variant={variant} size={size} disabled={props.disabled || loading} className={className}>
      {loading ? <Loader2 className="animate-spin" /> : null}
      {children}
    </ButtonBase>
  );
}

/**
 * A click on a link that the app may route itself: the main button, no
 * modifier, not already taken. A new tab, a new window, a download or a
 * middle click stays the browser's, which follows the link's real `href`.
 */
export function isPlainClick(event: React.MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/** Anchor styled as a button (external links, downloads, plain navigations). */
export function LinkButton({
  children,
  variant = "secondary",
  size = "md",
  className = "",
  ...props
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <a {...props} className={buttonClass(variant, size, className)}>
      {children}
    </a>
  );
}

// --- Form controls ---

/*
 * The control scale (`controlSize`, sm 28 / md 34 / lg 40), the field chrome
 * (`inputClass`, a pill with no width and no height of its own), its size
 * slice (`inputSize`) and the multi-line field (`textareaClass`, a soft
 * square, which `Textarea` wears) are written once, in `@quiz/ui`: the editors
 * and players of the question types wear them too, so a field in a question
 * editor is the field of every other form of the app (ADR-094).
 */
export { areaClass, TextInput };

/**
 * Label above a control; used by Field, Select and Textarea.
 *
 * The <label> covers the text only. A <label> wrapping the help "?" button
 * makes that BUTTON its labelled control, which leaves the real input with no
 * accessible name and turns a click on the label into a click on help; so the
 * row is a div and the label points at the control through `htmlFor`.
 */
export function FieldLabel({
  children,
  htmlFor,
  help,
  hint,
  hidden = false,
}: {
  children: ReactNode;
  /** Id of the control this labels; omit for a label with no control. */
  htmlFor?: string;
  help?: string;
  hint?: ReactNode;
  /** Read, not shown: a `SettingRow`'s title shows it. */
  hidden?: boolean;
}) {
  return (
    <div className={hidden ? "sr-only" : fieldLabel}>
      <label htmlFor={htmlFor}>{children}</label>
      {help ? <HelpIcon topic={help} /> : null}
      {hint ? <span className="ml-auto font-normal text-fg-faint">{hint}</span> : null}
    </div>
  );
}

/** The input of a `Field`, with its unit laid over the right edge; the input alone when there is none. */
function SuffixWrap({ suffix, id, size, children }: { suffix?: string; id: string; size: ControlSize; children: ReactNode }) {
  if (!suffix) return <>{children}</>;
  return (
    <span className="relative block">
      {children}
      <span
        id={`${id}-suffix`}
        className={cx("pointer-events-none absolute inset-y-0 flex items-center text-xs text-fg-muted", controlSize[size].edgeRight)}
      >
        {suffix}
      </span>
    </span>
  );
}

export function Field({
  label,
  help,
  hint,
  labelHidden = false,
  action,
  description,
  suffix,
  fullWidth,
  size = "md",
  width = "w-52",
  className = "",
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "size"> & {
  label: string;
  help?: string;
  /** Right-aligned note on the label line. */
  hint?: ReactNode;
  /**
   * The field sits at the right of a `SettingRow` whose title says it: the
   * label is read, not shown, and an `action` comes before the input, so
   * the inputs of two rows end on one edge.
   */
  labelHidden?: boolean;
  /** A button beside the input, outside its width: a shortcut that fills it (`EndOfWeek`). */
  action?: ReactNode;
  /** What the value is, one line under the input, read with it (`aria-describedby`). */
  description?: ReactNode;
  /**
   * A unit shown inside the field, on the right of the value ("min"). It is
   * part of the field's description, so a screen reader hears "Duration, 45,
   * min"; give the input `text-right tabular-nums` for a number.
   */
  suffix?: string;
  /** Stretch label and input to the parent width (grid cells). */
  fullWidth?: boolean;
  /** Control size of the scale: `sm` 28 px for a table row, `md` 34 px by default, `lg` 40 px. */
  size?: ControlSize;
  /**
   * Width utility, on the wrapper so the label shares it. It lives here and
   * not in `className` because two width utilities on the same element are
   * resolved by the stylesheet order, not by the caller's intent.
   */
  width?: string;
}) {
  const auto = useId();
  const id = props.id ?? auto;
  const box = fullWidth ? "w-full" : width;
  const input = (
    <SuffixWrap suffix={suffix} id={id} size={size}>
      <TextInput
        {...props}
        // Added to, never replaced by, a caller's own (`fieldErrorProps`).
        aria-describedby={
          [description ? `${id}-description` : null, suffix ? `${id}-suffix` : null, props["aria-describedby"]]
            .filter(Boolean)
            .join(" ") || undefined
        }
        id={id}
        size={size}
        className={cx("w-full", suffix && controlSize[size].padRight, className)}
      />
    </SuffixWrap>
  );
  return (
    // With an action, the width is the input's and the action stands beside it.
    <div className={cx("flex flex-col gap-1.5", !action && box)}>
      <FieldLabel htmlFor={id} help={help} hint={hint} hidden={labelHidden}>
        {label}
      </FieldLabel>
      {action ? (
        // At the right of a row the action comes first, so the inputs of two rows end on one edge.
        <div className="flex items-center gap-1">
          {labelHidden ? action : null}
          <div className={box}>{input}</div>
          {labelHidden ? null : action}
        </div>
      ) : (
        input
      )}
      {description ? (
        <p id={`${id}-description`} className="text-xs text-fg-muted">
          {description}
        </p>
      ) : null}
    </div>
  );
}

/** Native select: the field chrome (a pill) and a chevron. */
export function Select({
  label,
  help,
  size = "md",
  width,
  className = "",
  children,
  ...props
}: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size"> & {
  label?: string;
  help?: string;
  /** Control size of the scale: `sm` 28 px for a table row, `md` 34 px by default, `lg` 40 px. */
  size?: ControlSize;
  /** Width utility on the wrapper; without it the select sizes to its parent. */
  width?: string;
}) {
  const auto = useId();
  const id = props.id ?? auto;
  const control = (
    <SelectBase {...props} id={id} size={size} width={width} className={className}>
      {children}
    </SelectBase>
  );
  if (!label) return control;
  // The width sits on the control; the label column takes it from there.
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id} help={help}>
        {label}
      </FieldLabel>
      {control}
    </div>
  );
}

export function Textarea({
  label,
  help,
  className = "",
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; help?: string }) {
  // No `size` prop here on purpose: a textarea's height is its content, not
  // one of the two control heights.
  const auto = useId();
  const id = props.id ?? auto;
  const control = (
    <textarea
      {...props}
      id={id}
      className={cx(textareaClass, "min-h-24 w-full", className)}
    />
  );
  if (!label) return control;
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id} help={help}>
        {label}
      </FieldLabel>
      {control}
    </div>
  );
}

/**
 * The search box: a `Field` with a leading icon (same chrome, same scale,
 * same pill), minus the label. It keeps its own width so toolbars stay
 * aligned; `md` by default, 34 px like the controls it sits beside.
 */
export function SearchInput({
  className = "w-56",
  size = "md",
  ...props
}: Omit<React.ComponentPropsWithRef<"input">, "size"> & { size?: ControlSize }) {
  const scale = controlSize[size];
  return (
    <label className={cx("relative block", className)}>
      <Search
        className={cx("pointer-events-none absolute top-1/2 -translate-y-1/2 text-fg-faint", scale.icon, scale.iconLeft)}
      />
      <TextInput type="search" {...props} size={size} className={cx(scale.iconPad, "w-full")} />
    </label>
  );
}

/**
 * A value you switch on, drawn as a pill rather than as a box with a label
 * beside it (DESIGN.md › Components).
 *
 * A column of checkboxes is the right shape for a list of independent
 * settings; it is the wrong shape for a SET of values — the type of a
 * question, a difficulty, a tag — where the reader wants to see what is on
 * at a glance and where the labels are two words long. Ticked boxes laid out
 * in rows collide as soon as one label is long; pills carry their own
 * bounds, wrap cleanly and say "pressed" with a fill instead of a glyph.
 *
 * It is a real `aria-pressed` button, so a screen reader hears the state and
 * the label without the two ever getting separated. Containers lay them out
 * with `flex flex-wrap gap-2`.
 */
/**
 * A value in a removable pill: a filter of a search bar, an alias of a
 * concept. `remove` names the action ("Remove alias"); the cross is labelled
 * `remove — label`. A `warning` dashes the pill and says why beside the label.
 */
export function Chip({
  label,
  remove,
  warning,
  onRemove,
  disabled,
}: {
  label: string;
  remove: string;
  warning?: string | undefined;
  onRemove: () => void;
  disabled?: boolean;
}) {
  return (
    <span
      title={warning}
      className={cx(
        "inline-flex h-6 items-center gap-1 rounded-full pl-2.5 pr-1 text-xs font-medium",
        warning ? "border border-dashed border-fg-faint bg-surface text-fg-muted" : "bg-surface-3 text-fg-muted",
      )}
    >
      {warning ? <CircleAlert className="size-3 shrink-0 text-warning" aria-hidden /> : null}
      {label}
      {warning ? <span className="font-normal text-fg-faint">· {warning}</span> : null}
      <button
        type="button"
        disabled={disabled}
        aria-label={`${remove} — ${label}`}
        onClick={onRemove}
        className="rounded-full p-0.5 text-fg-faint transition-colors hover:bg-line-strong hover:text-fg"
      >
        <X className="size-3" />
      </button>
    </span>
  );
}

export function ToggleChip({
  label,
  icon: Icon,
  pressed,
  onToggle,
  tone = "accent",
  disabled,
  size = "sm",
  className = "",
  "aria-label": ariaLabel,
}: {
  label: ReactNode;
  icon?: IconType;
  /**
   * On or off. `undefined` drops `aria-pressed` altogether, for the one pill
   * in a row that is an ACTION and not a value ("Show all (37)"): announcing
   * it as an unpressed toggle would promise a state it does not have.
   */
  pressed?: boolean;
  onToggle: () => void;
  /**
   * `neutral` for a chip on a screen whose accent belongs to something else
   * (the player's own tools under a question, issue #128): pressed, it is
   * filled `fg` with `surface` text — the progress strip's "done" fill, as
   * plain to read as the accent one, without taking the screen's colour.
   */
  tone?: "accent" | "neutral";
  disabled?: boolean;
  /** Size of the control scale; a chip is `sm` (28 px) unless its toolbar is `md`. */
  size?: ControlSize;
  className?: string;
  /** For a chip whose visible label is a bare number ("3" is not a name). */
  "aria-label"?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onToggle}
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-control border font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50",
        inputSize[size],
        pressed
          ? tone === "neutral"
            ? "border-fg bg-fg text-surface"
            : "border-accent bg-accent-soft text-accent"
          : "border-line-strong bg-surface text-fg-muted hover:border-fg-faint hover:text-fg",
        className,
      )}
    >
      {Icon ? <Icon className="size-3.5 shrink-0" /> : null}
      {label}
    </button>
  );
}

/**
 * Checkbox with the accent tick, label on the right. `indeterminate` is the
 * box of a group some of whose members are ticked: a dash on the accent
 * fill, and the native `indeterminate` state, which a screen reader
 * announces as "mixed". A click still sends `onChange`, as for any box.
 */
export function Checkbox({
  label,
  indeterminate = false,
  className = "",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; indeterminate?: boolean }) {
  return (
    <label className={cx("touch-hit inline-flex cursor-pointer items-center gap-2.5 text-sm", props.disabled && "opacity-50", className)}>
      <span className="relative inline-flex size-4 shrink-0">
        <input
          type="checkbox"
          {...props}
          ref={(el) => {
            if (el) el.indeterminate = indeterminate;
          }}
          className="peer size-4 appearance-none rounded-[5px] border border-line-strong bg-surface transition-colors checked:border-accent checked:bg-accent indeterminate:border-accent indeterminate:bg-accent"
        />
        <Check className="pointer-events-none absolute inset-0 m-auto size-3 text-on-fill opacity-0 peer-checked:opacity-100 peer-indeterminate:opacity-0" strokeWidth={3} />
        <Minus className="pointer-events-none absolute inset-0 m-auto size-3 text-on-fill opacity-0 peer-indeterminate:opacity-100" strokeWidth={3} />
      </span>
      {label}
    </label>
  );
}

/**
 * One choice of a list of radios drawn as rows (the regrade's versions, the
 * pairing's exams, the GitHub organizations): the accent ring, the row tinted
 * `accent-soft` when checked, `surface-2` on hover. The radio is centred on
 * the first line of the row's own text size (`h-[1lh]`), so a 15 px title
 * and a 14 px one both line up without a per-site margin. `className` is the
 * row's padding and text size, whole: `cx` does not merge, so it replaces the
 * default rather than fighting it. Wrap the rows in a `fieldset`.
 */
export function RadioRow<V extends string | number>({
  name,
  value,
  checked,
  disabled,
  onPick,
  children,
  className = "px-3 py-2.5 text-sm",
}: {
  name: string;
  value: V;
  checked: boolean;
  disabled?: boolean;
  onPick: (value: V) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label
      className={cx(
        "flex items-start gap-3 transition-colors",
        disabled
          ? "cursor-not-allowed opacity-60"
          : checked
            ? "cursor-pointer bg-accent-soft"
            : "cursor-pointer hover:bg-surface-2",
        className,
      )}
    >
      <span className="flex h-[1lh] shrink-0 items-center">
        <input
          type="radio"
          name={name}
          value={value}
          checked={checked}
          disabled={disabled}
          onChange={() => onPick(value)}
          className="size-4 appearance-none rounded-full border border-line-strong bg-surface transition-[border-width] checked:border-[5px] checked:border-accent"
        />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

/*
 * The segmented control (`Segmented`) and the on/off `Switch` are written
 * once, in `@quiz/ui`: the question editors use the very same ones, their
 * `wrap` and `labelledBy` beside the app's `size` and `label`. The app's
 * `Switch` adds a `disabledReason`: the switch is held, disabled, and its
 * tooltip says why; a wrapper takes the hover and the focus a disabled
 * control cannot, as `HeldButton` and `IconButton` do.
 */
export { Segmented };

export function Switch({
  disabledReason,
  ...props
}: React.ComponentProps<typeof SwitchBase> & { disabledReason?: string | null }) {
  if (!disabledReason) return <SwitchBase {...props} />;
  return (
    <Tip label={disabledReason}>
      <span tabIndex={0} className="inline-flex rounded-full">
        <SwitchBase {...props} disabled />
      </span>
    </Tip>
  );
}

/**
 * One option of a `Segmented` that switches between pictures of the same
 * list (table, cards, map…): the icon alone, its name for the pointer
 * (`title`) and the reader (`sr-only`). A pair of words beside the icons
 * would weigh more than the switch.
 */
function iconOption<T extends string>(value: T, icon: ReactNode, label: string) {
  return {
    value,
    label: (
      <span title={label} className="flex items-center">
        {icon}
        <span className="sr-only">{label}</span>
      </span>
    ),
  };
}

/** The pictures a list can be drawn as, each with its icon. */
export type ViewName = "cards" | "list" | "schedule" | "map" | "tree";
const VIEW_ICONS: Record<ViewName, IconType> = {
  cards: LayoutGrid,
  list: List,
  schedule: CalendarRange,
  map: LayoutDashboard,
  tree: ListTree,
};

/**
 * The switch between pictures of the same list (cards, a table, a schedule,
 * a map, a tree), in the order given: icons only (`iconOption`), at the list's
 * top right. `label` names the group when no caption does.
 */
export function ViewSwitch<V extends ViewName>({
  name,
  views,
  value,
  onChange,
  size,
  label,
}: {
  name: string;
  views: readonly V[];
  value: V;
  onChange: (view: V) => void;
  size?: "sm" | "md";
  label?: string;
}) {
  const t = useT();
  // Literal keys, so the unused-keys test still sees them.
  const labels: Record<ViewName, string> = {
    cards: t("view.cards"),
    list: t("view.list"),
    schedule: t("view.schedule"),
    map: t("view.map"),
    tree: t("view.tree"),
  };
  return (
    <Segmented
      name={name}
      size={size}
      label={label}
      value={value}
      onChange={onChange}
      options={views.map((view) => {
        // Annotated: indexed by the generic `V`, the icon's props do not resolve in JSX.
        const Icon: IconType = VIEW_ICONS[view];
        return iconOption(view, <Icon className="size-4" />, labels[view]);
      })}
    />
  );
}
export { ErrorText } from "@quiz/ui";

/**
 * A field's error, said under it: `fieldErrorProps` on the control whose id
 * is `id` (`aria-invalid`, and `aria-describedby` pointing at the message),
 * `<FieldError id>` under it. Both are nothing while there is no message.
 */
export function fieldErrorProps(id: string, message: ReactNode) {
  return message ? { "aria-invalid": true as const, "aria-describedby": errorDomId(id) } : {};
}

/** The DOM id `<FieldError id>` gives its message, for a control described otherwise than by `fieldErrorProps`. */
export const errorDomId = (id: string) => `${id}-error`;

export function FieldError({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  return children ? (
    <ErrorTextBase id={errorDomId(id)} className={className}>
      {children}
    </ErrorTextBase>
  ) : null;
}

/**
 * Settings row: label + a description of the CURRENT choice on the left
 * (one dynamic line, not one per option), the control on the right.
 * `stacked`: a control that is a list (branches, protected files) lies under
 * the title rather than beside it.
 */
export function SettingRow({
  title,
  desc,
  help,
  stacked = false,
  children,
  className = "",
}: {
  title: ReactNode;
  desc?: ReactNode;
  help?: string;
  stacked?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const text = (
    <div className={stacked ? undefined : "min-w-0 flex-1 basis-56"}>
      <span className="flex items-center gap-1 text-sm font-medium text-fg">
        {title}
        {help ? <HelpIcon topic={help} /> : null}
      </span>
      {desc ? <p className="mt-0.5 text-[13px] text-fg-muted">{desc}</p> : null}
    </div>
  );
  if (stacked) {
    return (
      <div className={cx("space-y-2.5 py-3", className)}>
        {text}
        {children}
      </div>
    );
  }
  return (
    // The row wraps rather than squeezing: the text keeps a 14 rem floor, so a
    // wide control (segmented, select) drops to its own line on a phone while a
    // switch, which costs 40 px, stays on the label's line at any width.
    <div
      className={cx(
        "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3",
        className,
      )}
    >
      {text}
      {children ? <div className="flex shrink-0 items-center gap-2">{children}</div> : null}
    </div>
  );
}
