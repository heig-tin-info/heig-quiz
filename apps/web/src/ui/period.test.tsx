import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../test/render";
import { InstantField, minuteOptions, PeriodField, usePeriodDraft, type PeriodPatch, type PeriodValue } from "./period";

/*
 * What the inline period promises: one end set at a time, the next click
 * moving on to the last day, a first day past the last dragging it along,
 * times on a five-minute step with an off-step stored minute kept and
 * offered, every change handed over whole and at once, and a keyboard grid;
 * and its one-end sibling, an instant on the same calendar and end row.
 */

const local = (y: number, m: number, d: number, h = 8, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const OPENS = local(2026, 10, 12, 8, 0);
const CLOSES = local(2026, 10, 19, 18, 30);

/** A caller that keeps what it is handed, as the Schedule card does. */
function Harness({ initial, onChange, disabled }: { initial: PeriodValue; onChange: (v: PeriodValue) => void; disabled?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <PeriodField
      disabled={disabled}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
      start={{ id: "opens", label: "Opens at", value: value.start, emptyLabel: "Not set", defaultTime: "08:00" }}
      end={{ id: "closes", label: "Closes at", value: value.end, emptyLabel: "None", defaultTime: "23:55", hint: "Optional." }}
    />
  );
}

function setup(initial: PeriodValue = { start: OPENS, end: CLOSES }, disabled = false) {
  const onChange = vi.fn<(v: PeriodValue) => void>();
  renderWithProviders(<Harness initial={initial} onChange={onChange} disabled={disabled} />);
  return { onChange };
}

const day = (n: number, month = "October") => screen.getByRole("button", { name: new RegExp(`\\b${n} ${month} 2026`) });
const select = (name: string) => screen.getByRole("combobox", { name });

describe("minuteOptions", () => {
  it("offers every five minutes, and an off-step stored minute besides", () => {
    expect(minuteOptions(null)).toHaveLength(12);
    expect(minuteOptions(30)).toHaveLength(12);
    expect(minuteOptions(59)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 59]);
    expect(minuteOptions(3).slice(0, 3)).toEqual([0, 3, 5]);
  });
});

describe("PeriodField", () => {
  it("shows both ends, their day and their time, inline", () => {
    setup({ start: OPENS, end: null });
    expect(screen.getByRole("grid", { name: /october 2026/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^opens at mon, 12 oct 2026$/i })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^closes at none$/i })).toHaveAccessibleDescription("Optional.");
    expect(select("Opens at, hour")).toHaveValue("8");
    expect(select("Opens at, minutes")).toHaveValue("0");
    expect(select("Closes at, hour")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Click the day for “Opens at”.");
  });

  it("hands over each click at once: the first day, then the last", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();
    await user.click(day(14));
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 14, 8, 0), end: CLOSES });
    expect(screen.getByRole("status")).toHaveTextContent("Click the day for “Closes at”.");
    await user.click(day(21));
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 14, 8, 0), end: local(2026, 10, 21, 18, 30) });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("drags the last day along when the first moves past it", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();
    await user.click(day(24));
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 24, 8, 0), end: local(2026, 10, 24, 18, 30) });
  });

  it("drags the first day back when the last falls before it, both times kept", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ start: local(2026, 10, 12, 9, 15), end: CLOSES });
    await user.click(screen.getByRole("button", { name: /^closes at/i }));
    await user.click(day(5));
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 5, 9, 15), end: local(2026, 10, 5, 18, 30) });
  });

  it("keeps the marker of the end the calendar sets on a missing end", () => {
    renderWithProviders(
      <PeriodField
        onChange={() => {}}
        start={{ id: "opens", label: "Opens at", value: null, emptyLabel: "Not set", defaultTime: "08:00", "aria-invalid": true }}
        end={{ id: "closes", label: "Closes at", value: null, emptyLabel: "Not set", defaultTime: "23:55" }}
      />,
    );
    const opens = screen.getByRole("button", { name: /^opens at/i });
    expect(opens).toHaveAttribute("aria-invalid", "true");
    expect(opens).toHaveAttribute("aria-pressed", "true");
    expect(opens).toHaveClass("ring-fg");
  });

  it("sets the end whose day was clicked, and shows its month", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ start: OPENS, end: local(2026, 11, 3, 18, 30) });
    await user.click(screen.getByRole("button", { name: /^closes at/i }));
    expect(screen.getByRole("grid", { name: /november 2026/i })).toBeInTheDocument();
    await user.click(day(5, "November"));
    expect(onChange).toHaveBeenLastCalledWith({ start: OPENS, end: local(2026, 11, 5, 18, 30) });
  });

  it("gives a freshly picked last day 23:55", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ start: OPENS, end: null });
    await user.click(day(16));
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 16, 8, 0), end: null });
    await user.click(day(16));
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 16, 8, 0), end: local(2026, 10, 16, 23, 55) });
  });

  it("takes the time in five-minute steps, hours then minutes", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();
    expect(within(select("Opens at, minutes")).getAllByRole("option")).toHaveLength(12);
    await user.selectOptions(select("Opens at, hour"), "9");
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 12, 9, 0), end: CLOSES });
    await user.selectOptions(select("Opens at, minutes"), "45");
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 12, 9, 45), end: CLOSES });
  });

  it("shows a stored off-step minute exactly, offers it, and keeps it while the hour moves", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ start: OPENS, end: local(2026, 10, 19, 23, 59) });
    const minutes = select("Closes at, minutes");
    expect(minutes).toHaveValue("59");
    expect(within(minutes).getAllByRole("option")).toHaveLength(13);
    await user.selectOptions(select("Closes at, hour"), "22");
    expect(onChange).toHaveBeenLastCalledWith({ start: OPENS, end: local(2026, 10, 19, 22, 59) });
    await user.selectOptions(minutes, "55");
    expect(onChange).toHaveBeenLastCalledWith({ start: OPENS, end: local(2026, 10, 19, 22, 55) });
    expect(within(select("Closes at, minutes")).getAllByRole("option")).toHaveLength(12);
  });

  it("walks the days with the keyboard and picks with Enter", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();
    // The stored start is the day in the tab order.
    day(12).focus();
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(day(14)).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 14, 8, 0), end: CLOSES });
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenLastCalledWith({ start: local(2026, 10, 14, 8, 0), end: local(2026, 10, 21, 18, 30) });
    await user.keyboard("{PageDown}");
    expect(day(21, "November")).toHaveFocus();
    expect(day(21, "November")).toHaveAttribute("tabindex", "0");
  });

  it("names the ends on their days and tints the days between", () => {
    setup();
    expect(day(12)).toHaveAccessibleName(/12 October 2026, Opens at$/);
    expect(day(19)).toHaveAccessibleName(/19 October 2026, Closes at$/);
    expect(day(15).closest("td")).toHaveAttribute("aria-selected", "true");
    expect(day(25).closest("td")).toHaveAttribute("aria-selected", "false");
  });

  it("shows the stored values, and changes nothing, once disabled", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ start: OPENS, end: local(2026, 10, 19, 23, 59) }, true);
    expect(day(14)).toBeDisabled();
    expect(select("Closes at, minutes")).toHaveValue("59");
    expect(select("Closes at, minutes")).toBeDisabled();
    expect(screen.getByRole("button", { name: /^opens at/i })).toBeDisabled();
    expect(screen.queryByRole("status")).toBeNull();
    await user.click(day(14));
    expect(onChange).not.toHaveBeenCalled();
  });
});

/** A caller of the lone instant that keeps what it is handed. */
function InstantHarness({ initial, onChange }: { initial: string | null; onChange: (v: string | null) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <InstantField
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
      end={{ id: "deadline", label: "Deadline", value, emptyLabel: "Not set", defaultTime: "23:55" }}
    />
  );
}

function setupInstant(initial: string | null) {
  const onChange = vi.fn<(v: string | null) => void>();
  renderWithProviders(<InstantHarness initial={initial} onChange={onChange} />);
  return { onChange };
}

describe("InstantField", () => {
  it("sets its one end on every click, 23:55 on a fresh day, its time kept after", async () => {
    const user = userEvent.setup();
    const { onChange } = setupInstant(null);
    expect(screen.getByRole("button", { name: /^deadline not set$/i })).not.toHaveAttribute("aria-pressed");
    expect(select("Deadline, hour")).toBeDisabled();
    // No "which end" line: there is one.
    expect(screen.queryByRole("status")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Next month" }));
    const next = new Date();
    next.setDate(1);
    next.setMonth(next.getMonth() + 1);
    const at = (d: number, h: number, m: number) => new Date(next.getFullYear(), next.getMonth(), d, h, m).toISOString();
    const dayOfNext = (d: number) =>
      within(screen.getByRole("grid")).getByRole("button", { name: new RegExp(`\\b${d} \\w+ ${next.getFullYear()}`) });
    await user.click(dayOfNext(10));
    expect(onChange).toHaveBeenLastCalledWith(at(10, 23, 55));
    await user.selectOptions(select("Deadline, hour"), "18");
    expect(onChange).toHaveBeenLastCalledWith(at(10, 18, 55));
    await user.click(dayOfNext(12));
    expect(onChange).toHaveBeenLastCalledWith(at(12, 18, 55));
    expect(dayOfNext(12)).toHaveAccessibleName(/, Deadline$/);
  });

  it("shows a stored 23:59 exactly, and its month", () => {
    setupInstant(local(2026, 10, 19, 23, 59));
    expect(screen.getByRole("grid", { name: /october 2026/i })).toBeInTheDocument();
    expect(select("Deadline, minutes")).toHaveValue("59");
    expect(day(19)).toHaveAccessibleName(/19 October 2026, Deadline$/);
  });

  it("brings the month of its day back into view from its day button", async () => {
    const user = userEvent.setup();
    setupInstant(local(2026, 10, 19, 23, 55));
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("grid", { name: /november 2026/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^deadline mon, 19 oct 2026$/i }));
    expect(screen.getByRole("grid", { name: /october 2026/i })).toBeInTheDocument();
  });
});

/** A write held until the test answers it: `ok` stores the patch, `refuse` calls the refusal. */
interface HeldWrite {
  patch: PeriodPatch;
  ok: () => void;
  refuse: () => void;
}

/** The Schedule card's use of the draft: a stored period, every write held until answered. */
function DraftHarness({ initial, held, onRefused }: { initial: PeriodValue; held: HeldWrite[]; onRefused: (e: unknown) => void }) {
  const [stored, setStored] = useState(initial);
  const { draft, change } = usePeriodDraft(
    stored,
    (patch, refused) =>
      held.push({
        patch,
        ok: () =>
          setStored((s) => ({
            start: patch.opensAt === undefined ? s.start : patch.opensAt,
            end: patch.closesAt === undefined ? s.end : patch.closesAt,
          })),
        refuse: () => refused(new Error("refused")),
      }),
    { onRefused },
  );
  return (
    <PeriodField
      onChange={change}
      start={{ id: "opens", label: "Opens at", value: draft.start, emptyLabel: "Not set", defaultTime: "08:00" }}
      end={{ id: "closes", label: "Closes at", value: draft.end, emptyLabel: "None", defaultTime: "23:55" }}
    />
  );
}

describe("usePeriodDraft", () => {
  it("puts back what is stored when a refusal comes, a write answered meanwhile included", async () => {
    const user = userEvent.setup();
    const held: HeldWrite[] = [];
    const onRefused = vi.fn();
    renderWithProviders(<DraftHarness initial={{ start: OPENS, end: CLOSES }} held={held} onRefused={onRefused} />);
    // Two quick clicks: the first day (write A), then the last (write B), both sent before A's answer.
    await user.click(day(14));
    await user.click(day(21));
    // B carries both ends: it is read against the period stored before A's answer.
    expect(held.map((w) => w.patch)).toEqual([
      { opensAt: local(2026, 10, 14, 8, 0) },
      { opensAt: local(2026, 10, 14, 8, 0), closesAt: local(2026, 10, 21, 18, 30) },
    ]);
    act(() => held[0]!.ok());
    act(() => held[1]!.refuse());
    expect(onRefused).toHaveBeenCalledOnce();
    // A's start, which the server now holds; the end it still stores.
    expect(screen.getByRole("button", { name: /^opens at wed, 14 oct 2026$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^closes at mon, 19 oct 2026$/i })).toBeInTheDocument();
  });
});
