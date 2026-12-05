// display-main — the web entry for the Customer Display page.
// It installs `window.api` (via the bridge) and then mounts a dedicated
// customer display component that polls the shop's DO for real-time updates.
import './bridge';
import './display/DisplayApp';