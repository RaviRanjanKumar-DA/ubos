# Integration logos

Automation & Apps → Apps shows each integration's own logo. `apps/web/components/IntegrationIcon.tsx` loads
`apps/web/public/integrations/<catalogue key>.webp`.

**Adding an integration:** add its key to the catalogue (`apps/api/src/modules/integrations.controller.ts`) and a logo
file with the same key. A test (`apps/api/test/integration-logos.test.ts`) fails while a logo is missing.

- 144 x 144 WebP, transparent background, logo touching the edges (the tile adds the space around it).
- Use the brand's own mark, unchanged, from its website, press page or app icon. Prefer the mark over a long wordmark.
- The tile is white in both themes, so use the version made for a light background.

**Where the current files come from:** open icon sets (Iconify `logos`, `thesvg`, `selfhst`; Simple Icons; n8n nodes) and,
for most Indian brands, the brand's own site icon or Play Store app icon. `knowlarity` is redrawn from its small site icon.
`website_api` and `sms_dlt` are plain UBOS symbols, because they are not one company's service.

The logos are trademarks of their owners and are used only to say which service UBOS connects to. Do not use them to
suggest a partnership.
