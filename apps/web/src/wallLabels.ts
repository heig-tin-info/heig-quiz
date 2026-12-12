import type { TFunction } from "./i18n";
import type { WallLabels } from "./ui";

/**
 * The words of a projection wall's own controls (`ProjectionWall`, which
 * holds no translation key), one place for the correction's and the
 * survey's; `back` names the way back, which is each screen's own.
 */
export const wallLabels = (t: TFunction, back: string): WallLabels => ({
  back,
  steps: t("correction.steps"),
  lightTheme: t("menu.lightTheme"),
  darkTheme: t("menu.darkTheme"),
  fullscreen: t("poll.fullscreen"),
  exitFullscreen: t("poll.exitFullscreen"),
});
