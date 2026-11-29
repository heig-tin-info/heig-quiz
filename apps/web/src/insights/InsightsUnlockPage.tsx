/**
 * The course owner's unlock of a classroom's student rows for ONE connected
 * assistant (ADR-151 §6–§8): the page an assistant's link opens. Its one
 * primary action is Unlock. Layout, states and the role rule: DESIGN.md ›
 * Class insights › The unlock of the rows.
 */
import { CircleCheck, ShieldAlert, Unplug } from "lucide-react";
import { useState, type ReactNode } from "react";

import { InsightsUnlockRequestQuery, type InsightsUnlockDuration, type InsightsUnlockRequestView } from "@quiz/contracts";
import { INSIGHTS_UNLOCK_DEFAULT, INSIGHTS_UNLOCK_DURATIONS } from "@quiz/domain";

import { ApiError, wordedRefusal } from "../api";
import { AppLink } from "../AppLink";
import { useClassroomOwner } from "../course/parts";
import { useT, type Dict } from "../i18n";
import { useSearchParam, type Navigate, type Route } from "../router";
import { Trail, useClassroomCrumbs } from "../Trail";
import { Alert, Button, buttonClass, Card, EmptyState, FormError, isoDateParts, isoDateTime, PageHeader, PageSkeleton, QueryError, Segmented } from "../ui";
import { useGrantUnlock, useUnlockRequest } from "./api";
import { CONNECTION_KIND, ConnectionName } from "./connection";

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

const COLUMN = "mx-auto w-full max-w-180 space-y-6";

export function InsightsUnlockPage({ id, navigate }: { id: string; navigate: Navigate }) {
  const t = useT();
  const [connection] = useSearchParam("connection", "");
  // A link with no connection, or a malformed one, is refused here without a request.
  const wellFormed = InsightsUnlockRequestQuery.safeParse({ connection }).success;
  const request = useUnlockRequest(id, connection, wellFormed);
  const grant = useGrantUnlock(id);
  const [duration, setDuration] = useState<InsightsUnlockDuration>(INSIGHTS_UNLOCK_DEFAULT);
  const owner = useClassroomOwner(id);
  const crumbs = useClassroomCrumbs(id);
  const statistics: Route = { view: "classroomInsights", id };
  const backLink = (
    <AppLink route={statistics} navigate={navigate} className={buttonClass("secondary", "md")}>
      {t("insights.unlock.toStatistics")}
    </AppLink>
  );

  let body: ReactNode;
  if (!wellFormed || (request.error instanceof ApiError && request.error.status === 404)) {
    // Another account's assistant, a disconnected one, or a course whose staff the caller is not on.
    body = (
      <Card>
        <EmptyState icon={Unplug} title={t("insights.unlock.notFound.title")} action={backLink}>
          {t("insights.unlock.notFound.body")}
        </EmptyState>
      </Card>
    );
  } else if (request.isLoading) {
    return <PageSkeleton className={COLUMN} />;
  } else if (request.isError || !request.data) {
    body = <QueryError title={t("insights.unlock.loadFailed")} query={request} />;
  } else {
    body = (
      <>
        {grant.data ? (
          <Alert tone="success" icon={CircleCheck} title={t("insights.unlock.done.title", { date: isoDateTime(grant.data.expiresAt) })} action={backLink}>
            {t("insights.unlock.done.body")}
          </Alert>
        ) : null}
        <Card className="divide-y divide-line">
          <Asker asked={request.data} />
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
          {/* The role from the course list: the buttons wait while it is unknown. */}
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
              {/* Super Powers without a seat read owner in the course list: the server refuses, worded. */}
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
      </>
    );
  }

  return (
    <div className={COLUMN}>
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
      {body}
    </div>
  );
}

/** Who asks: the connection's name and kind, since when it exists, and the classroom it asks for. */
function Asker({ asked }: { asked: InsightsUnlockRequestView }) {
  const t = useT();
  const kind = CONNECTION_KIND[asked.connection.kind];
  return (
    <section className="space-y-3 p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2">
          <kind.icon aria-hidden className="size-4.5 text-fg-muted" />
        </span>
        <div className="min-w-0 space-y-1">
          <ConnectionName connection={asked.connection} className="text-base font-semibold break-words" />
          <p className="text-[13px] text-fg-muted">{t(kind.since, { date: isoDateParts(asked.connection.createdAt).date })}</p>
          <p className="text-[13px] text-fg-faint">
            {t(asked.connection.kind === "oauth" ? "insights.unlock.claimed.oauth" : "insights.unlock.claimed.token")}
          </p>
        </div>
      </div>
      <p className="text-sm">{t("insights.unlock.for", { classroom: asked.classroom.name, course: asked.course.name })}</p>
    </section>
  );
}
