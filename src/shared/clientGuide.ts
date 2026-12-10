/**
 * The client guide — the three PDFs that ship with the app and with the
 * website.
 *
 * ONE place holds the file names, the labels and the website paths, because
 * three processes need them and they must never drift:
 *
 *   - the MAIN process opens the bundled PDF (desktop),
 *   - the RENDERER asks for it (the F1 link),
 *   - the BROWSER build opens the website copy (there is no file to open).
 *
 * This module is deliberately dependency-free (no node:fs, no electron) so the
 * Worker and the browser bundle can import it too.
 */

export type ClientGuideLanguage = 'en' | 'ro' | 'bi';

/** 'auto' = "use the shop's own language". */
export type ClientGuideRequest = ClientGuideLanguage | 'auto';

/** The PDF file names, exactly as `scripts/guide/build_pdf.cjs` writes them. */
export const CLIENT_GUIDE_FILES: Record<ClientGuideLanguage, string> = {
  en: 'rokar-pos-client-guide-en.pdf',
  ro: 'rokar-pos-client-guide-ro.pdf',
  bi: 'rokar-pos-client-guide-bilingual.pdf',
};

/** The English labels of the three PDFs (the website buttons use these). */
export const CLIENT_GUIDE_LABELS: Record<ClientGuideLanguage, string> = {
  en: 'English',
  ro: 'Roman English',
  bi: 'Bilingual',
};

/** The folder the PDFs are copied into inside the installer (extraResources). */
export const CLIENT_GUIDE_RESOURCE_DIR = 'guide';

/** The public page on the Rokar website that carries the downloads. */
export const CLIENT_GUIDE_SITE_PAGE = 'https://rokarpos.co.uk/client-guide/';

/** The public page on the Rokar website that carries the tutorial videos. */
export const TUTORIAL_VIDEOS_SITE_PAGE = 'https://rokarpos.co.uk/tutorials/';

/** The folder on the website that carries the three PDFs. */
export const CLIENT_GUIDE_SITE_DOWNLOADS = 'https://rokarpos.co.uk/downloads/';

/**
 * The app's UI language -> the guide the shop owner wants.
 *
 * The app's Urdu UI is written in Urdu script, and the Roman English guide is
 * the one that matches it (the shop reads Roman English, not the Nastaliq
 * script). The English UI gets the English guide.
 */
export function guideLanguageForUiLanguage(uiLanguage: string): ClientGuideLanguage {
  return uiLanguage === 'ur' ? 'ro' : 'en';
}

/** The website path of one guide (the browser build has no local file). */
export function clientGuideSiteUrl(language: ClientGuideLanguage): string {
  return `${CLIENT_GUIDE_SITE_DOWNLOADS}${CLIENT_GUIDE_FILES[language]}`;
}

export type ClientGuideOpenReason = 'ok' | 'missing' | 'open_failed' | 'unknown';

export interface ClientGuideOpenResult {
  /** True only when something was actually opened. */
  ok: boolean;
  /** 'pdf' = the bundled PDF, 'web' = the website copy, 'none' = nothing. */
  opened: 'pdf' | 'web' | 'none';
  /** The path or URL that was opened ('' when nothing was). */
  target: string;
  /** Why it failed (or 'ok'). The renderer turns this into its own wording. */
  reason: ClientGuideOpenReason;
  /** A plain-English fallback message for the desktop's message box. */
  message: string;
}

export function clientGuideOpenResult(
  partial: Partial<ClientGuideOpenResult> = {},
): ClientGuideOpenResult {
  return {
    ok: false,
    opened: 'none',
    target: '',
    reason: 'unknown',
    message: '',
    ...partial,
  };
}
