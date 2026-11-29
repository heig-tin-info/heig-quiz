import { Bot, KeyRound, LockOpen } from "lucide-react";

import type { InsightsUnlock } from "@quiz/contracts";

import { useClassroomOwner } from "../course/parts";
import { fullName } from "../gradebook/cells";
import { useT } from "../i18n";
import { useErrorToast, useToast } from "../notify";
import { Badge, Button, Card, isoDateTime, QueryError, SectionHeading } from "../ui";
import { useInsightsUnlocks, useRevokeUnlock } from "./api";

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
  const oauth = unlock.connection.kind === "oauth";
  const Icon = oauth ? Bot : KeyRound;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <Icon aria-hidden className="size-4 shrink-0 text-fg-faint" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold">{unlock.connection.name}</span>
          <Badge tone="zinc">{t(oauth ? "insights.unlock.kind.oauth" : "insights.unlock.kind.token")}</Badge>
        </p>
        <p className="text-[13px] text-fg-muted">
          {t("insights.unlocks.by", { name: fullName({ prenom: unlock.grantedBy.givenName, nom: unlock.grantedBy.familyName }), date: isoDateTime(unlock.expiresAt) })}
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
