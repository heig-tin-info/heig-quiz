// The `./ui` barrel: every screen imports its primitives from here, so where
// one lives inside `ui/` is invisible to the app.
//
//   layers    the base: cx, pressable, viewport hooks and useNow, plus
//             layerStack (Z, useLayer, useScrollLock), tooltip (Tip,
//             IconButton, IconLink), helpControls and dialogs (Modal, Sheet).
//             These modules import each other directly, never via layers.
//   menu      the overflow menu (Menu) and the list and strip keyboard
//             arithmetic (listboxIndex, rovingIndex), on layers (and
//             isPlainClick from controls, for its link items).
//   controls  buttons and form controls.
//   table     sortable tables: useSortableTable, the styles `T`, TableHead,
//             the band over a group of rows (TableBand).
//   identity  a person or an organization as a picture or initials
//             (PersonAvatar, Avatar, OrgAvatar), the GitHub mark
//             (GithubIcon) and a repository named on GitHub (RepoLink).
//   dates     the account's date format, absolute and relative times, and a
//             percentage in the interface language.
//   feedback  Spinner, Skeleton, Progress, Kbd, Badge, Alert, EmptyState.
//   page      surfaces and page structure: Card, PageHeader, Tabs…
//             The six above are on layers and import no other sibling,
//             except page, which reads rovingIndex from menu and Fab from
//             fab.
//   fab       the screen's creating primary as a floating button on a
//             phone (Fab), rendered by PageHeader's `primary`, on layers.
//   meta      the small facts under a title (MetaItem, MetaLine), on layers.
//   breadcrumb the trail of ancestors of a page (Breadcrumb), on controls.
//   actions   the actions of one record: icon buttons or a menu, decided
//             by their number (Actions), and a row card's (RowActions), on
//             layers, menu and controls.
//   popover   the small floating card anchored on a trigger (Popover), on
//             layers and menu (menuPosition).
//   monthGrid the month calendar a period is picked on (MonthGrid) and its
//             day arithmetic, on layers and dates.
//   period    a period on an inline month calendar, each end a day and a
//             time on a five-minute step (PeriodField), or one instant
//             on the same calendar (InstantField), on monthGrid,
//             controls and dates.
//   people    a person as a disc, its card, and a row of them (PersonPill,
//             PersonCard, PeopleStack), on actions, popover and identity.
//   live      the live primitives (PLAN-MVP §6.4).
//   heatmap   rows of figures on the heat ramp (HeatTable), 24 hours with
//             class hours apart (HourHeatmap), HeatLegend, on layers.
//   projectionWall the wall on a beamer (ProjectionWall, WallScreen,
//             useWallSteps): the correction's and the survey's projection.
//   bar       a thin segmented bar of counts (SegmentedBar), vertical bars
//             (Bars, StackedBars) and their legend, on layers.
//   forms     the short form in a dialog (FormDialog), its one-instant case
//             on the inline calendar (InstantDialog, on period and
//             dates) and its one-text-field case (TextFieldDialog), on
//             layers + controls.
//   combobox  the ARIA combobox with virtual focus (useCombobox,
//             ComboboxList, ComboboxOption), on layers and menu.
//   selection the floating bar of a list's ticked rows (SelectionBar), on
//             layers.
//   paintSelection a drag across checkboxes ticks them all
//             (usePaintSelection). Imports no sibling.
//   state     browser state a screen reads: remembered choices
//             (usePersistentChoice), isTyping, useFullscreen, useBattery. Imports no
//             sibling.
//   toolDock  a tool docked at the bottom right (ToolDock: the calculator,
//             the notepad, the help assistant), on layers.
//   expand    the layer a question type's canvas expands into
//             (ExpandPanel), on layers + controls.
//   disclosure a folded card whose header row opens it (Disclosure), on
//             layers + page.
//   groupBy   the "Group by" caption and pills over a list (GroupBySwitch),
//             on controls.
//   PointsInput the points of a grade as one pill, the value over its
//             maximum (PointsPill, PointsInput), on controls and layers.
//   useElementWidth an element's own width, followed as it resizes.
//             Imports no sibling.
//   icons     the app's named glyphs (ClassroomIcon).
//             Imports no sibling.
//
// `QueryError`, `PageError` and `FormError` come from the app side (they read an
// `ApiError`), so that nothing under `ui/` imports the HTTP client.
export * from "./layers";
export * from "./menu";
export * from "./controls";
export * from "./table";
export * from "./identity";
export * from "./dates";
export * from "./feedback";
export * from "./page";
export type { PagePrimary } from "./fab";
export * from "./meta";
export * from "./breadcrumb";
export * from "./actions";
export * from "./popover";
export {
  PERIOD_END_TIME,
  PERIOD_START_TIME,
  InstantField,
  PeriodField,
  usePeriodDraft,
  type PeriodEnd,
  type PeriodPatch,
  type PeriodValue,
} from "./period";
export * from "./people";
export * from "./live";
export * from "./bar";
export * from "./projectionWall";
export * from "./forms";
export * from "./combobox";
export * from "./selection";
export * from "./paintSelection";
export * from "./state";
export * from "./expand";
export * from "./disclosure";
export * from "./heldButton";
export * from "./groupBy";
export * from "./toolDock";
export * from "./icons";
export { FormError, PageError, QueryError } from "../queryError";
export * from "./ring";
export * from "./heatmap";
export * from "./useNumberDraft";
export * from "./useElementWidth";
export * from "./PointsInput";
