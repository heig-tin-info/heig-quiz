/**
 * "Organise a make-up" (ADR-152, F-EVAL-38): a secondary action of an
 * exam, in its page's Actions menu, offered in any state (an absence
 * announced in advance: nobody is ticked then). The dialog names the
 * new exam and ticks who sits it among the candidates the server lists
 * (the students who did not hand the source in, and the excused): the
 * excused ticked by default, each with its state on the source, and a
 * ticked state the make-up will not replace says why (`makeupStateWarns`).
 * Nothing is written to the source. One line says the make-up starts with
 * the source's questions, which the teacher should change.
 *
 * Creating opens the new draft, where its questions are changed.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { EvaluationMakeup, type Evaluation, type MakeupCandidates } from "@quiz/contracts";
import { displayName, makeupPreselected, makeupStateWarns } from "@quiz/domain";

import { api } from "../api";
import { useT } from "../i18n";
import { useToast } from "../notify";
import { activitiesKey, evaluationsKey, makeupCandidatesKey } from "../queryKeys";
import type { Route } from "../router";
import { Badge, Field, FormDialog, FormError, QueryError, Skeleton } from "../ui";
import { StudentChecklist, type ChecklistRow } from "./audience";

export function MakeupDialog({
  source,
  navigate,
  onClose,
}: {
  source: { id: string; title: string; classroomId: string };
  navigate: (r: Route) => void;
  onClose: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(() => t("eval.makeup.defaultTitle", { title: source.title }));
  /** The ticks, once the teacher touched one; until then, the domain's default. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);

  const candidates = useQuery<MakeupCandidates>({
    queryKey: makeupCandidatesKey(source.id),
    queryFn: () => api(`/app/api/evaluations/${source.id}/makeup/candidates`),
  });
  const list = candidates.data?.candidates ?? [];
  const checked = picked ?? new Set(list.filter((c) => makeupPreselected(c.state)).map((c) => c.enrollmentId));
  // The route's own schema for the title; the lines are the server's own ids, at least one.
  const titled = EvaluationMakeup.shape.title.safeParse(title);
  const payload: EvaluationMakeup | null =
    titled.success && checked.size > 0 ? { title: titled.data, audience: [...checked] } : null;

  const create = useMutation({
    mutationFn: (payload: EvaluationMakeup) =>
      api<Evaluation>(`/app/api/evaluations/${source.id}/makeup`, { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: async (made) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: evaluationsKey(source.classroomId) }),
        qc.invalidateQueries({ queryKey: activitiesKey }),
      ]);
      toast(t("eval.makeup.done"), "success");
      onClose();
      navigate({ view: "evaluation", id: made.id });
    },
  });

  const quoted = t("eval.makeup.quoted", { title: source.title });
  const rows: ChecklistRow[] = list.map((c) => {
    // Amber, and a line under the ticked row, where the domain says the tick deserves a second look.
    const state = c.state;
    const warns = makeupStateWarns(state);
    return {
      id: c.enrollmentId,
      name: displayName({ givenName: c.prenom, familyName: c.nom, email: c.email }),
      email: c.email,
      claimed: c.claimed,
      aside: <Badge tone={warns ? "amber" : "zinc"}>{t(`eval.makeup.state.${c.state}`)}</Badge>,
      warning: makeupStateWarns(state) ? t(`eval.makeup.warn.${state}`, { source: quoted }) : null,
    };
  });
  const toggle = (id: string, on: boolean) => {
    const next = new Set(checked);
    if (on) next.add(id);
    else next.delete(id);
    setPicked(next);
  };

  return (
    <FormDialog
      title={t("eval.makeup")}
      onClose={onClose}
      onSubmit={() => payload && create.mutate(payload)}
      submitLabel={t("eval.makeup.create")}
      submitting={create.isPending}
      canSubmit={payload !== null}
      error={<FormError error={create.error} title={t("eval.makeup.failed")} />}
    >
      <Field label={t("eval.titleLabel")} fullWidth value={title} onChange={(e) => setTitle(e.target.value)} />
      <p className="text-[13px] text-fg-muted">{t("eval.makeup.leak")}</p>
      {candidates.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : candidates.isError ? (
        <QueryError title={t("eval.makeup.loadFailed")} query={candidates} />
      ) : (
        <StudentChecklist
          legend={t("eval.makeup.students")}
          rows={rows}
          checked={checked}
          onToggle={toggle}
          emptyLabel={t("eval.makeup.none")}
        />
      )}
    </FormDialog>
  );
}
