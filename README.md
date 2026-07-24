# Solaire Online Demo Auditor v2

Updated network-backed version.

- Expected published games: **3,391**
- Captures the response bodies of the real Load More XHR/fetch requests using the Chromium debugger API.
- Combines API-response games with rendered-page links.
- Raises Load More retry limits and waits longer for slow responses.
- Deduplicates normalized individual-game URLs.
- Blocks demo testing unless the unique inventory exactly matches the expected published total.
- Exports `solaire_online_inventory.csv` and `solaire_online_inventory_diagnostics.json`.
- Exports confirmed demo errors and the full demo audit as before.

## Install

1. Extract the ZIP.
2. Open the browser extension page and enable Developer mode.
3. Select **Load unpacked** and choose this extracted folder.
4. Give the extension **On all sites** access.
5. Open the auditor and start it.

A browser message saying the extension started debugging the browser is expected during inventory collection. The permission is used to read Load More network response bodies.

Testing 3,391 games can take many hours. Keep the auditor tab open.


## Version 2.1 fix

This build no longer assumes debugger protocol `0.1`. It automatically tries
`1.3`, `1.2`, `1.1`, `1.0`, then `0.1`, which fixes the Brave error:

`Requested protocol version is not supported: 0.1`

After replacing the old extension, use **Reload** on the browser extensions page
or remove the old folder and load this v2.1 folder.


## Version 2.2: near-complete inventories

A small inventory difference no longer automatically stops the demo audit.

The dashboard now has an **Allowed inventory difference** setting. It defaults
to **10 games**.

Examples for Solaire Online:

- 3,391 collected: `Complete`; continue.
- 3,388 collected: `Near complete`; continue with a warning.
- More than 10 games away from 3,391: stop before demo testing,
  unless the allowed difference is increased.

The diagnostics JSON records:

- allowed inventory difference
- actual inventory difference
- whether the inventory was accepted for demo testing
