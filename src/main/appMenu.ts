import type { MenuItemConstructorOptions } from 'electron';

/**
 * The app's ONE application menu — the View menu — as PURE data, so the
 * template can be built and asserted without booting the app.
 *
 * Reload / Force Reload / Toggle Developer Tools are PLAIN items, never
 * Electron roles. Every role carries a DEFAULT accelerator, and each one is a
 * key the till itself uses:
 *
 *   reload          = Ctrl+R              = Reports
 *   forceReload     = Ctrl+Shift+R        = Return / Refund
 *   toggleDevTools  = Ctrl+Shift+I / F12  = Held Bills (F12)
 *
 * A role would shadow the shop's own shortcut; a plain item has no accelerator
 * at all, so the SAME menu is safe in a dev build AND a packaged build. Keep it
 * that way — `npm run test:keyboard` fails if a reserved accelerator or one of
 * those three roles comes back.
 */
export interface ViewMenuHandlers {
  reload: () => void;
  forceReload: () => void;
  toggleDevTools: () => void;
  supportRecovery: () => void;
}

/** The View items that must stay accelerator-free (they share the till's keys). */
export const VIEW_MENU_PLAIN_ITEMS = [
  'Reload',
  'Force Reload',
  'Toggle Developer Tools',
];

/** Electron roles that may never appear in the View menu (they bring the keys above). */
export const VIEW_MENU_FORBIDDEN_ROLES = ['reload', 'forceReload', 'toggleDevTools'];

/** Normalised accelerators that may never appear on the View menu. */
export const VIEW_MENU_FORBIDDEN_ACCELERATORS = [
  'ctrl+r',
  'ctrl+shift+r',
  'ctrl+shift+i',
  'f12',
];

export function buildAppMenuTemplate(handlers: ViewMenuHandlers): MenuItemConstructorOptions {
  return {
    label: 'View',
    submenu: [
      { label: 'Reload', click: handlers.reload },
      { label: 'Force Reload', click: handlers.forceReload },
      { label: 'Toggle Developer Tools', click: handlers.toggleDevTools },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { type: 'separator' },
      {
        label: 'Support Recovery',
        accelerator: 'Ctrl+Shift+Alt+R',
        click: handlers.supportRecovery,
      },
    ],
  };
}
