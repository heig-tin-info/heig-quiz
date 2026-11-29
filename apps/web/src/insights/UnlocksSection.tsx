import { LockOpen } from "lucide-react";

import type { InsightsUnlock } from "@quiz/contracts";
import { displayName } from "@quiz/domain";

import { useClassroomOwner } from "../course/parts";
import { useT } from "../i18n";
import { useErrorToast, useToast } from "../notify";
import { Button, Card, isoDateTime, QueryError, SectionHeading } from "../ui";
import { useInsightsUnlocks, useRevokeUnlock } from "./api";
import { CONNECTION_KIND, ConnectionName } from "./connection";

/**
 * The standing unlocks of the classroom's rows (ADR-151 §8), last on the
 * Statistics page: each connected assistant that reads the students' rows
 * under their codes, who unlocked it and until when, and Revoke for a
 * teacher of the course. Absent while there is none.
 *
 * Revoke asks nothing first: it destroys no work and only narrows what an
 * assistant reads, and the same link unlocks again (DESIGN.md › Class
 * insights; `useConfirm` guards what cannot be undone).
 */
export function UnlocksSection({ classroomId }: { classroomId: string }) {
  const t = useT();
  const unlocks = useInsightsUnlocks(classroomId);
  const owner = useClassroomOwner(classroomId) === true;
  if (unlocks.isLoading) return null;
  if (unlocks.isError || !unlocks.data) return <QueryError title={t("insights.unlocks.loadFailed")} query={unlocks} />;
  if (unlocks.data.length === 0) return null;
  return (
    <section className="space-y-3">
      <SectionHeading icon={LockOpen} title={t("insights.unlocks.title")} count={unlocks.data.length} description={t("insights.unlocks.desc")} />
      <Card className="divide-y divide-line">
        {unlocks.data.map((unlock) => (
          <UnlockRow key={unlock.id} classroomId={classroomId} unlock={unlock} owner={owner} />
        ))}
      </Card>
    </section>
  );
}

function UnlockRow({ classroomId, unlock, owner }: { classroomId: string; unlock: InsightsUnlock; owner: boolean }) {
  const t = useT();
  const toast = useToast();
  const toastError = useErrorToast();
  const revoke = useRevokeUnlock(classroomId);
  const Icon = CONNECTION_KIND[unlock.connection.kind].icon;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <Icon aria-hidden className="size-4 shrink-0 text-fg-faint" />
      <div className="min-w-0 flex-1">
        <ConnectionName connection={unlock.connection} className="truncate text-sm font-semibold" />
        <p className="text-[13px] text-fg-muted">
          {t("insights.unlocks.by", { name: displayName({ ...unlock.grantedBy, email: null }), date: isoDateTime(unlock.expiresAt) })}
        </p>
      </div>
      {owner ? (
        <Button
          variant="secondary"
          size="sm"
          loading={revoke.isPending}
          onClick={() =>
            revoke.mutate(unlock.id, {
              onSuccess: () => toast(t("insights.unlocks.revoked", { name: unlock.connection.name }), "success"),
              onError: toastError("insights.unlocks.revokeFailed"),
            })
          }
        >
          {t("insights.unlocks.revoke")}
        </Button>
      ) : null}
    </div>
  );
}
