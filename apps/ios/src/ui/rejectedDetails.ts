import { createContext, useContext } from 'react';

/**
 * Opens Settings › Unsynced Changes on a change Google rejected (its id),
 * or on the list when the toast stands for several. The editor host
 * provides it, since it knows which sheet has to close first; the toast
 * reads it from here, apart from the host, which mounts a toast of its
 * own in the fold's list.
 */
export type OpenRejected = (id?: string) => void;

export const RejectedDetailsContext = createContext<OpenRejected | null>(null);

/** The way to a rejected change's details, or null where no host is mounted. */
export const useOpenRejected = (): OpenRejected | null => useContext(RejectedDetailsContext);
