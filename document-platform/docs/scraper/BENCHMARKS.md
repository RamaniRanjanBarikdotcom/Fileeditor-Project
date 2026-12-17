# Scraper extraction benchmark

How the static extraction engines (Phase 02) are measured, and what the
numbers do and do not show.

## What is measured

The benchmark runs every page in `packages/scraper-engines/test/fixtures/pages/`
through the real planner, pipeline and both extraction engines (`html-dom`,
`structured-data`). An in-memory acquisition engine supplies each page; nothing
is fetched. Each result is compared with hand-written expectations in
`packages/scraper-engines/test/fixtures/gold.json`.

Run it:

```sh
corepack pnpm --filter @docconv/scraper-engines build
corepack pnpm --filter @docconv/scraper-engines benchmark   # prints the metrics and per-page problems
corepack pnpm --filter @docconv/scraper-engines test        # benchmark.test.cjs fails on any problem
```

## Gold dataset

12 local pages, written for this benchmark, with no real company data:

| Page | What it exercises |
|---|---|
| `product-jsonld.html` | JSON-LD `@graph` with `@id` references, offer, rating, review, unordered breadcrumb, Open Graph |
| `product-microdata.html` | Microdata product with nested brand, offer and rating |
| `product-rdfa.html` | RDFa Lite product and offer |
| `product-group-variants.html` | ProductGroup with two variants, one offer whose SKU contradicts its variant, a malformed JSON-LD block |
| `article-news.html` | NewsArticle with two authors; main-content scoring against navigation, sidebar and footer |
| `article-paywall.html` | `isAccessibleForFree: false` with a `cssSelector` part and a paywalled `articleBody` |
| `blog-posting.html` | BlogPosting; comments excluded from the main text |
| `faq-event-business.html` | Restaurant (LocalBusiness) with address and geo, FAQPage with HTML answers, MusicEvent with an offer |
| `listing-cards.html` | ItemList, repeated cards read with a record selector, lazy images, `srcset`, `<picture>`, a formula-like price |
| `tables-forms.html` | Row and column spans, generated headers, a layout table, forms with hidden and filled values |
| `conflicting-metadata.html` | Title and canonical URL that disagree between `<title>`, Open Graph and `<link rel=canonical>` |
| `app-shell.html` | Client-rendered shell with `__NEXT_DATA__` that contains a session token |

## Metrics

Formulas follow MASTER_PLAN.md §27.

| Metric | Definition |
|---|---|
| Field precision | correct accepted values / accepted values. A value counts as correct only when its status is `observed` and it equals the expected value exactly, after whitespace normalisation. |
| Field recall | correct values / expected values |
| Record recall | expected records matched (by group and a key field) / expected records |
| False records | records in groups the page must not produce (for example a product inferred from a listing page) |
| Status accuracy | expected `conflict` states found (variant SKU mismatch, conflicting title and canonical URL) |
| Text checks | phrases that must appear in, or be absent from, the article text; paywalled phrases must be absent from the whole result |
| Rendering accuracy | the static-rendering assessment for pages with an expected assessment |
| Evidence coverage | non-missing values whose evidence names the artifact, its content hash and a locator |

## Results (2026-12-17, final Phase 02 build)

| Metric | Value |
|---|---|
| Field precision | 1.00 (124 / 124) |
| Field recall | 1.00 (124 / 124) |
| Record recall | 1.00 (32 / 32) |
| False records | 0 |
| Status accuracy | 1.00 (3 / 3) |
| Text checks | 1.00 (9 / 9) |
| Rendering accuracy | 1.00 (1 / 1) |
| Evidence coverage | 1.00 (303 / 303 values) |
| Time per page | 12–16 ms (mean of 20 runs per page, both engines with field discovery, Node 22 on an Apple-silicon Mac) |

The test suite also checks limits on a 3,000-card page, which finished within
its bounds (500 records, 300 links, 200 images, at most 100 suggested fields)
well inside the 15-second test limit.

## Main-content detection

`packages/scraper-engines/src/html/article.ts` finds the article body of a page
from its static HTML. It follows the ideas of Mozilla Readability but is a
separate, smaller implementation that runs on the parsed tree and changes
nothing in it.

**Method**

1. Sections a publisher marks as restricted are removed first: schema.org
   `isAccessibleForFree: false` parts named by a simple `hasPart.cssSelector`,
   and elements whose class or id says paywall, premium-content, subscriber-only
   or metered.
2. Every `p`, `pre`, `td` and `blockquote` with at least 25 characters is a
   candidate paragraph, unless it is hidden or inside `nav`, `header`, `footer`,
   `aside`, `form`, `script`, `template` (and similar) or an ARIA navigation,
   banner, contentinfo or complementary region.
3. A paragraph scores 1 point per comma-separated part (Latin, Arabic and CJK
   commas) plus 1 point per 100 characters, at most 3.
4. The score is added in full to the paragraph's parent and in half to its
   grandparent. Each container starts from a class and id weight: +25 for words
   such as article, content, entry, main, post, story; -25 for byline, meta,
   caption, tags, tool; -50 for comment, sidebar, nav, menu, share, related,
   promo, cookie, newsletter, pagination and similar, unless a positive word is
   also present.
5. Each container's score is multiplied by (1 - link density), the share of its
   text that sits inside links.
6. The highest score wins, with ties going to the earlier element. Below 5 points,
   or when the chosen text is shorter than 140 characters, there is no article.
   If the winner is inside the page's only `<article>` or `<main>`, that element
   becomes the boundary.
7. The text is made of the outermost block elements, one paragraph per block.
   The h1 and blocks marked as byline, author, date or meta are left out,
   because they are reported as their own fields.

The method is deterministic: the same HTML always gives the same choice. It uses
no network access, scripts, layout or rendering.

**Structures it handles** (each is a gold page or an engine test): a news
article with navigation, share links, related links and a comment section; a
blog post with an author block and tags; an article marked as partly
restricted, where the restricted part is left out and a `CONTENT_RESTRICTED`
warning is given; product, listing, table, FAQ and app-shell pages, where no
article is reported.

**Where it fails or is not tested**

- Content that only exists after scripts run (app shells, client-side
  rendering). It is reported as needing rendering, not extracted.
- Pages made of many short blocks with no long paragraphs, such as some
  documentation, forums and Q&A pages. They can score below the threshold, or
  the wrong block can win.
- Article text split across several unrelated containers: only one container is
  chosen.
- Class names in other languages, or meaningless generated class names. The
  weights only know English words; without them, scoring relies on text and
  link density alone.
- Long captions, pull quotes or comments marked up with neutral classes can be
  included.
- Right-to-left and CJK pages are only covered by the comma rule; no gold page
  tests them.

**Results.** On the 12-page set, the article text checks pass (included
sentences present, navigation, comments, byline and restricted text absent; see
Results). That shows the cases above behave as written. It is not a measured
accuracy on real sites.

**How it differs from Readability.** Readability clones and rewrites a full
DOM, retries with looser rules when too little text is found, joins sibling
blocks that score well into the result, cleans the result (removing forms,
small tables and suspicious images) and has much longer word lists. This
implementation does none of these. It chooses one container without changing
the tree and reports the chosen element's CSS path as evidence. It scores
`td` cells and stops at a fixed threshold instead of retrying. Its output has
fewer abilities and is easier to check. Using Readability itself would mean a
new dependency and a DOM implementation (jsdom or linkedom), neither of which
is in the lockfile; SD-030 records that choice.

## What these numbers do not show

- **They are not a measure of real-world accuracy.** The gold pages and the
  engines were written together during Phase 02. Several engine changes (the
  single-product heuristic, article text cleanup, rejecting formula-like
  numbers) were made after looking at the engines' output on these pages, and
  one scoring rule (where article-text exclusions apply) was corrected after a
  first run. Perfect scores mean these fixtures are handled
  as specified. They say nothing about how often the engines are right on
  arbitrary websites.
- The set is small (12 pages) and English-heavy (one French page; locale number
  parsing is covered by unit tests rather than the gold set).
- Every page is static HTML. Pages that need JavaScript are only *detected*
  (the app-shell page); extracting them is Phase 03.
- Structured data is scored as the publisher states it. A correct score means
  the engine reported the publisher's claim faithfully, not that the claim is
  true.

## Browser acquisition (Phase 03, 2026-12-17)

`apps/worker/test/bench/scraper-browser-benchmark.cjs [playwright|puppeteer] [runs]`
runs the real planner and pipeline (HTTP engine, browser engine, both
extractors) over 10 local fixtures with known values: 5 pages that build their
content in JavaScript (a timer, a fetched JSON response, an external script, a
900 ms delay, a price in an open shadow root) and 5 static pages. Each page has
two required fields (name, price); a value counts only when it is observed and
exactly equal to the known one. Everything goes through a synthetic egress; the
browser never touches the network. 3 runs per mode, Node 22 and Chromium
160.0.8195.44 on an Apple-silicon Mac, both providers in one process each.

| Provider | Mode | Correct values | Renders per pass (10 pages) | Median, dynamic pages | Median, static pages |
|---|---|---|---|---|---|
| Playwright | static | 33 / 60 (55%) | 0 | 13 ms | 14 ms |
| Playwright | automatic | 60 / 60 (100%) | 5 | 899 ms | 13 ms |
| Playwright | browser | 60 / 60 (100%) | 10 | 885 ms | 879 ms |
| Puppeteer | static | 33 / 60 (55%) | 0 | 13 ms | 13 ms |
| Puppeteer | automatic | 60 / 60 (100%) | 5 | 1,042 ms | 13 ms |
| Puppeteer | browser | 60 / 60 (100%) | 10 | 1,022 ms | 867 ms |

Rerun on the final Phase 03 code (after the security review: popup blocker,
navigation scope, stored static copies). The first run of the phase gave the
same correct counts and render counts, with medians within 3% of these. The
static extraction benchmark above was rerun on the same code: 124 / 124
values, 303 / 303 with evidence, all 12 pages passing, unchanged.

What it shows: automatic mode starts the browser only for the five pages that
need it and keeps static pages at static speed; static mode misses every value
a script writes (the 3 it finds on dynamic pages are the shadow-root page's
name, which is in the HTML); a render costs roughly 0.9–1 s here, most of it
the readiness check waiting for the page to settle.

What it does not show: these fixtures and the routing rules were written in
the same phase, so 100% means the fixtures behave as designed, not that real
sites will. Timings are a warm local browser with no real network; a real
page adds its own network time inside the egress. No CAPTCHA, login or
anti-bot page is in the set (they stop as restricted by design, SD-041).

## Extending the set

Add a page under `fixtures/pages/`, add its expectations to `gold.json`, and run
the benchmark. Prefer pages written **before** the engine change they test, and
keep a held-out group that is not used while tuning. A page from a real site
must be reduced to synthetic content first.

**Required before accuracy is claimed** (Phase 05, ROADMAP): a second set of
pages written independently of the engine authors, and kept unseen until it is
scored. Report results on that set separately from this development set, with
the engine version and the date. Until then, no figure here is an accuracy
claim.
