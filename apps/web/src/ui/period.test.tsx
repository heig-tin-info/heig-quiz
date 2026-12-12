import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../test/render";
import { minuteOptions, PeriodField, pickDay, type PeriodValue } from "./period";

/*
 * What the inline period promises: one end set at a time, the next click
 * moving on to the last day, a first day past the last dragging it along,
 * times on a five-minute step with an off-step stored minute kept and
 * offered, every change handed over whole and at once, and a keyboard grid.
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

describe("pickDay", () => {
  const defaults = { start: "08:00", end: "23:55" };
  it("sets the first day, keeps its time, and moves on to the last", () => {
    expect(pickDay({ start: "2026-10-12T09:15", end: "2026-10-19T18:30" }, "start", "2026-10-14", defaults)).toEqual({
      start: "2026-10-14T09:15",
      end: "2026-10-19T18:30",
      active: "end",
    });
  });

  it("drags the last day along when the first passes it, its time kept", () => {
    expect(pickDay({ start: "2026-10-12T09:15", end: "2026-10-13T18:30" }, "start", "2026-10-20", defaults)).toEqual({
      start: "2026-10-20T09:15",
      end: "2026-10-20T18:30",
      active: "end",
    });
  });

  it("drags the first day back when the last falls before it", () => {
    expect(pickDay({ start: "2026-10-12T09:15", end: "2026-10-19T18:30" }, "end", "2026-10-05", defaults)).toEqual({
      start: "2026-10-05T09:15",
      end: "2026-10-05T18:30",
      active: "end",
    });
  });

  it("gives a day picked for an end with no time the end's default", () => {
    expect(pickDay({ start: "", end: "" }, "start", "2026-10-12", defaults)).toMatchObject({ start: "2026-10-12T08:00", end: "" });
    expect(pickDay({ start: "2026-10-12T08:00", end: "" }, "end", "2026-10-16", defaults)).toMatchObject({ end: "2026-10-16T23:55" });
  });
});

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
