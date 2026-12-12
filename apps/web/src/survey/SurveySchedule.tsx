import { CalendarDays, X } from "lucide-react";
import { useEffect, useState } from "react";

import type { SurveyDetail, SurveyPatch } from "@quiz/contracts";

import { useT } from "../i18n";
import { Card, EndOfWeek, FieldError, IconButton, PeriodField, SectionHeading, toLocalInput, type PeriodValue } from "../ui";

/** The time a freshly picked first day gets, and a last day's: the Schedule card's (`ScheduleDates`). */
const START_TIME = "08:00";
const END_MINUTE = 55;
const END_TIME = `23:${END_MINUTE}`;

/** The DOM ids of the two ends: where a refusal of the dates puts the focus. */
export const SURVEY_DATE_ID = { opensAt: "survey-opens", closesAt: "survey-closes" } as const;

/** Whether an end changed, in the reader's minutes: a stored second never makes a write. */
const changed = (a: string | null, b: string | null): boolean => toLocalInput(a) !== toLocalInput(b);

/**
 * The dates of a draft or a scheduled survey (ADR-153 §7), on the inline
 * calendar of the evaluations' Schedule card (`PeriodField`, ADR-086
 * amendment): the opening, which may stay empty — the survey then opens
 * when it is published —, and the close, which publishing needs. Every
 * click is a whole value, written at once with the ends that changed; a
 * refused write puts the stored dates back and says why under the card
 * (`refusal`, the page's words for the code).
 *
 * The start says what the header's one button does (ADR-127 §2): an
 * opening to come makes it Schedule, none or a past one Publish.
 */
export function SurveySchedule({
  survey,
  write,
  refusal,
}: {
  survey: SurveyDetail;
  write: (body: SurveyPatch, onError: (error: unknown) => void) => void;
  /** The words of a refused write, or null for one the page says. */
  refusal: (error: unknown) => string;
}) {
  const t = useT();
  const stored: PeriodValue = { start: survey.opensAt, end: survey.closesAt };
  const [draft, setDraft] = useState(stored);
  const [refused, setRefused] = useState<string | null>(null);
  // A write from elsewhere, or the answer to ours, replaces what the card shows.
  useEffect(() => setDraft({ start: survey.opensAt, end: survey.closesAt }), [survey.opensAt, survey.closesAt]);

  const change = (next: PeriodValue) => {
    setDraft(next);
    const body: SurveyPatch = {};
    if (changed(next.start, stored.start)) body.opensAt = next.start;
    if (changed(next.end, stored.end)) body.closesAt = next.end;
    if (Object.keys(body).length === 0) return;
    setRefused(null);
    write(body, (error) => {
      setDraft(stored);
      setRefused(refusal(error));
    });
  };

  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <SectionHeading icon={CalendarDays} title={t("survey.dates")} description={t("survey.dates.desc")} />
      <PeriodField
        start={{
          id: SURVEY_DATE_ID.opensAt,
          label: t("survey.opensAt"),
          value: draft.start,
          emptyLabel: t("survey.opensAt.empty"),
          defaultTime: START_TIME,
          hint: draft.start === null ? t("survey.opensAt.hint") : undefined,
          action:
            draft.start === null ? undefined : (
              <IconButton label={t("survey.opensAt.clear")} onClick={() => change({ ...draft, start: null })}>
                <X />
              </IconButton>
            ),
        }}
        end={{
          id: SURVEY_DATE_ID.closesAt,
          label: t("survey.closesAt"),
          value: draft.end,
          emptyLabel: t("survey.closesAt.empty"),
          defaultTime: END_TIME,
          action: <EndOfWeek minute={END_MINUTE} onPick={(end) => change({ ...draft, end })} />,
        }}
        onChange={change}
      >
        {refused ? (
          <FieldError id="survey-dates-refused" className="text-sm">
            {refused}
          </FieldError>
        ) : null}
      </PeriodField>
    </Card>
  );
}
