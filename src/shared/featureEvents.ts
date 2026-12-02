/**
 * The window event the Admin feature-toggle panel fires after a toggle, so
 * the SIDEBAR can follow the switch at once.
 *
 * The Admin panel promises "changes take effect immediately", but the app
 * reads the feature flags once per session (on sign-in). Without this event
 * a module the owner had just switched on would only appear in the menu
 * after the next sign-in — and a module switched off would stay open.
 *
 * The name lives here so the panel and the app shell can never drift apart.
 */
export const FEATURE_TOGGLED_EVENT = 'rokar:feature-toggled';

/** The payload of {@link FEATURE_TOGGLED_EVENT}: the feature's name. */
export interface FeatureToggledDetail {
  name: string;
}
