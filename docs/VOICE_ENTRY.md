# Voice Entry in Counts (test only)

Voice Entry is off by default. To test it, set the Script Property `INVENTORY_TEST_VOICE_ENTRY` to `true` in a separate, non-production Apps Script project. Do not set it in the production project or use another deployment of the same project for testing: deployments of one project share Script Properties.

Choose a counting team, tap **Voice Entry**, then use the phone keyboard's microphone or type a command. Tap **Review draft**; dictation never saves a count on its own.

- Packaging or raw material: “Location LRA-C1-L1, item 164965, 1,500 units, keep location.”
- Next item at the same location: “Item 165421, 1,000 units, change location.”
- Finished goods: “Pickers Blueberry Vodka 750 mL 12-pack, ten cases and five loose bottles, keep location.”

When you include a location, separate it from the product with a comma or the word “item”. Otherwise the current location is used. Ambiguous product names require a choice; an unmatched product, location, or incompatible unit won't replace the current draft. “Keep location” and “change location” highlight the requested option in the existing review; the user still confirms. Scanning mode and camera feedback are unchanged.

Inventory reads the text from the input, does not record audio, and does not store the dictated phrase. Which dictation service handles the audio depends on the device keyboard and its settings.
