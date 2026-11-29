/**
 * The course owner's unlock of a classroom's student rows for ONE connected
 * assistant (ADR-151 §6–§8): the page an assistant's link opens
 * (`/classrooms/:id/grades/insights/unlock?connection=<o|t>.<id>`). It names
 * who asks, for which classroom, what it would read, what the owner answers
 * for, and for how long; its one primary action is Unlock. The grant is the
 * owner's act in their own browser: the server checks the session, the
 * owner's own seat and that the connection is theirs and live.
 *
 * The four decisions:
 *   - Type: the 28 px title against the asking assistant's name at 16 px
 *     semibold; every other line 14 px, the reminder's sentences plain.
 *   - Color: the one accent is Unlock. The reminder is a `warning` alert (a
 *     responsibility, not an error); the granted state a `success` one.
 *   - Space: one reading column (`max-w-180`), the blocks of one card 20
 *     apart, tight (4–8) inside each.
 *   - Finish: one hairline card divided by hairlines, no shadow.
 *
 * A staff member who is not a teacher of the course reads the request and a
 * sentence instead of the buttons, as far as the course list tells the role
 * (`useCourseRole`); under Super Powers without a seat the list says owner
 * and the server refuses (`owner_required`, worded).
 */
import { Bot, CircleCheck, KeyRound, ShieldAlert, Unplug } from "lucide-react";
import { useState } from "react";

import type { InsightsUnlockDuration, InsightsUnlockRequestView } from "@quiz/contracts";
import { courseRoleAllows, INSIGHTS_UNLOCK_DEFAULT, INSIGHTS_UNLOCK_DURATIONS } from "@quiz/domain";

import { ApiError, wordedRefusal } from "../api";
import { AppLink } from "../AppLink";
import { useCourseRole } from "../course/parts";
import { useT, type Dict } from "../i18n";
import { useSearchParam, type Navigate, type Route } from "../router";
import { Trail, useClassroomCrumbs } from "../Trail";
import { Alert, Badge, Button, buttonClass, Card, EmptyState, FormError, isoDateParts, isoDateTime, PageHeader, PageSkeleton, QueryError, Segmented } from "../ui";
import { useGrantUnlock, useUnlockRequest } from "./api";

const DURATION_LABEL: Record<InsightsUnlockDuration, keyof Dict> = {
  "1h": "insights.unlock.duration.1h",
  "24h": "insights.unlock.duration.24h",
  "7d": "insights.unlock.duration.7d",
};

/** The reminder before the act, one key per sentence: its wording is owed to the school's data protection officer (ADR-151). */
const REMINDER: readonly (keyof Dict)[] = [
  "insights.unlock.reminder.leave",
  "insights.unlock.reminder.unchecked",
  "insights.unlock.reminder.only",
  "insights.unlock.reminder.recorded",
];

const COLUMN = "mx-auto w-full max-w-180";

export function InsightsUnlockPage({ id, navigate }: { id: string; navigate: Navigate }) {
  const t = useT();
  const [connection] = useSearchParam("connection", "");
  const request = useUnlockRequest(id, connection);
  const grant = useGrantUnlock(id);
  const [duration, setDuration] = useState<InsightsUnlockDuration>(INSIGHTS_UNLOCK_DEFAULT);
  const statistics: Route = { view: "classroomInsights", id };
  const role = useCourseRole(request.data?.course.id);
  const crumbs = useClassroomCrumbs(id);
  const header = (
    <PageHeader
      eyebrow={
        <Trail
          navigate={navigate}
          items={[
            ...crumbs,
            { label: t("gbook.tab"), route: { view: "classroomGrades", id } },
            { label: t("insights.title"), route: statistics },
            { label: t("insights.unlock.crumb") },
          ]}
        />
      }
      title={t("insights.unlock.title")}
      help="insights"
    />
  );
  const backLink = (
    <AppLink route={statistics} navigate={navigate} className={buttonClass("secondary", "md")}>
      {t("insights.unlock.toStatistics")}
    </AppLink>
  );

  // No connection in the link, or one the server refuses to read: the link is not usable from this account.
  const refused = connection === "" ? 400 : request.error instanceof ApiError ? request.error.status : null;
  if (refused === 400 || refused === 404) {
    return (
      <div className={`${COLUMN} space-y-6`}>
        {header}
        <Card>
          <EmptyState icon={Unplug} title={t(refused === 404 ? "insights.unlock.notFound.title" : "insights.unlock.malformed.title")} action={backLink}>
            {t(refused === 404 ? "insights.unlock.notFound.body" : "insights.unlock.malformed.body")}
          </EmptyState>
        </Card>
      </div>
    );
  }
  if (request.isLoading) return <PageSkeleton className={COLUMN} />;
  if (request.isError || !request.data) {
    return (
      <div className={`${COLUMN} space-y-6`}>
        {header}
        <QueryError title={t("insights.unlock.loadFailed")} query={request} />
      </div>
    );
  }
  const asked = request.data;
  // The course list says the caller's role: the buttons wait for it, and a staff member who is no teacher of the course gets a sentence.
  const owner = role === null ? null : courseRoleAllows(role, "owner");

  return (
    <div className={`${COLUMN} space-y-6`}>
      {header}
      {grant.data ? (
        <Alert tone="success" icon={CircleCheck} title={t("insights.unlock.done.title", { date: isoDateTime(grant.data.expiresAt) })} action={backLink}>
          {t("insights.unlock.done.body")}
        </Alert>
      ) : null}
      <Card className="divide-y divide-line">
        <Asker asked={asked} />
        <section className="space-y-1 p-5">
          <h2 className="text-sm font-semibold">{t("insights.unlock.reads.title")}</h2>
          <p className="text-sm text-fg-muted">{t("insights.unlock.reads.body")}</p>
          <p className="text-sm text-fg-muted">{t("insights.unlock.reads.codes")}</p>
        </section>
        <div className="p-5">
          <Alert tone="warning" icon={ShieldAlert} title={t("insights.unlock.reminder.title")}>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {REMINDER.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          </Alert>
        </div>
        {grant.data || owner === null ? null : !owner ? (
          <p className="p-5 text-sm text-fg-muted">{t("insights.unlock.ownerOnly")}</p>
        ) : (
          <section className="space-y-4 p-5">
            <div className="space-y-2">
              <p id="unlock-duration" className="text-sm font-semibold">
                {t("insights.unlock.duration")}
              </p>
              <Segmented
                name="unlock-duration"
                labelledBy="unlock-duration"
                value={duration}
                onChange={setDuration}
                options={INSIGHTS_UNLOCK_DURATIONS.map((value) => ({ value, label: t(DURATION_LABEL[value]) }))}
              />
            </div>
            <FormError error={grant.error} describe={(error) => wordedRefusal(error, { owner_required: "insights.unlock.ownerOnly" }, t)} />
            <div className="flex flex-wrap justify-end gap-2">
              <AppLink route={statistics} navigate={navigate} className={buttonClass("secondary", "md")}>
                {t("common.cancel")}
              </AppLink>
              <Button loading={grant.isPending} onClick={() => grant.mutate({ connection, duration })}>
                {t("insights.unlock.action")}
              </Button>
            </div>
          </section>
        )}
      </Card>
    </div>
  );
}

/** Who asks: the connection's name and kind, since when it exists, and the classroom it asks for. */
function Asker({ asked }: { asked: InsightsUnlockRequestView }) {
  const t = useT();
  const oauth = asked.connection.kind === "oauth";
  const Icon = oauth ? Bot : KeyRound;
  return (
    <section className="space-y-3 p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2">
          <Icon aria-hidden className="size-4.5 text-fg-muted" />
        </span>
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold break-words">{asked.connection.name}</span>
            <Badge tone="zinc">{t(oauth ? "insights.unlock.kind.oauth" : "insights.unlock.kind.token")}</Badge>
          </p>
          <p className="text-[13px] text-fg-muted">
            {t("insights.unlock.since", { date: isoDateParts(asked.connection.createdAt).date })}
          </p>
          <p className="text-[13px] text-fg-faint">{t(oauth ? "insights.unlock.claimed.oauth" : "insights.unlock.claimed.token")}</p>
        </div>
      </div>
      <p className="text-sm">
        {t("insights.unlock.for", { classroom: asked.classroom.name, course: asked.course.name })}
      </p>
    </section>
  );
}
