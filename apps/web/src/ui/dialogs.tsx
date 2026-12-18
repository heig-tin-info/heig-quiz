import { X } from "lucide-react";
import { useId, useRef } from "react";
import type { ComponentProps, ReactNode } from "react";
import { createPortal } from "react-dom";

import { cx } from "@quiz/ui";

import { useHold } from "../build";
import { useT } from "../i18n";
import { useLayer, useScrollLock, Z } from "./layerStack";
import { IconButton } from "./tooltip";

// --- Floating layers: dialog, sheet (the menu is in menu.tsx) ---

function LayerClose({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <IconButton label={t("common.close")} onClick={onClose} className="-mr-1.5">
      <X />
    </IconButton>
  );
}

/**
 * A layer's header (mark, title, subtitle, moves, close), its body and its
 * footer: the one column a dialog, a sheet and a docked `Pane` share.
 */
function LayerColumn({
  title,
  subtitle,
  onClose,
  footer,
  leading,
  actions,
  titleId,
  headerClass,
  bodyClass,
  footerClass,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  leading?: ReactNode;
  actions?: ReactNode;
  titleId: string;
  headerClass: string;
  bodyClass: string;
  footerClass: string;
  children: ReactNode;
}) {
  return (
    <>
      <div className={headerClass}>
        {leading ? <div className="mt-1 shrink-0">{leading}</div> : null}
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-lg font-bold tracking-tight">
            {title}
          </h2>
          {subtitle ? <p className="mt-0.5 text-sm text-fg-muted">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-0.5">{actions}</div> : null}
        <LayerClose onClose={onClose} />
      </div>
      <div className={bodyClass}>{children}</div>
      {footer ? <div className={footerClass}>{footer}</div> : null}
    </>
  );
}

/**
 * The shell `Modal` and `Sheet` share: a portalled backdrop, the dialog panel
 * registered on the layer stack, the title row with its close button, the
 * body and the optional footer. The two callers supply every class string, so
 * each keeps its own geometry. A form layer: the backdrop never closes it.
 */
function LayerShell({
  title,
  subtitle,
  onClose,
  footer,
  backdropClass,
  panelClass,
  headerClass,
  bodyClass,
  footerClass,
  aside,
  leading,
  actions,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  /** Drawn before the title: what the layer is about, as a mark. */
  leading?: ReactNode;
  /** Drawn before the close button: the layer's own moves (previous, next). */
  actions?: ReactNode;
  backdropClass: string;
  panelClass: string;
  headerClass: string;
  bodyClass: string;
  footerClass: string;
  /**
   * A pane docked BEFORE the header/body/footer column, inside the same
   * dialog: it shares the focus trap and the Escape, and a click in it stays
   * in the layer. `panelClass` then lays the two out in a row. The column is
   * wrapped whether or not the pane is there, so the pane coming and going
   * never remounts the column — and never drops the focus held inside it.
   */
  aside?: { node: ReactNode; className: string; columnClass: string };
  children: ReactNode;
}) {
  useScrollLock();
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useLayer(panel, onClose);
  const column = (
    <LayerColumn
      {...{ title, subtitle, onClose, footer, leading, actions, titleId }}
      {...{ headerClass, bodyClass, footerClass }}
    >
      {children}
    </LayerColumn>
  );
  return createPortal(
    <div
      // The portal escapes the DOM but not the React tree: without this, a
      // click inside the dialog bubbles up to the <tr onClick> that rendered
      // it and toggles the row behind the user's back.
      onClick={(e) => e.stopPropagation()}
      className={backdropClass}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={panelClass}
      >
        {aside ? (
          <>
            {aside.node ? <aside className={aside.className}>{aside.node}</aside> : null}
            <div className={aside.columnClass}>{column}</div>
          </>
        ) : (
          column
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Centered dialog for confirmations and one-field forms (≤ 480 px by
 * default). Long forms belong in a <Sheet>. Deliberately no close on
 * backdrop click: a stray click must not discard what the user typed.
 *
 * `xl` + `scroll` is the READING variant, the one exception to the rule
 * above: not a form, a document whose body scrolls under a title and a
 * footer that stay put — one student's answers opened from the live grid,
 * the Safe Exam Browser launch of an exam (its steps beside its conditions).
 * Its users and their reasons: `apps/web/DESIGN.md`, Dialog.
 */
export function Modal({
  title,
  subtitle,
  size = "md",
  scroll = false,
  onClose,
  children,
  footer,
}: {
  title: string;
  /** Muted state line under the title. */
  subtitle?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  /** Cap the panel at the viewport and scroll the BODY, not the backdrop. */
  scroll?: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Actions row, right-aligned, on its own hairline. */
  footer?: ReactNode;
}) {
  const width = { sm: "max-w-105", md: "max-w-130", lg: "max-w-190", xl: "max-w-230" }[size];
  return (
    <LayerShell
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={footer}
      backdropClass={`layer-backdrop fixed inset-0 ${Z.modal} flex items-start justify-center overflow-y-auto bg-fg/30 p-4 backdrop-blur-[2px] sm:items-center`}
      panelClass={cx(
        "dialog-panel mt-8 w-full rounded-sheet border border-line bg-surface shadow-overlay focus:outline-none sm:mt-0",
        width,
        scroll && "flex max-h-[calc(100dvh-4rem)] flex-col",
      )}
      headerClass={cx("flex items-start gap-3 px-5 pt-5", scroll && "shrink-0")}
      bodyClass={cx("px-5 py-4", scroll && "min-h-0 flex-1 overflow-y-auto")}
      footerClass={cx(
        "flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3",
        scroll && "shrink-0",
      )}
    >
      {children}
    </LayerShell>
  );
}

/** A sheet's column, shared with the `Pane` that docks the same content. */
const SHEET_HEADER = "flex items-start gap-3 border-b border-line px-6 pb-4 pt-5";
const SHEET_BODY = "min-h-0 flex-1 overflow-y-auto";
const SHEET_FOOTER =
  "flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-6 py-3";

/** The narrowest window that holds a docked `Sheet` aside beside a `lg` drawer. */
export const ASIDE_MIN_WIDTH = 1280;

/**
 * Right-hand drawer for anything longer than three fields (assignment form,
 * imports, histories). Header and footer stay put, the body scrolls. Under
 * `lg` the same dialog is a BOTTOM sheet (DESIGN.md › Sheet): full width,
 * rising from the bottom edge, as tall as its content up to the window less
 * a strip of the page behind it.
 * Same closing rule as the dialog: Escape or the X, never the backdrop.
 *
 * `aside` docks a READING pane on the drawer's left edge, over the page the
 * drawer would otherwise leave blurred and unused: the question picker shows
 * the question last clicked there. It is part of the same dialog, never
 * a second layer (a sheet never opens another sheet). The drawer keeps its
 * width, so the caller passes an aside only when the window has room for
 * both (`useMinWidth(ASIDE_MIN_WIDTH)`), and does without it otherwise.
 */
export function Sheet({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = "md",
  flush,
  aside,
  leading,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: "md" | "lg";
  /** Children own the padding (full-bleed sections separated by hairlines). */
  flush?: boolean;
  /** The docked reading pane; it scrolls on its own and owns its padding. */
  aside?: ReactNode;
  /**
   * A mark before the title — the verdict of the answer a reading sheet
   * shows (the grading panel) — and the sheet's own moves before its close
   * button (previous, next). Both optional; a form sheet has neither.
   */
  leading?: ReactNode;
  actions?: ReactNode;
}) {
  const docked = aside != null;
  // ADR-110: mounted only while open, and modal: what it holds (a form, the
  // reading the teacher opened) is worth keeping the tab on its build.
  useHold(true);
  return (
    <LayerShell
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={footer}
      leading={leading}
      actions={actions}
      backdropClass={`layer-backdrop fixed inset-0 ${Z.modal} flex flex-col justify-end bg-fg/30 backdrop-blur-[2px] lg:flex-row`}
      panelClass={cx(
        "sheet-panel flex bg-surface focus:outline-none",
        // Under `lg`, a bottom sheet: full width, as tall as its content up to
        // the window less a strip of the page, its top corners rounded, the
        // home-indicator inset kept clear. From `lg`, the right-hand drawer.
        "max-lg:max-h-[calc(100dvh-2.5rem)] max-lg:flex-col max-lg:rounded-t-sheet max-lg:border-t max-lg:border-line max-lg:pb-[env(safe-area-inset-bottom)] max-lg:shadow-overlay",
        "lg:h-full lg:border-l lg:border-line lg:shadow-sheet",
        docked ? "max-w-full" : cx("w-full", width === "lg" ? "lg:max-w-190" : "lg:max-w-150"),
      )}
      aside={{
        node: aside,
        className: "min-h-0 w-120 overflow-y-auto border-r border-line bg-surface-2 2xl:w-160",
        columnClass: cx(
          "flex min-h-0 min-w-0 flex-col",
          docked ? cx("shrink-0", width === "lg" ? "w-190" : "w-150") : "flex-1",
        ),
      }}
      headerClass={SHEET_HEADER}
      bodyClass={cx(SHEET_BODY, !flush && "px-6 py-5")}
      footerClass={SHEET_FOOTER}
    >
      {children}
    </LayerShell>
  );
}

/**
 * A `Sheet` that does not cover the page: the same header, body and footer,
 * docked in the page's flow beside what opened it, which stays readable and
 * clickable. Sticky under the top of the window, as tall as it at most, its
 * body scrolling on its own. Not a dialog — no focus trap, no Escape of its
 * own: the screen that docks it closes it, and a sheet may open over it.
 *
 * The screen docks it only when the window has room (`ASIDE_MIN_WIDTH`),
 * widens its box by `width` (`pageBox`), and falls back to the `Sheet`
 * otherwise.
 */
export function Pane({
  width,
  title,
  subtitle,
  onClose,
  children,
  footer,
  leading,
  actions,
}: {
  /** A CSS width, the one the screen widens its box by. */
  width: string;
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  leading?: ReactNode;
  actions?: ReactNode;
}) {
  const titleId = useId();
  return (
    <aside
      aria-labelledby={titleId}
      style={{ width }}
      className="sticky top-8 flex max-h-[calc(100dvh-4rem)] shrink-0 flex-col overflow-hidden rounded-card border border-line bg-surface"
    >
      <LayerColumn
        {...{ title, subtitle, onClose, footer, leading, actions, titleId }}
        headerClass={SHEET_HEADER}
        // Its end clears a docked tool (the help assistant's button), as every page's end spacer does (`Shell.tsx`).
        bodyClass={cx(SHEET_BODY, "px-6 pt-5 pb-[calc(1.25rem+var(--tool-dock-h))]")}
        footerClass={SHEET_FOOTER}
      >
        {children}
      </LayerColumn>
    </aside>
  );
}

/**
 * A `Pane` beside the list when the screen docks one (`pane`, its CSS width),
 * a `Sheet` over it otherwise: the same content either way.
 */
export function PaneOrSheet({
  pane,
  width,
  ...props
}: Omit<ComponentProps<typeof Sheet>, "flush" | "aside"> & { pane: string | null }) {
  return pane ? <Pane width={pane} {...props} /> : <Sheet width={width} {...props} />;
}
