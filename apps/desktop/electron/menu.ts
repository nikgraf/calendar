import { ACKNOWLEDGEMENTS, creditLine } from '@calendar/core/acknowledgements';
import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import { showSettingsWindow } from './windows.ts';

/** The updater's item under About (updater/index.ts); none in a run from source. */
let updateItem: MenuItemConstructorOptions | undefined;
let installed = false;

/**
 * The application menu. Electron's default one has no Settings item, and
 * the `appMenu` role cannot take one, so the app menu is spelled out:
 * Check for Updates… sits under About and Settings… below them with ⌘,
 * where macOS apps keep them. As menu items they work from any window and
 * with none open — the app keeps running windowless. The other menus are
 * the stock roles.
 */
const buildMenu = (): void => {
  const template: Array<MenuItemConstructorOptions> = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        ...(updateItem === undefined ? [] : [updateItem]),
        { type: 'separator' },
        {
          accelerator: 'CommandOrControl+,',
          click: () => showSettingsWindow(),
          label: 'Settings…',
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

/** Puts the update item in (or takes it out), rebuilding the menu once it is installed. */
export const setUpdateMenuItem = (item: MenuItemConstructorOptions | undefined): void => {
  updateItem = item;
  if (installed) {
    buildMenu();
  }
};

export const installApplicationMenu = (): void => {
  // About Solunivo credits what the app ships and downloads; the licence
  // texts ride beside it in Resources (THIRD_PARTY_NOTICES.md).
  app.setAboutPanelOptions({
    credits: [
      ...ACKNOWLEDGEMENTS.map(creditLine),
      '',
      'The licence texts: THIRD_PARTY_NOTICES.md in the app’s Resources.',
    ].join('\n'),
  });
  installed = true;
  buildMenu();
};
