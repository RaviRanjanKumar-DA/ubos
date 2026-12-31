# Features on the public website

The website (home page, Features page, menus, footer) shows the list in `packages/shared/src/site-features.ts`. Nothing else has to be edited.

**When you add a feature to UBOS**, add it to that list in the same pull request: title, one or two sentences, 2 to 4 points, `pages` (the menu pages it covers) and `added` (the day it was built). It is marked New for 30 days and shown under "New in UBOS" on the home page. A page added to the menu (`nav.ts`) without a website feature fails `site-features.test.ts`.

- `waits` keeps a feature off the website until the owner switches it on, with the reason shown to them. Use it for what customers cannot use yet.
- The owner shows or hides each feature under Platform Console → Website → Features. Stored in `PlatformSetting.siteFeatures`; the website follows within 5 minutes.
- The owner can reword each feature and change the headline, notice, demo link, questions and shown industries under Platform Console → Website (`site-texts.ts`, `PlatformSetting.siteTexts`). Empty = the text in the code.
- Industry pages and the questions that come with UBOS are written in `packages/shared/src/site-content.ts`. When something under `soon` is built, move it to `uses` there and in `docs/roadmap/ROADMAP.md`.
- The company details on the legal pages: Platform Console → Settings → Legal pages (`packages/shared/src/site-legal.ts`).

Checks: `yarn verify:sitefeatures`, unit tests in `packages/shared/src/site-features.test.ts`.
