/**
 * Whether the Today column shows, beside the grid and whatever the panel
 * holds (search, an inspector, an editor, a lesson). The toolbar button
 * always shows or hides it; the window's width decides only until the
 * button was pressed.
 */
export interface TodayColumnInputs {
  /**
   * The button's last word with the panel closed, or open on a window with
   * room for both (null: never pressed, the window decides).
   */
  readonly atRest: boolean | null;
  /**
   * Its word since the panel opened on a window too narrow for the grid,
   * the panel and Today together (null: not pressed since). Forgotten when
   * the panel closes, so Today steps aside again next time.
   */
  readonly beside: boolean | null;
  /** The panel holds something. */
  readonly panelOpen: boolean;
  /** Room for the grid, the panel and Today together. */
  readonly roomForBoth: boolean;
  /** Room for the grid and Today. */
  readonly roomForToday: boolean;
}

/** Which word the button changes now: the one beside the panel on a narrow window, else the one at rest. */
export const todayScope = (inputs: TodayColumnInputs): 'atRest' | 'beside' =>
  inputs.panelOpen && !inputs.roomForBoth ? 'beside' : 'atRest';

/**
 * At rest, and beside the panel on a window with room for both: as the
 * button last left it, else shown when the window has room. Beside the
 * panel on a narrower window: hidden until the button asks for it.
 */
export const todayShown = (inputs: TodayColumnInputs): boolean =>
  todayScope(inputs) === 'beside'
    ? (inputs.beside ?? false)
    : (inputs.atRest ?? inputs.roomForToday);
