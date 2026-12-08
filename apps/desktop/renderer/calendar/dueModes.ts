/** What a task's due row holds: no day, a day, or a day at a time (Reminders only). */
export type DueMode = 'date' | 'none' | 'time';

/** The mode a task form's fields stand for; a time counts only where the provider keeps one. */
export const dueModeOf = ({
  dated,
  timed,
  withTime,
}: {
  dated: boolean;
  timed: boolean;
  withTime: boolean;
}): DueMode => (!dated ? 'none' : withTime && timed ? 'time' : 'date');

/**
 * The modes the Due control offers. None is left out where the model
 * keeps the day (`canClear` false: a conversion, a read-only reminder, a
 * rule the form cannot show), but never while the task has no day: an
 * undated reminder in a read-only list still shows None chosen.
 */
export const dueModes = ({
  canClear,
  dated,
  withTime,
}: {
  canClear: boolean;
  dated: boolean;
  withTime: boolean;
}): ReadonlyArray<DueMode> => [
  ...(canClear || !dated ? (['none'] as const) : []),
  'date',
  ...(withTime ? (['time'] as const) : []),
];
