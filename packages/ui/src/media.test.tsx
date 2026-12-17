import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { usePageDark } from "./media.js";

function Probe() {
  return <span data-testid="probe">{usePageDark() ? "dark" : "light"}</span>;
}

describe("usePageDark", () => {
  afterEach(() => document.documentElement.classList.remove("dark", "other"));

  it("follows html.dark as it changes, and only it", async () => {
    render(<Probe />);
    expect(screen.getByTestId("probe").textContent).toBe("light");
    await act(async () => {
      document.documentElement.classList.add("dark");
    });
    expect(screen.getByTestId("probe").textContent).toBe("dark");
    await act(async () => {
      document.documentElement.classList.add("other");
    });
    expect(screen.getByTestId("probe").textContent).toBe("dark");
    await act(async () => {
      document.documentElement.classList.remove("dark");
    });
    expect(screen.getByTestId("probe").textContent).toBe("light");
  });
});
