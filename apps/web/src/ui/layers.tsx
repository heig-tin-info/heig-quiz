import { cx } from "@quiz/ui";

export * from "./viewport";
export * from "./useNow";
export * from "./layerStack";
export * from "./tooltip";
export * from "./helpControls";
export * from "./dialogs";

/*
 * Shared primitives. Every visual value here comes from DESIGN.md (tokens in
 * style.css): semantic colors (`surface`, `fg-muted`, `line`…) swap in dark
 * mode by themselves, so components carry no `dark:` variants.
 */

/**
 * Joins class names, skipping falsy entries. Written once, in `@quiz/ui`,
 * which the question-type packages use too: the app and the `qt-*` surfaces
 * it hosts compose their classes with the same function.
 */
export { cx };

/**
 * Keyboard contract for an element made clickable without being a <button>
 * (a card, a table row): Enter and Space activate it, and Space does not
 * scroll the page underneath. It carries the element's `onClick` too: the
 * click and the keys do the same thing.
 *
 * `role` is a parameter because a clickable <tr> must stay a row: announcing
 * it as a button would cost the reader the table structure around it. Cards
 * take the default.
 *
 * A key press that started on a nested control (a link, a menu trigger) is
 * that control's business, so only the element itself answers.
 *
 * Not for an element whose click and Enter do different things: the pool's
 * rows look on a click and edit on Enter, and answer their own keys
 * (`pool/useQuestionBrowse.ts`).
 */
export function pressable(onActivate: () => void, role: string = "button") {
  return {
    role,
    tabIndex: 0,
    onClick: () => onActivate(),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      onActivate();
    },
  };
}
