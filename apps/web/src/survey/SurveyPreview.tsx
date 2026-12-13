/**
 * `/surveys/:id/preview` — the staff see a survey as its students will
 * answer it (ADR-153 §8, amended 2026-12-13; F-SURV-14, F-SURV-17), in
 * whatever state it is: a draft or a scheduled survey included, which no
 * student route ever serves.
 *
 * Built from the staff's own survey detail (`GET /surveys/:id`, the page's
 * query), never from the student view: what it reads is the survey's
 * definition — its title, items, comments setting and close date —, and
 * it shows no count, no rate, no result and no text (invariant 16). It
 * draws the student's OPEN face, the one component the student's page
 * draws (`SurveyAnswerFace`), so it cannot drift from it. The choices stay
 * in this tab: nothing is saved, nothing is sent, Send is held with the
 * reason the student view's own preview gives. No time left: it would
 * count from now, which a draft's or a scheduled survey's students never
 * see.
 *
 * Opened by the staff page's Preview, after its last edits are stored, in
 * the same tab as Present. That it is a preview is a MODE, stated as the
 * evaluation's preview states it (DESIGN.md, "Mode banner"): the inverted
 * strip above everything, its one pill the way back to the survey's page.
 * A preview is not a page of the app's tree, so it wears no trail.
 */
import { Eye } from "lucide-react";
import { useState } from "react";

import type { SurveyAnswerSet, SurveyDetail } from "@quiz/contracts";

import { isNotFound } from "../api";
import { useT } from "../i18n";
import type { Navigate } from "../router";
import { ModeBanner } from "../Shell";
import { PageError, PageHeader, pageColumnVars, PageSkeleton, QueryError } from "../ui";
import { withAnswer } from "./answering";
import { useSurvey } from "./api";
import { SurveyAnswerFace } from "./SurveyAnswerFace";

export function SurveyPreview({ id, navigate }: { id: string; navigate: Navigate }) {
  const t = useT();
  const detail = useSurvey(id);
  return (
    <ModeBanner
      icon={<Eye />}
      message={t("preview.banner")}
      action={{ label: t("survey.present.back"), onClick: () => navigate({ view: "survey", id }) }}
    >
      {/* The shell's own column, so the items are as wide as the student's. */}
      <main style={pageColumnVars} className="mx-auto w-full max-w-(--page-cap) px-4 py-6 sm:px-(--page-gutter) lg:py-8">
        {detail.isLoading ? (
          <PageSkeleton body="summary-and-block" />
        ) : detail.isError ? (
          // A survey that does not exist, is not the caller's (invariant 6), or while surveys are off: the staff page's 404.
          isNotFound(detail.error) ? (
            <QueryError title={t("survey.notFound")} query={detail} />
          ) : (
            <PageError title={t("survey.kind")} query={detail} />
          )
        ) : (
          <PreviewFace survey={detail.data!} />
        )}
      </main>
    </ModeBanner>
  );
}

function PreviewFace({ survey }: { survey: SurveyDetail }) {
  const t = useT();
  const [answers, setAnswers] = useState<SurveyAnswerSet>({});
  return (
    <div className="space-y-6">
      <PageHeader title={survey.title} />
      <SurveyAnswerFace
        survey={survey}
        answers={answers}
        onChange={(itemId, next) => setAnswers((set) => withAnswer(set, itemId, next))}
        disabled={false}
        send={{ heldReason: t("survey.answer.preview.held") }}
      />
    </div>
  );
}
