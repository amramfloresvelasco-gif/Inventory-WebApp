# Add Counts to Current Session

In **Admin → Session → Import Physical Counts**, choose **Add Counts to Current Session**.

1. Select a UTF-8 CSV (up to 1 MB and 6,000 rows). Use the download template or the original Inventory Log export, not a summary export.
2. Preview. Select an active location for every old/inactive location label. Verify the physical location rather than inferring it from similar labels. Preview again after changing a mapping.
3. Check the line counts and quantities by location and team. Confirm **Add Reviewed Counts** only after reviewing the current session name. Then refresh Reconciliation.

The add uses only the teams in the CSV; a single-team file is allowed. It skips zero item quantities and carries forward actual positive Bottle rows from the old format; legacy multiplier and extra-bottle metadata are not counted a second time. It flags missing loose-bottle rows when the old export indicates extra bottles. Add/clear location declarations separately in Counts.

If the same team and location already have that item in any unit, or are marked Empty/No Count, resolve the conflict and preview again. The same item counted by the *other* team is allowed. A changed CSV, catalog, session, mapping, or target count invalidates a preview. The app appends under the count writer lock, keeps other counts and WS snapshots untouched, and reads back the saved batch. Re-uploading the same counts in the same session reports that they were already imported. If a write cannot be verified, re-preview the same file before attempting any other upload. A partial or modified batch blocks automatic retry.

This is separate from **Replay Both Teams into an Empty Session**, which still blocks sessions with existing counts. This feature is not the December-only repair script.
