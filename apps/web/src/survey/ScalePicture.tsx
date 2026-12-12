import { SCALE_POINTS, type ScaleReading } from "@quiz/domain";

import { cx } from "../ui";

/**
 * The mouths of the five faces (`mockups/survey-scale.html`), from the
 * saddest to the happiest, in a 24-unit box.
 */
const MOUTHS = [
  "M8 17.2Q12 12.6 16 17.2",
  "M8.6 16.2Q12 14 15.4 16.2",
  "M8.6 15.4H15.4",
  "M8.6 14.4Q12 16.8 15.4 14.4",
  "M8 13.6H16Q16 18 12 18Q8 18 8 13.6Z",
] as const;

/** One face of the `faces` preset (§4): a pictogram, its word said beside it. */
export function Face({ point, className = "size-5" }: { point: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden className={className}>
      <circle cx="12" cy="12" r="10" />
      <circle cx="8.8" cy="9.6" r="1" fill="currentColor" stroke="none" />
      <circle cx="15.2" cy="9.6" r="1" fill="currentColor" stroke="none" />
      <path d={MOUTHS[point]} />
    </svg>
  );
}

/**
 * A scale in miniature, the picker's picture of it: the five faces, or five
 * dots joined by a line, the middle one a target where the optimum is the
 * middle (`centered`).
 */
export function ScalePicture({ faces, reading }: { faces: boolean; reading: ScaleReading }) {
  const points = Array.from({ length: SCALE_POINTS }, (_, i) => i);
  return (
    <span aria-hidden className="flex h-[22px] items-center justify-between gap-0.5 text-fg-faint">
      {faces
        ? points.map((i) => <Face key={i} point={i} />)
        : points.map((i) => (
            <span key={i} className="contents">
              {i > 0 ? <span className="h-px flex-1 bg-line-strong" /> : null}
              <span
                className={cx(
                  "size-3 shrink-0 rounded-full border-current",
                  reading === "centered" && i === 2 ? "border-[3px]" : "border-[1.5px]",
                )}
              />
            </span>
          ))}
    </span>
  );
}
