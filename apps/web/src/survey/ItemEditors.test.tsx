import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { SurveyItem } from "@quiz/contracts";

import { renderWithProviders } from "../test/render";
import { ItemEditor } from "./ItemEditors";

/*
 * The item editors (ADR-153 §3–§5): controlled views handing each change
 * back whole. A harness keeps the item in state, as the survey editor
 * does, and exposes the last value handed back.
 */

let last: SurveyItem | null = null;

function Harness({ initial }: { initial: SurveyItem }) {
  const [item, setItem] = useState(initial);
  return (
    <ItemEditor
      item={item}
      onChange={(next) => {
        last = next;
        setItem(next);
      }}
    />
  );
}

const edit = (initial: SurveyItem) => {
  last = null;
  renderWithProviders(<Harness initial={initial} />);
};

describe("the scale editor", () => {
  const scale: SurveyItem = { id: "s", type: "scale", prompt: "Le rythme", preset: "satisfaction", comment: false, notApplicable: false, required: false };

  it("picks a preset from the cards, its labels never stored", async () => {
    edit(scale);
    const picker = screen.getByRole("radiogroup", { name: "Scale" });
    expect(within(picker).getAllByRole("radio")).toHaveLength(5);
    expect(within(picker).getByRole("radio", { name: /^Satisfaction/ })).toBeChecked();
    await userEvent.click(within(picker).getByRole("radio", { name: /^Pace/ }));
    expect(last).toEqual({ ...scale, preset: "pace" });
    expect(screen.queryByRole("textbox", { name: "Point 1" })).toBeNull();
  });

  it("opens a custom scale on the words it leaves, with its reading", async () => {
    edit(scale);
    await userEvent.click(screen.getByRole("radio", { name: /^Custom/ }));
    expect(screen.getByRole("textbox", { name: "Point 1" })).toHaveValue("Very unsatisfactory");
    expect(screen.getByRole("textbox", { name: "Point 3, middle" })).toHaveValue("Neither one nor the other");
    await userEvent.clear(screen.getByRole("textbox", { name: "Point 5" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Point 5" }), "Parfait");
    await userEvent.click(screen.getByRole("radio", { name: "Ideal middle" }));
    expect(last).toMatchObject({ preset: "custom", reading: "centered" });
    expect((last as Extract<SurveyItem, { type: "scale" }>).labels![4]).toBe("Parfait");
  });

  it("turns the comment, Not applicable and Required on", async () => {
    edit(scale);
    await userEvent.click(screen.getByRole("switch", { name: "Comment" }));
    await userEvent.click(screen.getByRole("switch", { name: "Not applicable" }));
    await userEvent.click(screen.getByRole("switch", { name: "Required" }));
    expect(last).toMatchObject({ comment: true, notApplicable: true, required: true });
  });
});

describe("the choice editor", () => {
  const choice: SurveyItem = {
    id: "c",
    type: "choice",
    prompt: "Quels sujets ?",
    multiple: false,
    options: [
      { id: "a", label: "Pointeurs" },
      { id: "b", label: "Récursivité" },
    ],
    other: false,
    required: false,
  };
  const options = () => (last as Extract<SurveyItem, { type: "choice" }>).options;

  it("adds, reorders and removes options, each keeping its id", async () => {
    edit(choice);
    await userEvent.click(screen.getByRole("button", { name: "Add an option" }));
    expect(options()).toHaveLength(3);
    const added = options()[2]!.id;
    expect(["a", "b"]).not.toContain(added);
    await userEvent.type(screen.getByRole("textbox", { name: "Option 3" }), "Fichiers");
    await userEvent.click(screen.getAllByRole("button", { name: "Move up" })[2]!);
    expect(options().map((o) => o.id)).toEqual(["a", added, "b"]);
    await userEvent.click(screen.getByRole("button", { name: "Remove option 1" }));
    expect(options()).toEqual([
      { id: added, label: "Fichiers" },
      { id: "b", label: "Récursivité" },
    ]);
  });

  it("keeps its last option", async () => {
    edit({ ...choice, options: [{ id: "a", label: "Seule" }] });
    await userEvent.click(screen.getByRole("button", { name: "Remove option 1" }));
    expect(last).toBeNull();
  });

  it("answers one or several, with Other and Required", async () => {
    edit(choice);
    await userEvent.click(screen.getByRole("radio", { name: "Several" }));
    await userEvent.click(screen.getByRole("switch", { name: "Other" }));
    await userEvent.click(screen.getByRole("switch", { name: "Required" }));
    expect(last).toMatchObject({ multiple: true, other: true, required: true });
  });
});

describe("the free text and the text between questions", () => {
  it("edits a free text's question and its Required switch", async () => {
    edit({ id: "t", type: "text", prompt: "", maxLength: 1000, required: false });
    await userEvent.type(screen.getByRole("textbox", { name: "Question" }), "Une remarque ?");
    await userEvent.click(screen.getByRole("switch", { name: "Required" }));
    expect(last).toEqual({ id: "t", type: "text", prompt: "Une remarque ?", maxLength: 1000, required: true });
  });

  it("writes the text between questions in the question editor's markdown field, without images", async () => {
    edit({ id: "i", type: "intro", markdown: "" });
    // The rich surface first, its source one toolbar button away.
    expect(screen.getByRole("textbox", { name: "Text" })).toHaveAttribute("contenteditable", "true");
    expect(screen.queryByRole("button", { name: /image/i })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Markdown source" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Text" }), "## Partie 2");
    expect(last).toEqual({ id: "i", type: "intro", markdown: "## Partie 2" });
  });

  it("opens a hand-written intro without handing back a change", async () => {
    const onChange = vi.fn();
    const markdown = "Merci de répondre à **Quiz, la plateforme** avant vendredi.\n\n## Votre usage\n\nVos réponses restent « anonymes ».\n\n* un point\n* un autre\n";
    renderWithProviders(<ItemEditor item={{ id: "i", type: "intro", markdown }} onChange={onChange} />);
    expect(await screen.findByRole("heading", { name: "Votre usage" })).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});
