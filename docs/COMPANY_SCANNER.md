# Company-hosted Inventory scanner

Inventory defaults to local Photo scan with no external tab. The old personal site is never a fallback. Counts and My Entries retain manual input and Photo scan when live scanning is off; this does not change the employee access gate.

## Quick setup: Cloudflare Pages

Use a work-owned Cloudflare account and Direct Upload with the five scanner assets at the root of a ZIP or folder. No GitHub connection or custom DNS is required. Use the exact production project hostname shown after deployment, such as `bmd-inventory-scan.pages.dev`, not a preview address. Inspect the deployed files before enabling.

Set `INVENTORY_LIVE_SCANNER_HOST` to that bare production hostname. The app accepts scanner messages only from the configured HTTPS origin, the scanner window it opened, and the matching request. Other Pages projects aren't trusted. The static scanner is public; the Google app's existing sign-in and Counts checks still control all Inventory access and saves.

## Alternate setup: company HTTPS hostname

1. Have IT approve a dedicated HTTPS subdomain directly under `bsbco.com` (for example, `scan.bsbco.com`). Use company-controlled hosting and DNS. The subdomain root must serve the scanner without cross-origin redirects.
2. From the repository root, run `node scripts/build-company-scanner.js company-scanner-dist` with a new output directory. Host only the generated files at the subdomain root. The bundle contains static scanner assets and the vendored decoder, not the Inventory database or credentials.
3. Verify HTTPS and asset availability. Hosting must preserve the scanner's connection to the tab that opened it; do not use a Cross-Origin-Opener-Policy that severs this connection. Keep the existing content security policy and no-referrer settings.
4. In the Inventory Apps Script Project Settings, set `INVENTORY_LIVE_SCANNER_HOST` to the approved bare hostname (for example, `scan.bsbco.com`, not a URL). Reload Counts. A missing or invalid setting leaves Photo scan in place; remove the property to turn live scanning off again.
5. Before resuming the pilot, check iPhone Safari and Android: scan location, then product without closing the camera in between; confirm save-and-stay and save-and-change; verify My Entries scanning and that no personal address appears. Start with a dedicated test session. Counts still validates barcodes and saves under the signed-in user's authorization.

### Scan feedback

Re-upload a fresh ZIP to the existing project after scanner changes. An accepted barcode gives a short tone and, where the browser allows it, a vibration. There is no separate feedback button. A successful location scan keeps the camera open and flashes a visual cue even if the browser blocks sound or vibration. Test both location and product on the actual devices; vibration is not available in iPhone Safari. No feedback is triggered by a rejected or unauthenticated result.

### Uneven lighting

The original frame is decoded first. If that fails, the scanner estimates local paper brightness along each row and attempts a contrast-corrected 1D decode. Camera frames remain local, there is no torch control or photo upload, and the existing two-frame confirmation, orientation sweep, red rejection frame, and authenticated Counts validation remain intact. Regression tests: `node tests/live-camera-scanner.test.js`, `node tests/scanner-orientation.test.js`, and `node tests/scanner-shadow.test.js`.
