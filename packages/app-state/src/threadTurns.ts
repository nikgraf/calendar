/**
 * A field or chip a turn changed: tinted at full for `TURN_FLASH_HOLD_MS`
 * (long enough to be seen while the eye moves from the field to the
 * form), then eased back to its own color over `TURN_FLASH_FADE_MS` —
 * the hold-then-fade of Settings' highlight on the row a link lands on.
 * A plain fade spends its whole length half-faded and reads as a blink.
 */
export const TURN_FLASH_HOLD_MS = 1000;
export const TURN_FLASH_FADE_MS = 1500;
