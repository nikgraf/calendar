import { Effect } from 'effect';
import { desktopRemindersClient } from './remindersClient.ts';

export const registerRemindersIpc = () => ({
  remindersStatus: () =>
    desktopRemindersClient.status.pipe(Effect.orElseSucceed(() => 'unavailable')),
});
