/**
 * The open face of a survey as its students read it (ADR-153 §4, §5, §10;
 * DESIGN.md, "The survey, the student's side"): the notice before the first
 * item, every item on one page, then the card with the count answered and
 * Send. The items come in sections, cut at each intro (`answerSections`):
 * the intro's Markdown above, outside, and the section's items in one card,
 * a hairline between them (ADR-153 §4, amended 2026-12-14); consecutive
 * scales sharing a scale are one grid there (`ScaleGrid`). Presentational:
 * who reads, what a change does and what Send does are the caller's.
 *
 * Two callers, and only two: the student's page (`StudentSurveyPage`), and
 * the staff's preview (`SurveyPreview`, ADR-153 §8 amended 2026-12-13),
 * which holds its choices in the tab and writes nothing. One face for both,
 * so that the preview IS the student's page, not a copy of it.
 */
import { ClipboardList, ShieldCheck } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import type { SurveyAnswerSet, SurveyDetail, SurveyItem } from "@quiz/contracts";
import { answerableItems, type SurveyItemAnswer } from "@quiz/domain";

import { useT } from "../i18n";
import { Card, HeldButton, isoDateTime } from "../ui";
import { AnswerItem } from "./AnswerItems";
import { answeredCount, answerSections, itemDomId } from "./answering";
import { ScaleGrid } from "./ScaleGrid";

/** What the face reads of a survey: its definition, never anything of its answers. */
export type SurveyFaceDefinition = Pick<SurveyDetail, "items" | "comments" | "closesAt">;

const NONE: readonly string[] = [];

export function SurveyAnswerFace({
  survey,
  answers,
  onChange,
  disabled,
  missing = NONE,
  status,
  send,
}: {
  survey: SurveyFaceDefinition;
  answers: SurveyAnswerSet;
  onChange: (itemId: string, next: SurveyItemAnswer) => void;
  disabled: boolean;
  /** The required items a send found missing: each says so. */
  missing?: readonly string[];
  /** What the last card says above the count: sent, a refusal. */
  status?: ReactNode;
  /** Send, held with its reason when not null; absent when nothing is owed. */
  send: { heldReason: string | null; loading?: boolean; onSend?: () => void } | null;
}) {
  const t = useT();
  const { items } = survey;
  const progress = useMemo(() => answeredCount(items, answers), [items, answers]);
  // Sections cut at the intros; consecutive scales on the same scale are one grid, automatically (ADR-153 §3, §4, amended 2026-12-14).
  const sections = useMemo(() => answerSections(items), [items]);
  const numbers = useMemo(() => {
    const out = new Map<string, number>();
    answerableItems(items).forEach((item, n) => out.set(item.id, n + 1));
    return out;
  }, [items]);

  /** One item as it stands alone (an intro, or an item of its section's card), and a grid's rows where the grid does not fit. */
  const one = (item: SurveyItem) => (
    <AnswerItem
      key={item.id}
      item={item}
      number={numbers.get(item.id) ?? 0}
      answer={answers[item.id]}
      onChange={(next) => onChange(item.id, next)}
      disabled={disabled}
      missing={missing.includes(item.id)}
    />
  );

  return (
    <>
      <Notice survey={survey} />

      {sections.map((section, s) => (
        // The intro sits close above its own card, the sections further apart.
        <div key={section.intro?.id ?? `s${s}`} className="space-y-3">
          {section.intro ? one(section.intro) : null}
          {section.blocks.length > 0 ? (
            // One list per section, the card itself: a screen reader counts the section's questions (a grid is one entry).
            // Named by its intro, "Questions" without one; `role="list"` because WebKit drops it from a list without bullets.
            <ol
              role="list"
              {...(section.intro ? { "aria-labelledby": itemDomId(section.intro.id) } : { "aria-label": t("survey.items") })}
              className="divide-y divide-line overflow-clip rounded-card border border-line bg-surface"
            >
              {section.blocks.map((block) =>
                block.kind === "grid" ? (
                  <li key={block.items[0]!.id}>
                    <ScaleGrid items={block.items} numbers={numbers} answers={answers} onChange={onChange} disabled={disabled} missing={missing}>
                      {block.items.map(one)}
                    </ScaleGrid>
                  </li>
                ) : (
                  <li key={block.item.id}>{one(block.item)}</li>
                ),
              )}
            </ol>
          ) : null}
        </div>
      ))}

      <Card className="space-y-3 p-4 sm:p-5">
        {status}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-fg-muted tabular-nums">
            <ClipboardList className="mr-1.5 inline size-4 align-[-3px] text-fg-faint" aria-hidden />
            {t("survey.answer.progress", { n: progress.answered, total: progress.of })}
          </p>
          {send ? (
            <HeldButton disabledReason={send.heldReason} loading={send.loading} onClick={send.onSend} className="w-full sm:w-auto">
              {t("survey.answer.send")}
            </HeldButton>
          ) : null}
        </div>
      </Card>
    </>
  );
}

/**
 * The notice of §10, read before the first item: who sees what, the
 * comments' fate as the survey's setting says, the AI, the one row per
 * respondent, and what the close does. A survey answered always has its
 * close date (an open one needs it); a draft previewed may not yet, and
 * says the same without the date.
 */
function Notice({ survey }: { survey: SurveyFaceDefinition }) {
  const t = useT();
  return (
    <Card className="space-y-2 p-4 text-sm leading-relaxed sm:p-5">
      <p className="flex items-center gap-2 font-semibold">
        <ShieldCheck className="size-4 shrink-0 text-fg-muted" aria-hidden />
        {t("survey.answer.notice.title")}
      </p>
      <p>
        {t("survey.answer.notice.anonymous")} {t(`survey.comments.notice.${survey.comments}`)}
      </p>
      <p>{t("survey.answer.notice.together")}</p>
      <p>
        {survey.closesAt
          ? t("survey.answer.notice.close", { date: isoDateTime(survey.closesAt) })
          : t("survey.answer.notice.closeUndated")}
      </p>
    </Card>
  );
}
