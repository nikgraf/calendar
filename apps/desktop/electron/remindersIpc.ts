import { permissionStatus } from './permissionStatus.ts';
import { desktopRemindersClient } from './remindersClient.ts';

export const registerRemindersIpc = () => ({
  remindersStatus: () => permissionStatus('Reminders', desktopRemindersClient.status),
});
