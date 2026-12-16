# muselabs.app: rules for agents

This repo is the Muse Labs website. `site/` is deployed as-is to the Cloudflare Pages project `muselabs` (muselabs.app) by `.github/workflows/deploy.yml`: pull requests get a preview link, a merge to `main` goes live. There's no build step.

- **Change the site through pull requests** (drafts), so Jason sees the preview link before it's live. Never push site changes straight to `main`.
- **Never break an address in `scripts/urls.txt`.** The App Store links to Poof's and Muse Penguin's privacy pages, and AdMob reads `app-ads.txt` for Muse Shelf. Moving a page means adding a redirect in `site/_redirects` and updating `urls.txt`.
- Pages are plain HTML and CSS. The homepage uses `site/assets/home.css` (its fonts are in `assets/fonts/`, its pictures in `assets/shelf/`, `assets/penguin/` and `assets/work/`); the other pages share `site/assets/style.css`. `labs.css` is the old homepage's style, kept so its address still works. Keep the house style: the site's own colors and fonts, short plain copy.
- A new page goes in `sitemap.xml` too, unless it's meant to stay unlisted (like `/frogquest/`).
- Never put secrets in the repo. The deploy key lives only in the repository secrets.
- **Muse Feed's keys are for the live site only.** `scripts/feed-keys.sh` sends the `FEED_*` keys to Cloudflare's production side on a push to main and clears them from previews (a preview runs its pull request's own code). Never hand a `FEED_*` secret to a step a pull request can run, and keep every action in `deploy.yml` pinned to a full commit.
- `site/feed/` is **Muse Feed**, Moo's private feed: unlisted (keep it out of `sitemap.xml`), behind a GitHub sign-in. Its API is Pages Functions (`functions/feed/api/` → `feed-api/`, tests: `node --test feed-api/test/*.test.mjs`, run by every deploy). Its data stays in his private vault; never copy anything from it into this public repo, and use sample data in PR pictures. README › Muse Feed has its keys.
- **Muse Feed's scripts and style get a version when they deploy.** muselabs.app's Cloudflare settings give every `.js`, `.css` and `.png` a 4-hour browser cache and replace the `Cache-Control` a `_headers` rule asks for, so a header can't make them fresh. `scripts/stamp-feed.mjs` (a step in `deploy.yml`) writes `?v=<hash>` on each of them in the page it uploads; git keeps the plain page. Load a new script or style from `site/feed/index.html` as `src="/feed/name.js"` or `href="/feed/name.css"` (anything else stops the deploy), and add it to the lists at the top of `site/feed/sw.js`. Never fix stale files with a `Cache-Control` rule: it does nothing on muselabs.app (README › Muse Feed › Opening and new versions).
- **The Stream's sites are the fixed list in `feed-api/stream.js`.** The API fetches only those (the page names a topic, never an address), caps each one (size and time), and passes on plain text and https links only. Keep each topic to a handful of feeds (one call reads one topic, inside Cloudflare's per-request limits), and before adding one, check that it really reads (`parseFeed` on its text gives stories with dates).
- **Liquid, never pops** (Moo, Nov 24: "buttery smooth sleek liquid everything always"): nothing on a page appears, disappears or jumps without motion. Load with the last content or shimmering placeholders, never an empty "loading" box; morph between states (View Transitions where the browser has them, so moved things glide); sheets, dialogs and toasts spring in and ease out; buttons press with a small scale. Keep it quick (about 200 to 450 ms), eased, smooth on a phone, and always honor reduced motion.


## Learning is binding here

The canonical law lives in the muse-os vault, `For any AI.md`: "Improve the system itself" and "Test, track, improve" (Dec 16, 2026, binding). This section is a mirror and a pointer, never an independent copy. If this section and the vault ever disagree, the vault wins and the fix is to update this mirror. In this repo, the law means:

- **Check before you repeat.** Before starting work, scan this repo's docs, issues, and PR history for the known mistakes on this surface. Do not repeat them.
- **User-facing changes are experiments.** Name the variants and the verdict date up front, and write the verdict back into this repo (or its vault registry) when it lands.
- **Log friction where it happens.** Waste, defects, and stalls get a one-line note where they occur (the log, the PR, the issue), never carried silently.
- **Tier the models.** Volume work goes to the cheapest capable tier, including the muse-pro local tier; frontier models are for judgment and final output.
- **Update the brief in the same pass.** When a lesson changes how this repo's work should be done, edit this doc or the repo's brief before you finish. Repo-local lessons bind this repo until they are upstreamed into the vault; once filed in the vault, a lesson binds every agent.
