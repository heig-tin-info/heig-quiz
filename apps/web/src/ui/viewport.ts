import { useMediaQuery } from "@quiz/ui";

/**
 * Tailwind's `lg`, the frame's breakpoint: under it the phone layout (top
 * bar, bottom bar, floating action button), from it the sidebar.
 */
export const LG_PX = 1024;

/**
 * True from `px` wide up, following the window as it resizes. False where
 * `matchMedia` does not exist (a test), so a component defaults to its
 * phone layout there — the one that also renders inside a narrow window.
 */
export function useMinWidth(px: number): boolean {
  return useMediaQuery(`(min-width: ${px}px)`);
}

/**
 * A low screen (#450): under `lg` and at most 480 px tall — a phone in
 * landscape. The bottom bar, a FAB and a tool dock leave too little height
 * there for a floating panel above them or a toast stack between them, so
 * the help assistant opens as a full-height sheet and the toasts move to the
 * top (DESIGN.md, "Low screens"). False where `matchMedia` does not exist.
 */
export function useLowScreen(): boolean {
  return useMediaQuery(LOW_SCREEN);
}

const LOW_SCREEN = `(max-width: ${LG_PX - 0.02}px) and (max-height: 480px)`;

/** Tailwind's `sm`: under it, a phone held upright. */
const SM_PX = 640;

/**
 * A phone (#849): under `sm` wide (held upright), or a low screen (in
 * landscape). A floating panel there is the width of the window less its
 * margins, or a few lines tall, over a page nobody can read beside it, so
 * the help assistant opens as a sheet instead (DESIGN.md, "The help
 * assistant"). False where `matchMedia` does not exist.
 */
export function usePhoneScreen(): boolean {
  return useMediaQuery(`(max-width: ${SM_PX - 0.02}px), ${LOW_SCREEN}`);
}

/**
 * True on a coarse pointer (touch, no hover) — a phone or tablet, where the
 * soft keyboard has to fight the on-screen content for space. False where
 * `matchMedia` does not exist (a test) or the pointer is fine (mouse,
 * trackpad).
 */
export function useCoarsePointer(): boolean {
  return useMediaQuery("(pointer: coarse)");
}

/**
 * A phone held in the hand: {@link usePhoneScreen} AND
 * {@link useCoarsePointer}. The rule for REMOVING a feature on a phone
 * (ADR-080 §7, amendment of 2026-11-24): the width alone also matches a
 * desktop zoomed to 200 % (N-A11Y-04), whose reader must keep every control,
 * and the pointer alone matches a tablet. A change of layout follows the
 * width alone. False where `matchMedia` does not exist.
 */
export function useTouchPhone(): boolean {
  const phone = usePhoneScreen();
  const coarse = useCoarsePointer();
  return phone && coarse;
}
