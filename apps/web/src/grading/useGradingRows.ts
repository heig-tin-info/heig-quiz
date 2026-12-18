import { useMemo, useState } from "react";

import { useT } from "../i18n";
import { useStaffRows } from "../staffRows";
import { gradingColumns, sortColumns } from "./columns";
import { whoOf } from "./labels";
import { byName, filterRows, shuffled, sortRows, type Sort, type StateFilter } from "./rows";
import type { useGradingData } from "./useGradingData";
import type { GradingView } from "./view";

/** The base order of a parameterized question's rows (ADR-056 §9). */
const BY_VERDICT: Sort = { key: "verdict", dir: 1 };

/** Derive the table and the batch scope from the same queue (F-GRADE-03, ADR-044). */
export function useGradingRows(
  { item, entries, parameters }: ReturnType<typeof useGradingData>,
  view: GradingView,
  stateFilter: StateFilter,
  anonymise: boolean,
  sort: Sort | null,
) {
  const t = useT();
  /** The visit's shuffle: drawn once, so no row moves until the page is left. */
  const [seed] = useState(() => Math.floor(Math.random() * 0x100000000));
  // A parameterized question's columns come from the question AS WRITTEN,
  // never from one student's instance: the expected row would otherwise
  // pin that student's numbers as everybody's key (ADR-056 §9).
  const shown = parameters?.template ?? entries[0];
  const columns = useMemo(
    () => (item && shown ? gradingColumns(t, item.type, shown.student, shown.solution) : []),
    [t, item, shown],
  );
  const base = useMemo(
    () => (anonymise ? shuffled(entries, seed) : byName(entries)),
    [entries, anonymise, seed],
  );
  // A parameterized question's answers each have their own key: its rows
  // stand by verdict until the teacher sorts otherwise (ADR-056 §9).
  const shownSort = sort ?? (parameters ? BY_VERDICT : null);
  const visible = useMemo(
    () =>
      filterRows(base, {
        state: stateFilter,
        source: view.source,
        confidence: view.confidence,
      }),
    [base, view, stateFilter],
  );
  /*
   * A teacher's own walk is drawn while the switch shows it, shown by
   * default (ADR-018, amended 2026-11-17). It draws rows only: the batch
   * the primary action sends is the server's scope, staff answers included,
   * so its count reads `visible`, never what the switch leaves on screen.
   */
  const staffRows = useStaffRows("grading", visible);
  const sortable = useMemo(
    () => sortColumns(t, columns, !anonymise, (e) => whoOf(t, e), parameters !== null),
    [t, columns, anonymise, parameters],
  );
  const rows = useMemo(() => {
    const byKey = new Map(sortable.map((c) => [c.key, c]));
    return sortRows(staffRows.visible, shownSort, (e, key) => byKey.get(key)?.sortValue(e) ?? "");
  }, [staffRows.visible, shownSort, sortable]);

  return { shown, columns, shownSort, visible, staffRows, sortable, rows };
}
