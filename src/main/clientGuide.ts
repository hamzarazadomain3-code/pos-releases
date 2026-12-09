import { app, shell } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  CLIENT_GUIDE_FILES,
  CLIENT_GUIDE_LABELS,
  CLIENT_GUIDE_RESOURCE_DIR,
  clientGuideOpenResult,
  guideLanguageForUiLanguage,
  type ClientGuideLanguage,
  type ClientGuideOpenResult,
  type ClientGuideRequest,
} from '../shared/clientGuide';

/**
 * The SAFE way to open the client guide on the desktop.
 *
 * "Safe" means three things:
 *
 *   1. The file name is NEVER taken from the caller. It comes from the
 *      CLIENT_GUIDE_FILES table, so a rogue IPC caller cannot ask the app to
 *      open an .exe, a .bat or any other file on the shop's disk.
 *   2. The path is only ever built from two known roots — the installed
 *      resources folder and the repository's own docs/guide/dist — and the
 *      file must already exist there.
 *   3. It is opened with `shell.openPath` (the OS default PDF reader), never
 *      executed and never spawned.
 *
 * If the file is not there (an old install, a stripped build) the helper
 * returns a friendly message instead of throwing at the owner.
 */

/** The two roots the guide may live in. */
export interface ClientGuideRoots {
  /** `process.resourcesPath` in a packaged app (empty when unknown). */
  resourcesPath: string;
  /** `app.getAppPath()` — the repository root in a dev build. */
  appPath: string;
}

/** The roots on THIS machine. Never throws. */
export function clientGuideRoots(): ClientGuideRoots {
  let resourcesPath = '';
  try {
    resourcesPath = typeof process.resourcesPath === 'string' ? process.resourcesPath : '';
  } catch {
    resourcesPath = '';
  }
  let appPath = '';
  try {
    appPath = app.getAppPath();
  } catch {
    appPath = '';
  }
  return { resourcesPath, appPath };
}

/**
 * Every path the given PDF may be found at, in the order they are tried.
 *
 *   1. the packaged app: extraResources copies docs/guide/dist -> resources/guide
 *   2. a dev build / a portable run: the repository's own docs/guide/dist
 */
export function clientGuideCandidatePaths(fileName: string, roots: ClientGuideRoots): string[] {
  const out: string[] = [];
  if (roots.resourcesPath) {
    out.push(join(roots.resourcesPath, CLIENT_GUIDE_RESOURCE_DIR, fileName));
  }
  if (roots.appPath) {
    out.push(join(roots.appPath, 'docs', 'guide', 'dist', fileName));
  }
  return out;
}

/** The first candidate that exists on disk (or null, with the paths tried). */
export function findClientGuidePdf(
  fileName: string,
  roots: ClientGuideRoots,
): { path: string | null; tried: string[] } {
  const tried = clientGuideCandidatePaths(fileName, roots);
  for (const candidate of tried) {
    try {
      if (existsSync(candidate)) return { path: candidate, tried };
    } catch {
      /* an unreadable folder is simply not a candidate */
    }
  }
  return { path: null, tried };
}

/**
 * The shop's own language, read from the admin settings (the same 'language'
 * key the app writes when the owner flips the Urdu toggle).
 */
export function currentShopLanguage(): string {
  try {
    // A lazy require: the settings service needs the database, and the menu
    // can be built before it is ready.
    const { getAdminSetting } = require('./services/admin');
    return getAdminSetting('language') || 'en';
  } catch {
    return 'en';
  }
}

/** 'auto' -> the shop's language; an explicit language is taken as given. */
export function resolveGuideLanguage(request: ClientGuideRequest): ClientGuideLanguage {
  if (request === 'en' || request === 'ro' || request === 'bi') return request;
  return guideLanguageForUiLanguage(currentShopLanguage());
}

/**
 * Open the client guide. Returns what happened — it NEVER throws at the owner.
 */
export async function openClientGuide(
  request: ClientGuideRequest = 'auto',
): Promise<ClientGuideOpenResult> {
  const language = resolveGuideLanguage(request);
  const fileName = CLIENT_GUIDE_FILES[language];
  const label = CLIENT_GUIDE_LABELS[language];
  const { path: found, tried } = findClientGuidePdf(fileName, clientGuideRoots());

  if (!found) {
    return clientGuideOpenResult({
      reason: 'missing',
      message:
        `The client guide (${label}) is not installed on this computer. ` +
        `Download it from the Rokar website, or reinstall the app.`,
    });
  }

  let error = '';
  try {
    error = await shell.openPath(found);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  if (error) {
    return clientGuideOpenResult({
      target: found,
      reason: 'open_failed',
      message: `The client guide (${label}) could not be opened: ${error}`,
    });
  }

  return clientGuideOpenResult({
    ok: true,
    opened: 'pdf',
    target: found,
    reason: 'ok',
    message: '',
  });
}

/** The paths that were looked at — used by the test and by the error report. */
export function clientGuideSearchPaths(request: ClientGuideRequest = 'auto'): string[] {
  const language = resolveGuideLanguage(request);
  return clientGuideCandidatePaths(CLIENT_GUIDE_FILES[language], clientGuideRoots());
}
