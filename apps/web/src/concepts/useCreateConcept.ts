import { useMutation, useQueryClient } from "@tanstack/react-query";

import { CONCEPT_LANGS, ConceptExists, type Concept, type ConceptCreate, type ConceptList } from "@quiz/contracts";
import { qualifiedConceptKey } from "@quiz/domain";

import { api, ApiError, wordedRefusal } from "../api";
import { useI18n, useT } from "../i18n";
import { conceptsKey } from "../queryKeys";
import { conceptSide } from "./names";

/** The refusal of a creation this field words itself; any other reads as the server says. */
const REFUSALS = { concept_dropped: "concepts.picker.dropped" } as const;

/** Resolve the proposed name to a concept before adding its chip (ADR-081). */
export function useCreateConcept({ onPick, onRefusal }: {
  onPick: (id: string, notice?: string) => void;
  onRefusal: (message: string) => void;
}) {
  const t = useT();
  const { locale } = useI18n();
  const qc = useQueryClient();

  /** A concept the server just named, in the shared list before the refetch confirms it. */
  const pick = (c: Concept, notice?: string) => {
    qc.setQueryData<ConceptList>(conceptsKey, (old) =>
      old && !old.concepts.some((o) => o.id === c.id) ? { concepts: [...old.concepts, c] } : old,
    );
    void qc.invalidateQueries({ queryKey: conceptsKey });
    onPick(c.id, notice);
  };

  return useMutation({
    mutationFn: (body: ConceptCreate) =>
      api<Concept>("/app/api/concepts", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: (concept) => pick(concept),
    onError: (error, body) => {
      // Another teacher may have named it first. Never silently attach a
      // different concept that only answers to the requested name as an alias.
      const existing = error instanceof ApiError ? ConceptExists.safeParse(error.body) : null;
      if (!existing?.success) {
        onRefusal(wordedRefusal(error, REFUSALS, t));
        return;
      }
      const { concept } = existing.data;
      const typedKey = qualifiedConceptKey(body.label, body.qualifier ?? "");
      const named = CONCEPT_LANGS.some(
        (lang) => concept.labels[lang] !== null && qualifiedConceptKey(concept.labels[lang], concept.qualifiers[lang]) === typedKey,
      );
      if (!named) {
        onRefusal(t("concepts.picker.aliasTaken"));
        return;
      }
      pick(concept, t("concepts.picker.existed", { name: conceptSide(concept, locale).label }));
    },
  });
}
