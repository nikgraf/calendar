import { type Dispatch, type SetStateAction, useState } from 'react';

/** The sidebar foot's list of unsynced changes: whether it is open, and which row is. */
export interface UnsyncedList {
  readonly expandedId: string | null;
  readonly open: boolean;
  readonly setExpandedId: Dispatch<SetStateAction<string | null>>;
  readonly setOpen: Dispatch<SetStateAction<boolean>>;
}

/**
 * Kept by the calendar window, above the sidebar: the rejected-change
 * toast opens the list too, and a hidden sidebar is not mounted to be
 * told. The sidebar comes back with the list as it was left.
 */
export const useUnsyncedList = (): UnsyncedList => {
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  return { expandedId, open, setExpandedId, setOpen };
};
