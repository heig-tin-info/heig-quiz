import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { pickDay, pickTime } from "../test/calendar";
import { renderWithProviders } from "../test/render";
import { Field, FormDialog, InstantDialog } from ".";

describe("FormDialog", () => {
  const renderForm = (props: Partial<React.ComponentProps<typeof FormDialog>> = {}) => {
    const onClose = vi.fn();
    const onSubmit = vi.fn();
    renderWithProviders(
      <FormDialog
        title="New course"
        onClose={onClose}
        onSubmit={onSubmit}
        submitLabel="Create course"
        {...props}
      >
        <Field label="Name" value="" onChange={() => {}} />
      </FormDialog>,
    );
    return { dialog: screen.getByRole("dialog", { name: "New course" }), onClose, onSubmit };
  };

  it("owns the Cancel / submit footer and calls back on each", async () => {
    const { dialog, onClose, onSubmit } = renderForm();
    await userEvent.click(within(dialog).getByRole("button", { name: "Create course" }));
    expect(onSubmit).toHaveBeenCalledOnce();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the submit button disabled until the form can be sent", () => {
    const { dialog } = renderForm({ canSubmit: false });
    expect(within(dialog).getByRole("button", { name: "Create course" })).toBeDisabled();
  });

  it("shows the pending spinner on the submit button and disables it", () => {
    const { dialog } = renderForm({ submitting: true });
    expect(within(dialog).getByRole("button", { name: "Create course" })).toBeDisabled();
  });

  it("places the error after the fields", () => {
    const { dialog } = renderForm({ error: <p>Code already taken</p> });
    const field = within(dialog).getByLabelText("Name");
    const error = within(dialog).getByText("Code already taken");
    expect(field.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("InstantDialog", () => {
  const local = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).toISOString();

  it("opens on its instant, a minute off the step shown as it is, and sends nothing before its submit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithProviders(
      <InstantDialog
        title="Move the close date"
        submitLabel="Move"
        fieldLabel="Closes at"
        initial={local(2099, 10, 19, 14, 37)}
        refusal={() => null}
        pending={false}
        error={null}
        onSubmit={onSubmit}
        onClose={() => {}}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Move the close date" });
    expect(within(dialog).getByRole("grid", { name: "October 2099" })).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: "Closes at, minutes" })).toHaveValue("37");
    await pickDay(user, dialog, new Date(2099, 9, 21));
    await pickTime(user, dialog, "Closes at", 9, 5);
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(onSubmit).toHaveBeenCalledWith(local(2099, 10, 21, 9, 5));
  });

  it("refuses an instant outside min..max in words under the field, no day disabled", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <InstantDialog
        title="Move the close date"
        submitLabel="Move"
        fieldLabel="Closes at"
        initial={local(2099, 10, 19, 12, 0)}
        min={local(2099, 10, 10, 0, 0)}
        max={local(2099, 10, 25, 0, 0)}
        refusal={() => null}
        pending={false}
        error={null}
        onSubmit={() => {}}
        onClose={() => {}}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Move the close date" });
    const move = within(dialog).getByRole("button", { name: "Move" });
    await pickDay(user, dialog, new Date(2099, 9, 28));
    expect(within(dialog).getByText(/^Pick a time no later than/)).toBeInTheDocument();
    expect(move).toBeDisabled();
    await pickDay(user, dialog, new Date(2099, 9, 2));
    expect(within(dialog).getByText(/^Pick a time after/)).toBeInTheDocument();
    await pickDay(user, dialog, new Date(2099, 9, 20));
    expect(within(dialog).queryByText(/^Pick a time/)).toBeNull();
    expect(move).toBeEnabled();
  });
});
