# Nostrix website: source notes

This `_build` folder holds the source that generates the pages. GitHub Pages does not publish folders that start with `_`, so nothing here appears on nostrix.ae.

## Preview on this Mac

```bash
cd /Users/mac/Documents/GitHub/Nostrix && python3 -m http.server 8093 --bind 127.0.0.1
```

Open http://localhost:8093/. Pages use root paths, so open them through the server, not as files.

## Edit and rebuild

Change the text or prices, then run:

```bash
cd /Users/mac/Documents/GitHub/Nostrix && python3 _build/build.py
```

- Home page text: `_build/pages.py`
- Pricing, portfolio, review, legal pages: `_build/pages_more.py`
- Service pages (`/services/…`): `_build/services.py`
- `llms.txt` for AI assistants: `_build/llms.py`
- Packages and prices: `_build/data/pricing.json`
- Portfolio items: `_build/data/portfolio.json`
- Arabic text: `_build/ar_new.py` (the build lists any text with no Arabic)

Styles and scripts in `assets/` are edited directly; they are not generated.

## Google services

All of these are set in `site-config.js`, with the same values the previous site used.

| Service | Used for |
| --- | --- |
| Reviews Google Sheet (Apps Script) | Home page shows approved reviews; `/review/` submits new ones |
| Leads Google Sheet (Apps Script) | "Submit brief" on the home page |
| Google Analytics 4 | Runs only after a visitor accepts; off on localhost |
| Google Drive | Video previews in the portfolio viewer |
| Google Maps | Office address link |

## Search: service pages and llms.txt

Each service has its own page aimed at one common search, chosen from Google Trends for the UAE (December 2026): "photographer" is by far the largest; "videographer", "product photography", "event photographer dubai" and "corporate videographer" follow or are rising.

| Page | Aimed at |
| --- | --- |
| `/services/photography/` | photographer in Ras Al Khaimah; product, car, real estate, fashion photography |
| `/services/event-coverage/` | event photographer / videographer; pop-up, corporate, launch and wedding coverage |
| `/services/videography/` | videographer in Ras Al Khaimah; Reels, promo and event videos |
| `/services/social-media/` | social media management |
| `/services/branding/` | logo and brand identity design |

Every page uses only facts and prices from the pricing data, and carries business, service, FAQ and breadcrumb structured data. To add a page, add an entry to `SERVICES` in `services.py`, add its Arabic to `ar_new.py`, and rebuild; the sitemap, footer links and `llms.txt` follow.

`llms.txt` is a plain-text summary for AI assistants (llmstxt.org format). It is generated from the same data, so it never shows old prices. It is not linked from the site, and `_headers` marks it `noindex` so Google shows the real pages instead of the text file. Google has said it does not use llms.txt for ranking; it is there for AI tools that read it.

## Instagram and TikTok

The "Latest posts" section uses the official profile embeds. Handles are in `site-config.js` under `NOSTRIX_SOCIAL`. The accounts must stay public.

## Backup of the previous website

The site as it was before this rebuild is kept in three places:

- Git tag `original-site-2026-11-10` and branch `backup/original-site-2026-11-10` (commit `115f4a0`).
- `/Users/mac/Documents/GitHub/Nostrix-backups/nostrix-original-live-site-2026-11-10.zip`
- The repo history itself: every earlier commit is still there.

To put the previous website back:

```bash
cd /Users/mac/Documents/GitHub/Nostrix && git revert --no-edit HEAD
```

Then push. That adds a new commit that restores the old files; nothing is lost either way.
