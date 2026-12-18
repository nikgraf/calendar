import { Effect } from 'effect';
import { desktopContactsClient } from './contactsClient.ts';

export const registerContactsIpc = () => ({
  contactsStatus: () =>
    desktopContactsClient.status.pipe(Effect.orElseSucceed(() => 'unavailable')),
});
