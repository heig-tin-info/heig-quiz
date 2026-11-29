import { Bot, KeyRound } from "lucide-react";

import type { ConnectionKind } from "@quiz/contracts";

import { useT, type Dict } from "../i18n";
import { Badge } from "../ui";

/** What names a connection's kind on the unlock page and in the list (ADR-151): its icon, its badge, the day it started. */
export const CONNECTION_KIND = {
  oauth: { icon: Bot, badge: "insights.unlock.kind.oauth", since: "insights.unlock.since.oauth" },
  token: { icon: KeyRound, badge: "insights.unlock.kind.token", since: "insights.unlock.since.token" },
} as const satisfies Record<ConnectionKind, { icon: typeof Bot; badge: keyof Dict; since: keyof Dict }>;

/** A connection as both screens name it: its name, its kind as a `zinc` badge. */
export function ConnectionName({ connection, className }: { connection: { kind: ConnectionKind; name: string }; className: string }) {
  const t = useT();
  return (
    <p className="flex flex-wrap items-center gap-2">
      <span className={className}>{connection.name}</span>
      <Badge tone="zinc">{t(CONNECTION_KIND[connection.kind].badge)}</Badge>
    </p>
  );
}
