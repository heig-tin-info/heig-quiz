import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../test/render";
import { Tip } from ".";

describe("Tip", () => {
  it("appears after the delay on hover and leaves on Escape", () => {
    vi.useFakeTimers();
    renderWithProviders(
      <Tip label="Lock repository (block pushes)">
        <button type="button">Lock</button>
      </Tip>,
    );
    const anchor = screen.getByRole("button", { name: "Lock" }).parentElement!;
    fireEvent.mouseEnter(anchor);
    // Nothing yet: the bubble waits 120 ms, so brushing past a row is silent.
    expect(screen.queryByText("Lock repository (block pushes)")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByText("Lock repository (block pushes)")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("Lock repository (block pushes)")).toBeNull();
  });

  it.each(["left", "right"] as const)("keeps the label inside the %s edge and its arrow on the trigger", (edge) => {
    vi.useFakeTimers();
    const viewport = vi.spyOn(document.body, "clientWidth", "get").mockReturnValue(380);
    const x = edge === "left" ? 20 : 360;
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(160);
    try {
      renderWithProviders(
        <Tip label="Für mich ausblenden">
          <button type="button">Hide</button>
        </Tip>,
      );
      const button = screen.getByRole("button", { name: "Hide" });
      button.parentElement!.getBoundingClientRect = () => DOMRect.fromRect({ x: x - 20, y: 200, width: 40, height: 40 });
      fireEvent.focus(button);
      act(() => {
        vi.advanceTimersByTime(150);
      });
      const bubble = screen.getByText("Für mich ausblenden");
      const center = parseFloat(bubble.parentElement!.style.left);
      expect(center).toBe(edge === "left" ? 88 : 292);
      expect(center + parseFloat((bubble.lastElementChild as HTMLElement).style.marginLeft)).toBe(x);
    } finally {
      width.mockRestore();
      viewport.mockRestore();
      vi.useRealTimers();
    }
  });

  it("gives way to the click on a trigger that keeps its click to itself", () => {
    vi.useFakeTimers();
    renderWithProviders(
      <Tip label="Ada Lovelace" side="right">
        <span onClick={(e) => e.stopPropagation()}>
          <button type="button">Account</button>
        </span>
      </Tip>,
    );
    const button = screen.getByRole("button", { name: "Account" });
    fireEvent.mouseEnter(button.parentElement!.parentElement!);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    // A `Menu` trigger stops its click from bubbling: the Tip still hears it.
    fireEvent.click(button);
    expect(screen.queryByText("Ada Lovelace")).toBeNull();
    vi.useRealTimers();
  });

  it("renders the child untouched when there is no label", () => {
    const { container } = renderWithProviders(
      <Tip label={null}>
        <button type="button">Lock</button>
      </Tip>,
    );
    const button = screen.getByRole("button", { name: "Lock" });
    expect(button.parentElement).toBe(container);
  });
});
