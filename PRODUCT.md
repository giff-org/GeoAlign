# GeoAlign

<!-- impeccable:product-schema 1 -->

## Platform

Manifest V3 browser extension. This modernized fork of [Location-Guard-V3](https://github.com/mrfanii/Location-Guard-V3) starts its own release line at 1.0.0.

Thanks to Milad Fani for maintaining Location-Guard-V3, and to Kostas Chatzikokolakis and the original [Location Guard](https://github.com/chatziko/location-guard) contributors.

## Users

Privacy-conscious browser users, developers, and proxy/VPN users who visit location-aware websites and need predictable control over what geographic coordinates each site receives—without breaking trusted personal or local-service sites that genuinely require their real location or a specific regional coordinate.

## Product Purpose

After a proxy or VPN change, users can look up the approximate location of the public IP seen by a selected provider, review the coordinates and apply them to one website or the global default. A change of network does not trigger a lookup. Users can save IP-derived coordinates as named location profiles. Selecting a saved card uses local coordinates without contacting the IP provider.

## Positioning

The toolbar offers quick per-site and global switching. The workspace combines location cards, offline coordinate entry, site rules, backups and a global self-test. The extension controls the browser Geolocation API (`getCurrentPosition` and `watchPosition`). It does not change the network route or hide the public IP.

## Operating Context

- Used mid-browsing from the browser toolbar popup (`popup.html`) while viewing an active website or an empty/internal tab, and configured in a full-tab extension workspace (`options.html`).
- Frequently paired with proxy/VPN node switching, where users align browser geolocation with their current exit IP or assign distinct location cards and real-location whitelists to specific domains.
- Changes apply immediately to subsequent `navigator.geolocation` calls, while pages that already queried location on initial load require re-triggering geolocation or refreshing the tab.

## Requests, cache and IP profiles

- The workspace shows up to 50 recent requests in local session storage. It excludes self-tests, private browsing, URL paths and native coordinates. Request history and cached positions are omitted from backups.
- Low, medium and high share positions within each level. Users can inspect the remaining time, clear a single level or clear all levels.
- IP profiles retain the provider, region and last lookup time. Confirming a refresh queries the current exit through the original provider and updates bound sites. Failed requests leave the saved position unchanged.

## Capabilities and Constraints

- **Manifest V3 extension architecture:** Service worker background (`js/background.js`, `js/background/main.js`), MAIN-world geolocation hook (`js/content/main-world.js`), and ISOLATED-world RPC bridge (`js/content/content.js`). No remote code execution; all scripts and UI assets must ship inside the extension package.
- **Unified surfaces:** Two primary user-facing surfaces—Toolbar Popup (`popup.html`) and Unified Workspace (`options.html`), consolidating active mode control, saved location cards, manual coordinate entry, live geolocation self-test (formerly `demo.html`), per-domain rules/whitelist management, settings, and concise documentation (formerly `faq.html`). Legacy `demo.html` and `faq.html` entry points redirect cleanly into the workspace.
- **Per-site profile granularity:** Websites default to the global configuration unless overridden in per-domain rules, which can bind a domain to a real-location whitelist, a specific saved fixed-location card, or a specific noise level (`low`, `medium`, `high`).
- **Storage & backward compatibility:** Must preserve and smoothly migrate existing `chrome.storage.local` data (`global` key: `defaultLevel`, `domainLevel`, `fixedPos`, `savedFixedPositions`, `levels`, `fixedPosNoAPI`, `updateAccuracy`, `paused`, `language`, `lastIpLookup`) and support JSON configuration import/export.
- **Localization:** Full bilingual support for English (`en`) and Simplified Chinese (`zh_CN`) with `auto` browser-language detection and offline dictionary fallback.
- **Privacy & zero telemetry:** No telemetry or background tracking. Only an explicit exit IP lookup or confirmed IP card refresh contacts the selected provider (ipwho.is, GeoJS or IPinfo) over HTTPS. The extension requests no map tiles or third-party address geocoding.
- **Modern UI stack:** Remove legacy jQuery, jQuery Migrate, jQuery Mobile, sGlide, and Intro.js completely in favor of a modern component architecture (`shadcn/ui` aesthetic and primitives) with numeric coordinates, protection radii and 90% error radii.

## Brand Commitments

- **Extension name:** GeoAlign
- **Visual constraint:** Modern, clean **Light theme only** (no dark mode).
- **Existing iconography:** Pin badge icons (`images/pin_*.png`, `images/pin_disabled_*.png`) reflecting active protection vs. paused/real-location state in the browser toolbar.

## Evidence on Hand

- Geolocation interception & Planar Laplace math implementation in `js/common.js`, `js/content/main-world.js`, and `js/content/content.js`.
- Serialized storage mutation queue and bookmark/RPC handlers in `js/background/main.js`.
- Multi-provider exit-IP lookup module in `js/ip-lookup.js` and bilingual dictionaries in `_locales/en/messages.json`, `_locales/zh_CN/messages.json`, and `js/i18n.js`.
- Node-based tests in `tests/*.cjs` and Chromium integration tests in `tests/browser.mjs`.

## Product Principles

1. **Selecting is activating:** Clicking a mode, noise level, or saved location card immediately activates it—never separate parameter editing from mode activation across disconnected pages.
2. **Unambiguous live truth:** Always display the exact effective output (active location card/coordinates, noise radius, or unprotected real location) and whether it comes from the global setting or a per-site rule, paired with one-click self-testing and tab refresh prompts.
3. **First-class per-site rules and whitelists:** Make it effortless to keep trusted personal sites on a real-location whitelist or bind distinct websites to different saved location cards, with a central table to inspect and manage every site rule.
4. **Local-first privacy transparency:** Never make silent external requests; clearly label which provider receives an explicit IP lookup or confirmed refresh.
