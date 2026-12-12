import { ChevronDown, FileText, ListChecks, MessageSquareText, Plus, SlidersHorizontal, Text } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { SurveyItems, type SurveyComments, type SurveyDetail, type SurveyItem, type SurveyPatch } from "@quiz/contracts";
import { SURVEY_COMMENTS, SURVEY_LIMITS, type SurveyItemType } from "@quiz/domain";

import { useConfirm } from "../confirm";
import { useT, type Dict, type TFunction } from "../i18n";
import { useAutosave } from "../question/autosave";
import { Button, Card, EmptyState, Menu, Segmented, SectionHeading, SettingRow, SyncBadge, type IconType, type MenuItem } from "../ui";
import { ItemCard, ItemEditor } from "./ItemEditors";
import { duplicated, itemComplete, moved, newItem } from "./model";

/** What the editor saves as one: the items and the comments setting (§9 freezes both at the opening). */
interface Draft {
  items: SurveyItem[];
  comments: SurveyComments;
}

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
        desc={t("survey.comments.told", { text: t(`survey.comments.notice.${value}` as keyof Dict) })}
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
 * edited in its card; and the comments setting. Saved as it is typed
 * (`useAutosave`: half a second after the last change, one request at a
 * time), as a project's draft is. An item not complete yet — its question
 * or a label still empty — holds the save, and its card says so: the
 * contract refuses it, and an empty question is never stored.
 *
 * The editor keeps its own copy from the moment it opens: what it saves is
 * what the teacher typed, never overwritten by the answer to a save.
 */
export function SurveyEditor({ survey, write }: { survey: SurveyDetail; write: (body: SurveyPatch) => Promise<unknown> }) {
  const t = useT();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<Draft>({ items: survey.items, comments: survey.comments });
  const complete = draft.items.every(itemComplete);
  // The last draft the contract accepts: what the autosave watches.
  const savable = useRef(draft);
  if (complete && SurveyItems.safeParse(draft.items).success) savable.current = draft;
  const autosave = useAutosave<Draft>({ value: savable.current, save: (d) => write({ items: d.items, comments: d.comments }) });
  const headings = useMemo(() => itemHeadings(draft.items, t), [draft.items, t]);

  const setItems = (items: SurveyItem[]) => setDraft((d) => ({ ...d, items }));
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
        actions={<SyncBadge state={autosave.state} />}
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
              incomplete={itemComplete(item) ? null : t(item.type === "intro" ? "survey.item.incomplete.intro" : "survey.item.incomplete")}
            >
              <ItemEditor item={item} onChange={(next) => setItems(draft.items.map((it, j) => (j === i ? next : it)))} />
            </ItemCard>
          ))}
          {full ? null : <AddItem onAdd={add} variant="secondary" />}
        </>
      )}
      <CommentsSetting value={draft.comments} onChange={(comments) => setDraft((d) => ({ ...d, comments }))} />
    </div>
  );
}
