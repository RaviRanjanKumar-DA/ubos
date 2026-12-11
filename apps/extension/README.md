# UBOS browser extension (6.10)

Chrome / Edge (Manifest V3) side panel: looks up the person on the open LinkedIn profile, Gmail email or WhatsApp
Web chat among the leads you can see in UBOS, shows their record, and saves a lead, note or follow-up.

- Plain JavaScript, no build step and no packages. `node scripts/build-extension.mjs` packs it into
  `apps/web/public/downloads/ubos-extension.zip` (done automatically before `next build`).
- Install: UBOS → Browser extension → download, unzip, `chrome://extensions` → Developer mode → Load unpacked.
- Sign-in: OAuth 2.1 + PKCE against the UBOS API (same server as AI assistants), through `chrome.identity`
  (redirect `https://<extension-id>.chromiumapp.org/`). The token is bound to `<api>/ext/<org>` and works only on
  `ext/v1/<org>/*`; it never works on the AI assistant (MCP) address and the reverse.
- Pages are read only while the side panel is open, only on the three sites, with `extractors.js` (read-only).
  Everything shown comes out through `textContent`, never as HTML.
- `EXTENSION_IDS` (API env, optional): comma-separated extension ids allowed to call the API; empty = any extension.
- Firefox: not yet (it has no side panel API); Safari: not planned.
