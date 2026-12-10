# apps/web
Next.js web app: the public website (`app/(site)`), the signed-in tenant app (`app/app`), the platform console (`app/console`) and customer-facing pages (forms, landing pages, events, portal).

## SEO
All brand and address settings for search live in `lib/seo.ts` (`SITE`). Set these before going live:

| Variable | What it does |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Public website address, e.g. `https://www.example.com`. Used for canonical links, the sitemap, robots.txt, Open Graph and schema. |
| `NEXT_PUBLIC_SITE_NAME` | Brand name shown in titles, share cards and schema (default `UBOS`). |
| `NEXT_PUBLIC_SOCIAL_LINKS` | Optional, comma separated profile URLs for the Organization schema. |
| `NEXT_PUBLIC_TWITTER_HANDLE` | Optional `@handle` for Twitter/X cards. |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | Optional Google Search Console verification code. |

- `app/robots.ts` and `app/sitemap.ts` serve `/robots.txt` and `/sitemap.xml`.
- Public pages use `pageMeta()` for title, description, keywords, canonical, Open Graph and Twitter tags, plus JSON-LD (Organization, WebSite, SoftwareApplication, FAQPage, BreadcrumbList, WebPage).
- The signed-in app, console, print views and private links have tab titles but are `noindex` and disallowed in robots.txt. A new page under `app/app/<name>/` gets its title from a small `layout.tsx` using `appTitle('Name')`.
- `app/(site)/opengraph-image.tsx` draws the share image from the brand name at build time.
