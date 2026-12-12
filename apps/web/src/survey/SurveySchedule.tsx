import { CalendarDays, X } from "lucide-react";
import { useState } from "react";

import type { SurveyDetail, SurveyPatch } from "@quiz/contracts";

import { useT } from "../i18n";
import {
  Card,
  EndOfWeek,
  FieldError,
  IconButton,
  PERIOD_END_MINUTE,
  PERIOD_END_TIME,
  PERIOD_START_TIME,
  PeriodField,
  SectionHeading,
  usePeriodDraft,
} from "../ui";

/** The DOM ids of the two ends: where a refusal of the dates puts the focus. */
export const SURVEY_DATE_ID = { opensAt: "survey-opens", closesAt: "survey-closes" } as const;

/**
 * The dates of a draft or a scheduled survey (ADR-153 §7), on the inline
 * calendar of the evaluations' Schedule card (`PeriodField`, ADR-086
 * amendment) and its draft (`usePeriodDraft`): the opening, which a draft
 * may leave empty — it then opens when it is published —, and the close,
 * which publishing needs. Every click is a whole value, written at once
 * with the ends that changed; a refused write puts the stored dates back
 * and says why under the card (`refusal`, the page's words for the code).
 * A scheduled survey keeps its opening: clearing it is offered on a draft
 * only, the server refusing it there.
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
  /** The words of a refused write. */
  refusal: (error: unknown) => string;
}) {
  const t = useT();
  const [refused, setRefused] = useState<string | null>(null);
  const { draft, change } = usePeriodDraft(
    { start: survey.opensAt, end: survey.closesAt },
    (body, onError) => {
      setRefused(null);
      write(body, onError);
    },
    { onRefused: (error) => setRefused(refusal(error)) },
  );
  const clearable = survey.state === "draft" && draft.start !== null;

  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <SectionHeading icon={CalendarDays} title={t("survey.dates")} description={t("survey.dates.desc")} />
      <PeriodField
        start={{
          id: SURVEY_DATE_ID.opensAt,
          label: t("survey.opensAt"),
          value: draft.start,
          emptyLabel: t("survey.opensAt.empty"),
          defaultTime: PERIOD_START_TIME,
          hint: draft.start === null ? t("survey.opensAt.hint") : undefined,
          action: clearable ? (
            <IconButton label={t("survey.opensAt.clear")} onClick={() => change({ ...draft, start: null })}>
              <X />
            </IconButton>
          ) : undefined,
        }}
        end={{
          id: SURVEY_DATE_ID.closesAt,
          label: t("survey.closesAt"),
          value: draft.end,
          emptyLabel: t("survey.closesAt.empty"),
          defaultTime: PERIOD_END_TIME,
          action: <EndOfWeek minute={PERIOD_END_MINUTE} onPick={(end) => change({ ...draft, end })} />,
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
