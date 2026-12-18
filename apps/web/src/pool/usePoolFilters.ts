import { useState } from "react";

import { useSearchParam } from "../router";
import { EMPTY_FILTERS, type QuestionFilters, type QuestionSort } from "./filters";

/** The search box with an old `?tag=word` typed into it, as `#word` (quoted when it holds a space). */
const withTagWord = (q: string, tag: string): string => {
  if (tag === "") return q;
  const word = /\s/.test(tag) ? `#"${tag}"` : `#${tag}`;
  return q.trim() === "" ? word : `${q} ${word}`;
};

/** `?concept=a,b` → the ids it carries. */
const idsOf = (param: string): string[] => (param === "" ? [] : param.split(",").filter((id) => id !== ""));

/** The question list's filters, including links from concepts and the assistant (F-POOL-03). */
export function usePoolFilters() {
  // `?concept=` seeds the concept chips, and the chips write it back.
  // `seenConcept` exists for a `?concept=` that changes while this page
  // stays mounted — an in-app link to `/pools/:id?concept=…` from this very
  // pool (the router's `SEARCH_PARAM_EVENT`) — where the `useState` seed
  // would not run again: the chips follow the new value.
  // `?q=` is the search box as typed (`searchSyntax.ts`), kept in the
  // address the same way: a reload keeps it, and the assistant opens the
  // pool already searched (`#printf`, ADR-080 P2b).
  const [conceptParam, setConceptParam] = useSearchParam("concept", "");
  const [tagParam, setTagParam] = useSearchParam("tag", "");
  const [qParam, setQParam] = useSearchParam("q", "");
  const [filters, setFilters] = useState<QuestionFilters>(() => ({
    ...EMPTY_FILTERS,
    concepts: idsOf(conceptParam),
    q: withTagWord(qParam, tagParam),
  }));
  const [seenConcept, setSeenConcept] = useState(conceptParam);
  const [seenTag, setSeenTag] = useState(tagParam);
  const [seenQ, setSeenQ] = useState(qParam);
  if (seenConcept !== conceptParam) {
    setSeenConcept(conceptParam);
    setFilters((f) => ({ ...f, concepts: idsOf(conceptParam) }));
  }
  if (seenQ !== qParam) {
    setSeenQ(qParam);
    setFilters((f) => ({ ...f, q: qParam }));
  }
  if (seenTag !== tagParam) {
    setSeenTag(tagParam);
    setFilters((f) => ({ ...f, q: withTagWord(f.q, tagParam) }));
  }
  const applyFilters = (next: QuestionFilters) => {
    setFilters(next);
    setConceptParam(next.concepts.join(","));
    setQParam(next.q);
    // The search box now carries the old tag as `#word`.
    setTagParam("");
  };

  const [categoryParam, setCategory] = useSearchParam("category", "");
  const categoryId = categoryParam === "" ? null : categoryParam;

  /**
   * A new column restarts the pagination — the cursor encodes the order it was
   * cut in. The first click on a column takes the
   * order a reader expects of it: a name ascends, a date starts at the newest.
   */
  const sortBy = (key: QuestionSort) => {
    setFilters((f) =>
      f.sort === key
        ? { ...f, dir: f.dir === "asc" ? "desc" : "asc" }
        : { ...f, sort: key, dir: key === "updated" || key === "version" ? "desc" : "asc" },
    );
  };

  return { filters, applyFilters, categoryId, setCategory, sortBy };
}
