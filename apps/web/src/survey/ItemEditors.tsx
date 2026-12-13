import { ArrowDown, ArrowUp, Copy, Plus, Trash2, X } from "lucide-react";
import { useId, type ReactNode } from "react";

import type { SurveyItem } from "@quiz/contracts";
import { SCALE_POINTS, SCALE_PRESETS, SURVEY_LIMITS, scaleReading, type ScalePreset } from "@quiz/domain";

import { useT } from "../i18n";
import { MarkdownField } from "../markdown/MarkdownField";
import { Button, Card, cx, Field, IconButton, Menu, Segmented, SettingRow, Switch, Textarea, type MenuItem } from "../ui";
import { freshId, moved, presetLabelKey, withPreset } from "./model";
import { ScalePicture } from "./ScalePicture";

/*
 * The editors of a survey's items (ADR-153 §3–§5): one per type, each a
 * controlled view of its item that hands every change back whole. The
 * scale's follows `mockups/survey-scale.html`, validated by the product
 * owner: a picker of the presets as cards, five fields for a custom scale
 * with its reading, then the three switches.
 */

type Of<T extends SurveyItem["type"]> = Extract<SurveyItem, { type: T }>;

interface EditorProps<T extends SurveyItem["type"]> {
  item: Of<T>;
  onChange: (next: Of<T>) => void;
}

/** The question of an answerable item, a few lines. */
function PromptField({ value, onChange }: { value: string; onChange: (prompt: string) => void }) {
  const t = useT();
  return (
    <Textarea
      label={t("survey.item.prompt")}
      rows={2}
      className="min-h-16!"
      value={value}
      maxLength={SURVEY_LIMITS.prompt}
      placeholder={t("survey.item.prompt.placeholder")}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** An on/off setting of an item: its title, what it means, the switch. */
function SwitchRow({ title, desc, checked, onChange }: { title: string; desc: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <SettingRow title={title} desc={desc}>
      <Switch checked={checked} onChange={onChange} label={title} />
    </SettingRow>
  );
}

/** The preset picker (§4): one card per preset, its picture and its first and last words. */
function PresetPicker({ item, onPick }: { item: Of<"scale">; onPick: (preset: ScalePreset) => void }) {
  const t = useT();
  const name = useId();
  const ends = (preset: ScalePreset): string => {
    if (preset === "pace") return t("survey.scale.reading.centered");
    if (preset === "custom") {
      const labels = item.preset === "custom" ? (item.labels ?? []) : [];
      return t("survey.scale.ends", {
        first: labels[0]?.trim() || t("survey.scale.point", { n: 1 }),
        last: labels[SCALE_POINTS - 1]?.trim() || t("survey.scale.point", { n: SCALE_POINTS }),
      });
    }
    return t("survey.scale.ends", { first: t(presetLabelKey(preset, 1)), last: t(presetLabelKey(preset, 5)) });
  };
  return (
    <div role="radiogroup" aria-label={t("survey.type.scale")} className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
      {SCALE_PRESETS.map((preset) => {
        const checked = item.preset === preset;
        return (
          <label
            key={preset}
            className={cx(
              "relative flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border p-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent",
              checked ? "border-accent bg-accent-soft shadow-[inset_0_0_0_1px_var(--color-accent)]" : "border-line-strong bg-surface hover:border-fg-faint",
            )}
          >
            <input
              type="radio"
              name={name}
              value={preset}
              checked={checked}
              onChange={() => onPick(preset)}
              className="pointer-events-none absolute size-px opacity-0"
            />
            <span className="text-sm font-semibold">{t(`survey.preset.${preset}`)}</span>
            <ScalePicture faces={preset === "faces"} reading={scaleReading(preset === item.preset ? item : { preset })} />
            <span className="text-xs leading-snug text-fg-muted">{ends(preset)}</span>
          </label>
        );
      })}
    </div>
  );
}

export function ScaleEditor({ item, onChange }: EditorProps<"scale">) {
  const t = useT();
  const labels = item.labels ?? Array.from({ length: SCALE_POINTS }, () => "");
  const setLabel = (i: number, label: string) => onChange({ ...item, labels: labels.map((l, j) => (j === i ? label : l)) });
  return (
    <div className="space-y-4">
      <PromptField value={item.prompt} onChange={(prompt) => onChange({ ...item, prompt })} />
      <PresetPicker item={item} onPick={(preset) => onChange(withPreset(item, preset, t))} />
      {item.preset === "custom" ? (
        <div className="space-y-3">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2">
            {labels.map((label, i) => (
              <Field
                key={i}
                fullWidth
                label={i === 2 ? t("survey.scale.middle") : t("survey.scale.point", { n: i + 1 })}
                value={label}
                maxLength={SURVEY_LIMITS.scaleLabel}
                onChange={(e) => setLabel(i, e.target.value)}
              />
            ))}
          </div>
          <SettingRow title={t("survey.scale.reading")} desc={t("survey.scale.reading.desc")} stacked>
            <Segmented
              name={`reading-${item.id}`}
              label={t("survey.scale.reading")}
              value={scaleReading(item)}
              onChange={(reading) => onChange({ ...item, reading })}
              options={[
                { value: "diverging", label: t("survey.scale.reading.diverging") },
                { value: "centered", label: t("survey.scale.reading.centered") },
              ]}
            />
          </SettingRow>
        </div>
      ) : null}
      <div className="divide-y divide-line">
        <SwitchRow
          title={t("survey.scale.comment")}
          desc={t("survey.scale.comment.desc")}
          checked={item.comment}
          onChange={(comment) => onChange({ ...item, comment })}
        />
        <SwitchRow
          title={t("survey.scale.notApplicable")}
          desc={t("survey.scale.notApplicable.desc")}
          checked={item.notApplicable}
          onChange={(notApplicable) => onChange({ ...item, notApplicable })}
        />
        <RequiredRow item={item} onChange={onChange} />
      </div>
    </div>
  );
}

function RequiredRow<T extends Of<"scale"> | Of<"choice"> | Of<"text">>({ item, onChange }: EditorProps<T["type"]> & { item: T }) {
  const t = useT();
  return (
    <SwitchRow
      title={t("survey.item.required")}
      desc={t("survey.item.required.desc")}
      checked={item.required}
      onChange={(required) => (onChange as (next: T) => void)({ ...item, required })}
    />
  );
}

export function ChoiceEditor({ item, onChange }: EditorProps<"choice">) {
  const t = useT();
  const setOptions = (options: Of<"choice">["options"]) => onChange({ ...item, options });
  const last = item.options.length - 1;
  return (
    <div className="space-y-4">
      <PromptField value={item.prompt} onChange={(prompt) => onChange({ ...item, prompt })} />
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-medium">{t("survey.choice.options")}</legend>
        {item.options.map((option, i) => (
          <div key={option.id} className="flex items-center gap-1">
            <Field
              fullWidth
              labelHidden
              label={t("survey.choice.option", { n: i + 1 })}
              value={option.label}
              maxLength={SURVEY_LIMITS.optionLabel}
              onChange={(e) => setOptions(item.options.map((o) => (o.id === option.id ? { ...o, label: e.target.value } : o)))}
            />
            <IconButton size="sm" label={t("survey.item.moveUp")} disabled={i === 0} onClick={() => setOptions(moved(item.options, i, -1))}>
              <ArrowUp />
            </IconButton>
            <IconButton size="sm" label={t("survey.item.moveDown")} disabled={i === last} onClick={() => setOptions(moved(item.options, i, 1))}>
              <ArrowDown />
            </IconButton>
            <IconButton
              size="sm"
              label={t("survey.choice.remove", { n: i + 1 })}
              disabledReason={item.options.length === 1 ? t("survey.choice.lastOption") : null}
              onClick={() => setOptions(item.options.filter((o) => o.id !== option.id))}
            >
              <X />
            </IconButton>
          </div>
        ))}
        {item.options.length < SURVEY_LIMITS.options ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setOptions([...item.options, { id: freshId(item.options.map((o) => o.id)), label: "" }])}
          >
            <Plus /> {t("survey.choice.add")}
          </Button>
        ) : null}
      </fieldset>
      <SettingRow title={t("survey.choice.answers")}>
        <Segmented
          name={`multiple-${item.id}`}
          label={t("survey.choice.answers")}
          value={item.multiple ? "several" : "one"}
          onChange={(v) => onChange({ ...item, multiple: v === "several" })}
          options={[
            { value: "one", label: t("survey.choice.one") },
            { value: "several", label: t("survey.choice.several") },
          ]}
        />
      </SettingRow>
      <div className="divide-y divide-line">
        <SwitchRow
          title={t("survey.choice.other")}
          desc={t("survey.choice.other.desc")}
          checked={item.other}
          onChange={(other) => onChange({ ...item, other })}
        />
        <RequiredRow item={item} onChange={onChange} />
      </div>
    </div>
  );
}

export function TextEditor({ item, onChange }: EditorProps<"text">) {
  return (
    <div className="space-y-4">
      <PromptField value={item.prompt} onChange={(prompt) => onChange({ ...item, prompt })} />
      <div className="divide-y divide-line">
        <RequiredRow item={item} onChange={onChange} />
      </div>
    </div>
  );
}

/**
 * A text between questions: the question editor's own markdown field (its
 * rich surface and its source), as the evaluation's intro is written. No
 * image: a survey has no asset of its own. Its limit is not a `maxLength`
 * (a rich surface has none): a text over it is not saved, and its card says
 * so (`SurveyEditor`).
 */
export function IntroEditor({ item, onChange }: EditorProps<"intro">) {
  const t = useT();
  return (
    <MarkdownField
      label={t("survey.intro.text")}
      value={item.markdown}
      placeholder={t("survey.intro.placeholder")}
      onChange={(markdown) => onChange({ ...item, markdown })}
    />
  );
}

/** The editor of any item: its type's. */
export function ItemEditor({ item, onChange }: { item: SurveyItem; onChange: (next: SurveyItem) => void }) {
  switch (item.type) {
    case "scale":
      return <ScaleEditor item={item} onChange={onChange} />;
    case "choice":
      return <ChoiceEditor item={item} onChange={onChange} />;
    case "text":
      return <TextEditor item={item} onChange={onChange} />;
    case "intro":
      return <IntroEditor item={item} onChange={onChange} />;
  }
}

/**
 * One item in its card: its number and type above, its moves on the right
 * (up and down at once, duplicate and remove in its menu), then its editor
 * or, read-only, `children`.
 */
export function ItemCard({
  heading,
  index,
  count,
  onMove,
  onDuplicate,
  onRemove,
  incomplete,
  children,
}: {
  heading: string;
  index: number;
  count: number;
  /** Absent: the card is read-only, it offers no move. */
  onMove?: (by: -1 | 1) => void;
  onDuplicate?: () => void;
  onRemove?: () => void;
  /** Said under the heading: why this item is not saved yet. */
  incomplete?: string | null;
  children: ReactNode;
}) {
  const t = useT();
  const items: MenuItem[] = [
    ...(onDuplicate ? [{ label: t("survey.duplicate"), icon: Copy, onSelect: onDuplicate }] : []),
    ...(onRemove ? [{ label: t("survey.item.remove"), icon: Trash2, danger: true, onSelect: onRemove }] : []),
  ];
  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-faint">{heading}</h3>
          {incomplete ? <p className="mt-0.5 text-xs text-warning">{incomplete}</p> : null}
        </div>
        {onMove ? (
          <span className="flex items-center">
            <IconButton size="sm" label={t("survey.item.moveUp")} disabled={index === 0} onClick={() => onMove(-1)}>
              <ArrowUp />
            </IconButton>
            <IconButton size="sm" label={t("survey.item.moveDown")} disabled={index === count - 1} onClick={() => onMove(1)}>
              <ArrowDown />
            </IconButton>
            {items.length > 0 ? <Menu label={t("common.rowActions", { name: heading })} items={items} /> : null}
          </span>
        ) : null}
      </div>
      {children}
    </Card>
  );
}
