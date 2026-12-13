import { ChevronDown, FileText, ListChecks, MessageSquareText, Plus, SlidersHorizontal, Text } from "lucide-react";
import { useMemo } from "react";

import type { SurveyComments, SurveyItem } from "@quiz/contracts";
import { SURVEY_COMMENTS, SURVEY_LIMITS, type SurveyItemType } from "@quiz/domain";

import { useConfirm } from "../confirm";
import { useT, type TFunction } from "../i18n";
import { Button, Card, EmptyState, Menu, Segmented, SectionHeading, SettingRow, SyncBadge, type IconType, type MenuItem } from "../ui";
import type { SurveyDraft } from "./draft";
import { ItemCard, ItemEditor } from "./ItemEditors";
import { commentsNotice, duplicated, itemComplete, moved, newItem } from "./model";

/** The add menu's types, in its order, each with its icon. */
const ADDABLE: readonly { type: SurveyItemType; icon: IconType }[] = [
  { type: "scale", icon: SlidersHorizontal },
  { type: "choice", icon: ListChecks },
  { type: "text", icon: MessageSquareText },
  { type: "intro", icon: Text },
];

/** An item's heading: "Question 2 · Scale", or the text between questions, unnumbered. */
export function itemHeadings(items: readonly SurveyItem[], t: TFunction): string[] {
  let n = 0;
  return items.map((item) =>
    item.type === "intro" ? t("survey.type.intro") : `${t("survey.item.question", { n: ++n })} · ${t(`survey.type.${item.type}`)}`,
  );
}

/** "Add ▾": the four types of item. */
/**
 * Why an item is not saved yet, under its card: an intro over its limit says
 * the limit and its length (the evaluation intro's words: a rich surface has
 * no `maxLength`), any other gap that it is not written yet.
 */
function incompleteReason(item: SurveyItem, t: TFunction): string {
  if (item.type !== "intro") return t("survey.item.incomplete");
  const n = item.markdown.trim().length;
  return n > SURVEY_LIMITS.intro ? t("eval.questions.intro.tooLong", { max: SURVEY_LIMITS.intro, n }) : t("survey.item.incomplete.intro");
}

function AddItem({ onAdd, variant }: { onAdd: (type: SurveyItemType) => void; variant: "primary" | "secondary" }) {
  const t = useT();
  const items: MenuItem[] = ADDABLE.map(({ type, icon }) => ({
    label: t(`survey.type.${type}`),
    description: t(`survey.type.${type}.desc`),
    icon,
    onSelect: () => onAdd(type),
  }));
  return (
    <Menu
      label={t("survey.item.add")}
      align="start"
      items={items}
      trigger={
        <Button variant={variant}>
          <Plus /> {t("survey.item.add")} <ChevronDown />
        </Button>
      }
    />
  );
}

/**
 * The comments setting (§20) and, under it, the sentence the students will
 * read in the survey's notice (§10): what the class may see of their
 * comments.
 */
function CommentsSetting({ value, onChange }: { value: SurveyComments; onChange: (next: SurveyComments) => void }) {
  const t = useT();
  return (
    <Card className="px-4 sm:px-5">
      <SettingRow
        title={t("survey.comments")}
        desc={commentsNotice(value, t)}
      >
        <Segmented
          name="survey-comments"
          label={t("survey.comments")}
          value={value}
          onChange={onChange}
          options={SURVEY_COMMENTS.map((c) => ({ value: c, label: t(`survey.comments.${c}`) }))}
        />
      </SettingRow>
    </Card>
  );
}

/**
 * The editor of a draft or a scheduled survey (ADR-153 §3–§5, §20): its
 * items, added from a short menu, moved, duplicated and removed, each
 * edited in its card; and the comments setting. The page holds the draft
 * and its autosave (`useSurveyDraft`); an item not complete yet is not
 * saved, and its card says so.
 */
export function SurveyEditor({ draft: control }: { draft: SurveyDraft }) {
  const t = useT();
  const confirm = useConfirm();
  const { value: draft, setItems } = control;
  const headings = useMemo(() => itemHeadings(draft.items, t), [draft.items, t]);

  const add = (type: SurveyItemType) => setItems([...draft.items, newItem(type, draft.items)]);
  const remove = async (index: number) => {
    const item = draft.items[index]!;
    if (
      itemComplete(item) &&
      !(await confirm({
        title: t("survey.item.removeConfirm", { name: headings[index]! }),
        confirmLabel: t("survey.item.remove"),
        danger: true,
      }))
    ) {
      return;
    }
    setItems(draft.items.filter((_, i) => i !== index));
  };
  const full = draft.items.length >= SURVEY_LIMITS.items;

  return (
    <div className="space-y-4">
      <SectionHeading
        icon={FileText}
        title={t("survey.items")}
        count={draft.items.length}
        actions={<SyncBadge state={control.state} />}
      />
      {draft.items.length === 0 ? (
        <Card>
          <EmptyState icon={ListChecks} title={t("survey.items.empty")} action={<AddItem onAdd={add} variant="secondary" />}>
            {t("survey.items.empty.desc")}
          </EmptyState>
        </Card>
      ) : (
        <>
          {draft.items.map((item, i) => (
            <ItemCard
              key={item.id}
              heading={headings[i]!}
              index={i}
              count={draft.items.length}
              onMove={(by) => setItems(moved(draft.items, i, by))}
              onDuplicate={full ? undefined : () => setItems(duplicated(draft.items, i))}
              onRemove={() => void remove(i)}
              incomplete={itemComplete(item) ? null : incompleteReason(item, t)}
            >
              <ItemEditor item={item} onChange={(next) => setItems(draft.items.map((it, j) => (j === i ? next : it)))} />
            </ItemCard>
          ))}
          {full ? null : <AddItem onAdd={add} variant="secondary" />}
        </>
      )}
      <CommentsSetting value={draft.comments} onChange={control.setComments} />
    </div>
  );
}
