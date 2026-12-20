import { desktopContactsClient } from './contactsClient.ts';
import { permissionStatus } from './permissionStatus.ts';

export const registerContactsIpc = () => ({
  contactsStatus: () => permissionStatus('Contacts', desktopContactsClient.status),
});
