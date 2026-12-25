# YouTube Ad-Free — TizenBrew module

A clean-room [TizenBrew](https://github.com/reisxd/TizenBrew) **site-mod** module that makes the
YouTube TV app (`youtube.com/tv`, the "leanback" UI used on Samsung Tizen TVs) ad-free, and shows an
on-screen status overlay so you can confirm it is working.

This is an original implementation. It is **not** a fork or copy of any other project.

## Install on the TV

1. On your Samsung Tizen TV, open **TizenBrew → Module Manager → Add GitHub module**.
2. Enter this module string:

   ```
   Boredphilosopher96/tizen-youtube-adfree
   ```

3. Launch the module. TizenBrew opens `https://www.youtube.com/tv` with the script injected.

## What it does

Two layers, each guarded so one failing never breaks the other:

1. **Network layer (primary).** Intercepts the InnerTube `/youtubei/v1/player` and `/next` responses
   (via `fetch` and `XMLHttpRequest`) and strips ad data (`adPlacements`, `adSlots`, `playerAds`,
   `adBreakHeartbeatParams`, …) before the app sees it, so ads are never scheduled.
2. **DOM / player layer (safety net).** For anything that slips through: auto-clicks Skip buttons,
   seeks an ad `<video>` to its end, mutes it and raises `playbackRate`, and hides banner/overlay ad DOM.
   Driven by a `MutationObserver` plus a 300 ms interval.

## Status overlay

Toggle with the **GREEN** remote button (also `g` on a keyboard for desktop testing). It is shown
automatically for ~10 s on load, then hides. It displays:

- Module name + version and a `[LOADED]` marker
- Current page URL
- Whether a `<video>` element is present
- Playback state: playing/paused, rate, muted, current time / duration
- Count of ads stopped (with the network-strip subtotal)
- The last internal log line

## Files

- `package.json` — TizenBrew `mods` manifest (`packageType: "mods"`, `websiteURL`, `main`, `keys`,
  `evaluateScriptOnDocumentStart`).
- `userScript.js` — the single injected script (ES2017-safe, no build step, no dependencies).

## Risks / caveats

- **Selector drift.** YouTube changes its leanback DOM and InnerTube schema without notice; selectors
  and ad-key names may need updating over time. Everything is wrapped in `try/catch` so a change
  degrades gracefully rather than crashing.
- The network layer depends on YouTube using `fetch`/XHR JSON for ad scheduling; a future server-side
  change could require a different approach.

## License

MIT.
