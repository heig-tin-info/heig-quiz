/**
 * A survey among the student's Activities (ADR-153 §1, §7, F-SURV-16): the
 * activity card, from the student view's card only — where the caller's
 * own answers stand, never what they are, and nothing the staff could
 * read. Scheduled, when it opens; open, until when, and whether the
 * student has a draft, has sent and may still change; closed, that it is,
 * and whether they sent. The title leads to the survey's page while it is
 * open; its button is Answer, Continue, or Change my answers once sent,
 * never the accent then (nothing is owed any more).
 *
 * An impersonation session (§8) is told nothing of where the answers
 * stand — the server sends none —, so its card says none either: no
 * badge, the time left rather than "changeable until", and View. Who
 * reads is the session's (`useMe`), the one source a card has.
 */
import { CalendarClock, Clock, Lock, MessageSquareHeart } from "lucide-react";

import type { StudentSurveyActivityCard, StudentSurveyCard } from "@quiz/contracts";

import { useMe } from "../api";
import { useT, type TFunction } from "../i18n";
import { routeToPath, type Navigate } from "../router";
import { isoDateTime, MetaItem } from "../ui";
import { ActivityRow, leftLine, startsLine, type RowAction, type RowStatus } from "./ActivityRow";

type Standing = Pick<StudentSurveyCard, "state" | "sent" | "started">;

/**
 * Where a survey stands for its reader, as a badge (the cards' one tone
 * rule): sent is done, green; open and not sent waits on the student,
 * amber; closed without a send is over, zinc. None while it is scheduled.
 */
export function surveyStatus(card: Standing, t: TFunction): RowStatus | undefined {
  if (card.state === "scheduled") return undefined;
  if (card.sent) return { label: t("survey.card.sent"), tone: "green" };
  if (card.state === "closed") return { label: t("survey.card.notSent"), tone: "zinc" };
  return { label: t(card.started ? "survey.card.started" : "survey.card.toAnswer"), tone: "amber" };
}

/** Whether an open survey still asks something of its student: not sent yet. */
export const surveyNeedsAction = (card: Standing): boolean => card.state === "open" && !card.sent;

function surveyMeta(card: StudentSurveyCard, standing: boolean, now: number, t: TFunction) {
  if (card.state === "scheduled") {
    return card.opensAt ? <MetaItem icon={CalendarClock}>{startsLine(card.opensAt, now, t)}</MetaItem> : null;
  }
  if (!card.closesAt) return null;
  if (card.state === "closed") return <MetaItem icon={Lock}>{t("survey.card.closedOn", { when: isoDateTime(card.closesAt) })}</MetaItem>;
  return standing && card.sent ? (
    <MetaItem icon={Clock}>{t("survey.card.changeUntil", { when: isoDateTime(card.closesAt) })}</MetaItem>
  ) : (
    <MetaItem icon={Clock}>{leftLine(card.closesAt, now, t)}</MetaItem>
  );
}

export function SurveyRow({
  card,
  now,
  navigate,
  primary = false,
  showWhere = true,
}: {
  card: StudentSurveyActivityCard;
  now: number;
  navigate: Navigate;
  primary?: boolean;
  showWhere?: boolean;
}) {
  const t = useT();
  const impersonating = useMe().data?.session?.kind === "impersonation";
  const route = { view: "survey", id: card.id } as const;
  const open = card.state === "open";
  const go = () => void navigate(route);
  const action: RowAction | undefined = !open
    ? undefined
    : impersonating
      ? { label: t("survey.card.view"), onClick: go }
      : card.sent
        ? { label: t("survey.card.change"), onClick: go }
        : { label: t(card.started ? "survey.card.continue" : "survey.card.answer"), primary, onClick: go };
  return (
    <ActivityRow
      kind={{ label: t("survey.kind"), icon: MessageSquareHeart }}
      title={card.title}
      link={open ? { href: routeToPath(route), onNavigate: go } : undefined}
      where={showWhere ? `${card.courseCode} · ${card.classroomName}` : undefined}
      status={impersonating ? undefined : surveyStatus(card, t)}
      meta={surveyMeta(card, !impersonating, now, t)}
      action={action}
    />
  );
}
