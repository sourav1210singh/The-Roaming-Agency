# CLAUDE.md — The Roaming Agency

Read this before touching anything. It is the condensed version of what the
previous Claude Code session learned building this site.

There is also a **long-form handoff pack** kept OUTSIDE this repo, because this
repo is public and the pack contains client-internal operational detail. Ask
the user for `the-roaming-agency-handoff` (a folder or ZIP) and read its
`README-START-HERE.md` once at the start of your first session. If you do not
have it, this file alone still covers the rules.

---

## 1. What this is

A **luxury entertainment agency website** for **The Roaming Agency** (French
Riviera; Nice + Paris, works worldwide). The client is **Pierre Geslain**.

It is a **plain static site**: hand-written HTML, CSS and vanilla JS.
**No framework, no bundler, no build step, no `package.json`.** What is in the
repo is exactly what ships. Do not introduce a build step.

- **Live:** https://theroamingagency.com (canonical) · preview:
  https://the-roaming-agency.vercel.app
- **Repo:** `sourav1210singh/The-Roaming-Agency`, default branch `main`
- **60 pages:** 30 English + 30 French twins
- The client also runs a **separate, older WordPress site** at
  `brotherockers.com` on Hostinger. That is NOT this repo. See the
  `old-wordpress-site` memory note before touching it.

---

## 2. The five standing rules

These came from the user directly. Breaking them is the main way to get work
rejected.

### 2.1 Commit and push automatically
After a change is **complete and verified** — not mid-task, not on a
question-only turn — commit and push without being asked:

```
git add -u                       # tracked files only, never -A
git commit -m "<what changed, and which checks ran>"
git push origin main
```

`main` is the LIVE client site and Vercel auto-deploys on push, so never push a
half-finished state. `git add -u` matters: the working tree is full of
untracked client `.docx`/`.pdf` source material that must never be committed.

### 2.2 Every new page is TWO pages
English at `/<route>`, French twin at `/fr/<route>` (file in `src/pages/fr/`).
A page without its twin is an unfinished page. Full checklist in §5.

### 2.3 Verify before AND after, with more than one method, and LOOK at it
Capture the baseline *before* you change anything, then re-check *after* with
at least one **different kind** of check — and at least one of them must be
visual. Measurements only confirm what you already thought to check; a
screenshot shows what you did not. Use `.claude/scripts/shot.js` (§4).

> "sahi se karna, koi galti ya assumption se kaam mat karna — test, verify
> karna alag alag tarike se, and visualize karte hue bhi karna like humans do."

### 2.4 Never edit these files with `sed -i`
All HTML and `src/css/style.css` are **CRLF**; everything in `src/js/` is
**LF**; `core.autocrlf` is `true`. `sed -i` from Bash silently converts CRLF to
LF and **git hides it** — `git status` stays clean and `git diff --stat` shows
nothing, because autocrlf normalises both sides. Use a Python applier with
`io.open(..., newline='')` in both directions, or the Edit tool.

To check line endings, **count bytes** — `grep -c $'\r'` and `cat -A` both lie
under msys:
```bash
tot=$(wc -c < "$f"); nocr=$(tr -d '\r' < "$f" | wc -c); lines=$(wc -l < "$f")
# CRs == lines -> all CRLF;  CRs == 0 -> all LF;  anything else -> mixed
```
If `sed -i` already ran: `rm <files> && git checkout -- .`.
`git checkout-index -a -f` does **not** work — it skips files whose stat info
still looks current.

### 2.5 Bump the CSS cache-buster after any CSS edit
Every stylesheet is loaded as `<file>.css?v=N`, currently **v=69 across 262
references in 64 files**. `vercel.json` does send
`Cache-Control: public, max-age=0, must-revalidate` for every path, so a
browser *should* revalidate anyway — but the `?v=` is the project's established
mechanism, it defeats any intermediate cache the revalidation header does not,
and all 262 references are expected to stay in lockstep. Bump it.

```
python .claude/scripts/bump.py          # N -> N+1 across all 64 HTML files
python .claude/scripts/bump.py --dry-run
```
JS files deliberately carry **no** `?v=`.

---

## 3. Layout

```
index.html                 EN homepage (the FR homepage is src/pages/fr/index.html)
vercel.json                64 rewrites + 22 redirects — the clean-URL map
sitemap.xml                all 60 URLs with hreflang alternates
robots.txt
server.js                  tiny local static server with MP4 range support
src/pages/*.html           29 EN pages
src/pages/fr/*.html        30 FR pages
src/css/                   style.css (main) · band-page.css · blog-page.css
                           variables.css · reset.css · scroll-smooth-test.css
src/js/                    main.js · globe-view.js · smart-header.js
                           band-extras.js · testimonials-clamp.js
                           blog-article.js · smooth-scroll.js · scroll-smooth-test.js
src/assets/                images, videos, self-hosted Nohemi woff2 fonts
content/bands.json         band data
demo/                      globe design variants shown to the client
.claude/scripts/           helper scripts (see §4)
.claude/docs/              original client brief, dev doc, video transcript
                           (the long-form handoff pack lives outside the repo
                            — see the top of this file)
```

**Script loading is split:** only `index.html` and `src/pages/fr/index.html`
load `main.js`; the other 58 pages load `band-extras.js`. The one anchor
present on every page is:
```html
  <script src="/src/js/smooth-scroll.js" defer></script>
```
Use it when you need to inject a script site-wide.

**Libraries, all CDN-pinned:** GSAP 3.12.5 + ScrollTrigger, Lenis 1.1.13,
Three.js r128 (injected dynamically by the globe).

**Paths are always absolute** — `/src/css/…`, `/src/js/…`, `/src/assets/…`,
`/the-kingsmen`. Relative `../` paths break, because the browser resolves them
against the *clean* URL, not the file's real location.

---

## 4. Tools you will need

| Script | What it does |
|---|---|
| `.claude/scripts/shot.js` | Headless-Chrome screenshots + page probes. **Your eyes.** |
| `.claude/scripts/bump.py` | CSS `?v=` cache-buster bump, CRLF-safe |
| `.claude/scripts/fr_extract.py` + `fr_build.py` | EN → FR page generation pipeline |
| `.claude/scripts/clean-urls.py`, `seo-titles.py` | URL / title sweeps |

### shot.js — look at the page
The Claude desktop **Browser pane is usually hidden** in these sessions, and a
hidden pane reports a 0×0 window, starves `requestAnimationFrame` (Lenis, GSAP
and the marquee freeze), never fires `resize` or `ResizeObserver`, and makes the
pane's own screenshot action time out. `tabs_select` does not fix it — the whole
pane is hidden, not just the tab. Drive a real headless Chrome instead:

```bash
# start the dev server first:  preview_start {name:"roaming-agency-dev"}  (port 3000)

node .claude/scripts/shot.js --url http://localhost:3000/ --out shots/en.png \
     --w 1440 --h 900 --sel "#worldwide" --wait 3000

node .claude/scripts/shot.js --url http://localhost:3000/ --w 390 --h 844 --mobile \
     --out shots/mobile.png

node .claude/scripts/shot.js --url http://localhost:3000/ --w 1440 \
     --js "document.querySelectorAll('.testimonial-card').length"
```
Then **read the PNG back and judge it with your eyes.** Test both languages and
both ends of the range (390 phone, 1440 desktop).

The local dev server does **not** apply `vercel.json` rewrites, so locally use
`/src/pages/fr/index.html`, not `/fr`.

---

## 5. Adding a page — the full checklist

1. `src/pages/<route>.html` — absolute paths only.
2. `src/pages/fr/<route>.html` — `lang="fr"`, translated copy.
3. **Both** `rewrites` entries in `vercel.json`.
4. **Both** URLs in `sitemap.xml`, with `xhtml:link` alternates.
5. On **both** pages: unique `<title>` (~55–60 chars), unique
   `<meta name="description">` (~150–160), one `<h1>`, `canonical`, the
   `hreflang` trio (`en` / `fr` / `x-default`), `og:` and `twitter:` tags.
6. Cross-link the twins with the `.lang-toggle` anchor. Language switching on
   this site is **page navigation**, not JS — `<a href="/fr/...">`. The
   `initLanguageSwitcher()` in `main.js` looks for `#langToggle` IDs that the
   sub-pages do not have; do not rely on it.
7. Bump `?v=` if you touched CSS, then commit + push.

Title patterns in use: bands `<Band> - Luxury Roaming Band | The Roaming
Agency`; blog `Blog - Luxury Live Music Stories | The Roaming Agency`.

---

## 6. Client-critical, do not regress

- **GMB review links are priority #1.** Each band page carries its own
  `g.page/r/<id>/review` deep link — **10 distinct links carried across 38 live
  pages** (19 EN + 19 FR twins), plus the 4 `demo/` globe variants. The whole
  point of the site is consolidating every
  band's Google reputation under the agency. Never drop or swap one.
- **Scroll animation is a core feature, not polish** — logo morph, nav reveal,
  "Choose Your Band" switching, image zoom + text reveal.
- **The WhatsApp button** (fixed lower-right, `wa.me/33686621282`) stays on
  every page.
- **Bilingual everywhere.**
- **Testimonials must stay SEO-friendly** (real review text in the HTML, not an
  iframe widget).

---

## 7. Known traps

- The Browser pane being hidden (§4) — not a code bug.
- `grep -c $'\r'` and `cat -A` lie about line endings (§2.4).
- `git checkout-index -a -f` silently does nothing; use `rm` + `git checkout`.
- Bash heredocs in this harness break on apostrophes in long prose — use a
  quoted delimiter (`<<'EOF'`) or the Write tool.
- `.footer__links` is the footer column class — **not** `footer__col`.
  `.band-touch__col` is the pillar class — **not** `band-touch__item`.
  Guessing class names produced 60 false test failures once.
- In JS assertions, `(b && !b.hidden)` returns `null`, not `false`, when `b` is
  null — and `null !== false`. Wrap in `!!(...)`.
- `src/assets/` is ~3.3 GB and `.git` is ~856 MB. `du -sh` on them times out;
  `git clone --depth 1` is the fast way to get a working copy.

---

## 8. Open items

Everything still outstanding is **waiting on the client**, not on code. The
live list is in the `notion-text-tab-map` memory note and
`06-STATUS-AND-OPEN-ITEMS.md` in the handoff pack.

One real code gap, not yet fixed: **`og:image` is present on only 2 of 60
pages** (both homepages), while `og:title` and `og:description` are on all 60.
Band pages shared on WhatsApp or LinkedIn therefore show no preview image.
