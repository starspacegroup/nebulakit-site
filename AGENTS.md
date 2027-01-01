# NebulaKit Constraints & Rules

**Canonical source of truth for all AI assistants working on this codebase.**

## Critical Constraints

### 1. Test-Driven Development — Coverage Floor at 95%

**Failure mode:** Code shipped without tests; coverage dropped; defects in critical paths.

**Rule:** Every feature, bug fix, or refactor must include tests first. Coverage must **NEVER** drop below 95% — this is a hard floor.

**When this breaks:**

- Changes reduce coverage below 95% → Add tests until threshold is met. Do not ship without them.
- Forgetting to verify coverage → Run `npm run test:coverage` before finishing any task.
- Skipping critical path tests → Auth, payments, data mutations require 100% coverage.

**Workflow:** See [tests/](tests/) for structure. Tests live alongside source code (`.test.ts` files).

### 2. Database Migrations — Immutable Once Committed

**Failure mode:** Edited applied migration → D1 checksum mismatch → deployment failure.

**Rule:** Never modify a migration file that exists on `main`. Create a new migration instead.

**When this breaks:**

- New schema change needed → Create `migrations/NNNN_description.sql` (next sequence number).
- Migration already exists → Use `ALTER TABLE` in a new migration file, not edits to the original.
- Deployed to production → Contact infrastructure; never retroactively edit applied migrations.

**Reference:** [migrations/README.md](migrations/README.md)

### 3a. Spacing — Scale Only

**Rule:** Every `padding`, `margin`, and `gap` uses a `--spacing-*` token from [src/app.css](src/app.css). No fixed `px` or `rem` lengths.

- `npm run validate:spacing` lists violations; `npm run fix:spacing` snaps them to the nearest token.
- A line that must stay fixed carries `spacing-ok: <reason>` in a comment.
- `tests/unit/spacing-guard.test.ts` fails on any violation. `tests/e2e/spacing.test.ts` renders each static page at 360, 768 and 1280 px and fails on sideways scroll, text at the viewport edge, or overlapping text. Add each new static page to its `ROUTES`.

### 3. CSS Variables — No Hardcoded Colors

**Failure mode:** Hardcoded `#hex`, `rgb()`, or named colors → Breaks theming; accessibility failures.

**Rule:** All colors must use CSS custom properties from [src/app.css](src/app.css) (e.g., `var(--color-primary)`).

**When this breaks:**

- Hardcoded color found → Replace with `var(--color-*)`. Never hardcode.
- New color needed → Add to [src/app.css](src/app.css) with light/dark theme values first.
- Contrast fails → Run `npm run validate-theme-contrast` and adjust theme variables.

**Reference:** [docs/THEME_SYSTEM.md](docs/THEME_SYSTEM.md)

### 4. Scratch Files Go to `.llm-outputs/`

**Failure mode:** Test logs, coverage dumps, debug traces committed to git.

**Rule:** All temporary files go to `.llm-outputs/` (already in `.gitignore`).

**When this breaks:**

- Temp file created → Move to `.llm-outputs/` before committing.
- No `.llm-outputs/` folder → It exists; use it.

### 5. This Repo Is A Site, Not A Template

**Failure mode:** An agent finds template-shaped scaffolding, decides the repo is mid-onboarding, and recommends a rebranding pass that finished long ago — or restores the scripts that ran it.

**Rule:** This repository is the site at `nebulakit.starspace.group`. It was derived from NebulaKit, which is itself an independent product now, not a starter. The customization workflow is retired: `CUSTOMIZE.md`, `INITIAL_CUSTOMIZATION_STATUS.md`, `docs/INITIAL_CUSTOMIZATION.md`, `customize.config.example.json` and `scripts/customize.mjs` are gone. **Do not restore them.**

[src/lib/site.config.ts](src/lib/site.config.ts) stays the single source of identity. Surfaces that cannot import it — `wrangler.toml`, tests, docs, `src/app.html`, `static/site.webmanifest` — are updated by hand, in the same change.

### 6. Web App Icons — Full Set Required, Not Just a Favicon

**Failure mode:** A site ships with only `<link rel="icon">`, so phones show a generated letter-monogram tile (e.g. a colored "D") instead of the brand logo on the home screen / Chrome shortcuts. Discovered in production on davis9001.dev.

**Rule:** This site must ship a complete icon set, not just a tab favicon. A single small favicon is **not** enough — home-screen tiles and PWA installs pull from `apple-touch-icon` and web-manifest icons.

Required, generated from the site's logo:

- `apple-touch-icon.png` (180×180) — **static, solid background** (transparent renders as black on iOS). Match the site's `theme-color`.
- Manifest icons `icon-192.png` + `icon-512.png` and a `site.webmanifest` (`name`/`short_name`, `display: standalone`, `theme_color`/`background_color`).
- Tab favicon **light + dark variants** via `<link rel="icon" media="(prefers-color-scheme: dark|light)">`, with `favicon.ico`/`.svg` as the no-media default. Default to dark unless the brand says otherwise.
- `<link rel="apple-touch-icon">`, `<link rel="manifest">`, and `<meta name="apple-mobile-web-app-title">` in `src/app.html`.

Tiles and installed-app icons are **static** — they cannot switch on `prefers-color-scheme`; only the tab favicon can. Pick one default (dark) for the static assets.

### 7. `/documentation` Must Match The Shipped App

**Failure mode:** A feature ships, `/documentation` still describes the previous app (or the NebulaKit template). Users follow instructions for a product that no longer exists, and the next AI session reads the stale page as truth.

**Rule:** [src/routes/documentation/+page.svelte](src/routes/documentation/+page.svelte) is this app's user-facing documentation, not template filler. Any change that adds, removes, or alters a **user-visible** feature — route, page, auth/setup step, command, integration, binding, env var, keyboard shortcut, admin capability — must update that page **in the same change**. Never defer it to a follow-up task.

**When this breaks:**

- New feature added → Update the matching section, add the nav anchor if it's a new section, and extend [tests/unit/documentation-page.test.ts](tests/unit/documentation-page.test.ts) to assert the new content (tests first — see §1).
- `tests/unit/documentation-drift.test.ts` fails when a route, script, or binding has no mention on the page, or a section is missing from the `docsGroups` list in the page script. Document the new thing. Add it to an allow list in the test only when it is internal, and write the reason.
- Feature removed or renamed → Delete or rewrite its docs in the same change. Stale instructions are a defect, not debt.
- `/documentation` route missing (deleted during customization) → Recreate it, with links from [src/lib/components/Footer.svelte](src/lib/components/Footer.svelte) and the command palette. "We removed the template docs" is not an exemption; replace, never drop.
- Docs page still says "NebulaKit" after customization → Rebrand it; see §5.
- Internal-only refactor with no user-visible change → No doc update needed. State that explicitly in the commit/PR rather than staying silent.

**Reference:** [docs/DOCUMENTATION_PAGE.md](docs/DOCUMENTATION_PAGE.md) — section map, scaffold for recreating the route, and the per-feature checklist.

### 8. Agent Discovery Surfaces Are A Contract

**Failure mode:** A site ships with no `/robots.txt` (or an invalid one with no `User-agent` line), no sitemap, and nothing machine-readable — so crawlers and AI agents can't find or correctly use it. Or worse: discovery files that advertise endpoints which don't exist, sending agents into failure loops that look like outages.

**Rule:** This template publishes a working agent-discovery layer. **Keep it accurate; never delete it.**

| Surface                                                                      | Route                                                                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `/robots.txt` — crawl rules, AI crawlers, Content Signals                    | [src/routes/robots.txt/](src/routes/robots.txt/+server.ts)                                                    |
| `/sitemap.xml` — static pages + published CMS content                        | [src/routes/sitemap.xml/](src/routes/sitemap.xml/+server.ts)                                                  |
| `/.well-known/api-catalog` (RFC 9727)                                        | [src/routes/\[x+2e\]well-known/api-catalog/](src/routes/[x+2e]well-known/api-catalog/+server.ts)              |
| `/.well-known/agent-skills/index.json`                                       | [src/routes/\[x+2e\]well-known/agent-skills/](src/routes/[x+2e]well-known/agent-skills/index.json/+server.ts) |
| `/auth.md` — how agents authenticate                                         | [src/routes/auth.md/](src/routes/auth.md/+server.ts)                                                          |
| `/.well-known/security.txt` (RFC 9116) — 404 until `SECURITY_CONTACT` is set | [src/routes/\[x+2e\]well-known/security.txt/](src/routes/[x+2e]well-known/security.txt/+server.ts)            |
| `Accept: text/markdown` + `Link` headers                                     | [src/hooks.server.ts](src/hooks.server.ts)                                                                    |
| WebMCP browser tools                                                         | [src/lib/webmcp.ts](src/lib/webmcp.ts)                                                                        |

**The honesty rule:** only publish discovery metadata for capabilities that actually exist. This template deliberately ships **no** `oauth-authorization-server`, `oauth-protected-resource`, or MCP server card, because it is an OAuth _client_ with no MCP server — advertising them would point agents at endpoints that 404. Add them **when, and only when,** you build the real thing.

**When this breaks:**

- **New public page added** → Add it to `SITEMAP_ROUTES` in [src/lib/agent-discovery.ts](src/lib/agent-discovery.ts), or to `SITEMAP_EXCLUDED_ROUTES` with a reason. `tests/unit/agent-readiness.test.ts` fails until you do — that's intentional, not a flaky test.
- **API added, removed, or its auth changed** → Update the API catalog and any skill that documents it, in the same change.
- **Skill wording edited** → Nothing to do; digests are computed from the rendered bytes at request time.
- **Crawl or AI-training policy needs to change** → Edit `CONTENT_SIGNAL` / `CRAWLER_DISALLOW` in `src/lib/agent-discovery.ts`. Every robots.txt group picks it up. The shipped default is fully permissive (`ai-train=yes`) — **review this before launching a site with proprietary content.**
- **Tempted to rename `[x+2e]well-known`** → Don't. `[x+2e]` is SvelteKit's hex escape for `.`; a literal `.well-known/` directory routes fine but drops out of TypeScript's wildcard includes, so those files silently stop being type-checked.

**Reference:** [docs/AGENT_READINESS.md](docs/AGENT_READINESS.md) — full surface map, the DNS records that must be added by hand, and how to verify.

### 9. Credential Fields Carry A Site-Unique Name

**Failure mode:** Every site built from this template ships `id="password"` and `id="email"` on its login form. A password manager that matches on host rather than origin — two local projects on `localhost`, or sibling subdomains of one registrable domain — reads those forms as the same login and offers the wrong credentials.

**Rule:** Give every credential or secret input an `id`/`name` from `fieldName()` in [src/lib/utils/form-fields.ts](src/lib/utils/form-fields.ts). It prefixes with `site.slug`, which is `nebulakit-site` here and differs in every sibling deployment. Covered today: login, signup, the profile password + merge fields, `/setup`, and the admin AI-key and auth-key forms.

```svelte
const passwordField = fieldName('password');
<label for={passwordField}>Password</label>
<input id={passwordField} name={passwordField} type="password" autocomplete="current-password" />
```

**When this breaks:**

- **New form with an email, password, or key field** → Use `fieldName()` for `id` and `name`, keep `for` on the label in sync, and add the route to `CREDENTIAL_ROUTES` in [tests/unit/auth-field-names.test.ts](tests/unit/auth-field-names.test.ts). That test fails on any hardcoded `id`/`name`/`for` in those files.
- **Changing `site.slug`** → Every credential field identifier changes with it, so saved logins stop matching. That is the correct trade; just know it happens, and see §5 before assuming the slug is up for grabs.
- **Tempted to rename the `autocomplete` token too** → Don't. `email`, `name`, `current-password`, and `new-password` are the standard values that make autofill work _correctly_. Prefix the identifiers only.
- **A field's value is a POST body key** (the contact form action) → Leave it alone. Renaming it breaks the server contract, and address autofill wants the plain `name`/`email` names there.

---

### 10. Screenshots Of Other Sites Come In Light And Dark

**Rule:** A screenshot of another website ships as a pair: one capture in that site's light mode, one in its dark mode. Show the one that matches this page's current theme.

**When this breaks:**

- Switching on `prefers-color-scheme` (for example `<picture media="(prefers-color-scheme: dark)">`) → the user toggle sets `data-theme` on `<html>` and overrides the OS, so the wrong capture shows after a toggle. Switch on `[data-theme='dark']` instead.
- The two captures differ in size → the layout jumps on a theme change. Capture both at the same viewport, and give both the same `alt`.
- The site has only one mode → ship the single image and say so beside it.

---

### 12. Layout Is Audited At Phone Width

`tests/e2e/layout-audit.test.ts` loads the public pages at 360, 430, 768 and 1280px and fails on sideways scrolling, text touching the screen edge, neighbouring paragraphs aligned differently, and oversized gaps between blocks on a phone. A new public page goes in its `PAGES` list. Run it with `bunx playwright test tests/e2e/layout-audit.test.ts`. It catches mechanical faults only; still look at a new section on a phone-width screen before calling it done. Page roots in `<main>` (a column flexbox) get full width from the layout, so do not undo that with a fixed `width` on the root.

### 14. Pages Use The Viewport

**Rule:** A page uses the width the screen gives it. Give the page root `class="page-fill"` (width up to `--layout-page-max-width`, side gutter `--layout-gutter`) and spread the content over columns with `.fit-grid` (cards, with `--fit-min` for the narrowest column) or `.split` (a main column and a side column). Never put a `max-width` on a page root. Only running text keeps a measure (`--layout-prose-max-width`), and a single-purpose card (sign in, reset) may stay narrow: list it in `NARROW_ON_PURPOSE` in `tests/unit/layout-width.test.ts` with the reason. The test checks each page's root element, so `.cart` and `.status` count as shells. Look at a new page at 2560px wide as well as at phone width. See [docs/THEME_SYSTEM.md](docs/THEME_SYSTEM.md) "Layout Widths".

### 13. Code Samples Use CodeBlock

**Rule:** Show code with `CodeBlock` from `$lib/ui` (highlighted, copy button, scrolls inside its card), never a bare `<pre><code>`. Its colours are the `--code-*` tokens in [src/app.css](src/app.css), and each needs 4.5:1 on `--color-surface` in both themes (`npm run validate:contrast` checks them). A "Code" toggle is `CodeDisclosure`. See [docs/UI_KIT.md](docs/UI_KIT.md). `/badge` keeps its own highlight.js blocks.

### 16. Accessibility Is Gated (WCAG 2.2 AA)

**Rule:** The target is WCAG 2.2 Level AA. A new page is audited automatically: every route is audited, sampled, or excluded with a reason in `tests/a11y/routes.ts`. `bun run test:a11y` (axe, light and dark, 1280 and 375 px, plus open dialogs, menus and form errors) allows zero violations, and `bun run check` fails on any Svelte a11y warning. A waiver goes in `tests/a11y/allowlist.ts` (one rule, one selector, a reason) or `tests/a11y/svelte-ignores.ts`, never a blanket disable. Add a new dialog, menu or form state to `tests/e2e/accessibility-states.test.ts`. Automation finds only part of WCAG: run the manual checklist. See [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md).

---

## Architecture Notes

- **Cloudflare-first:** D1 (DB), KV, R2, Queues, Workers AI. See [wrangler.toml](wrangler.toml).
- **Minimal dependencies:** Build features in-house. External packages only for complex/unsolvable cases.
- **SvelteKit + TypeScript:** Always use types. Never suppress TypeScript errors.
- **TDD cycle:** Red → Green → Refactor. Repeat for each feature.
- **Access is a role ladder plus named areas** (migration `0015_`, `src/lib/access/`): owner >
  superadmin > admin > user; you act only on someone strictly below you. **The owner is config
  (`GITHUB_OWNER_ID`), never a value of `users.role`.** Guard every admin load and API with
  `requirePermission(locals, 'cms')` (or `requireOwner`) from `src/lib/server/auth-guards.ts`;
  hiding a nav link is not authorization, and the `/admin` layout redirect is not either
  (`__data.json` can run a page load without it; `tests/unit/admin-page-guards.test.ts` checks
  every page). Admin mutations are logged by `auditHandler`
  ([docs/AUDIT_LOG.md](docs/AUDIT_LOG.md)); keep `auditHandler` just before `authHandler` in the
  `sequence()` in `src/hooks.server.ts`. Sign-in tracking is opt-in
  ([docs/SIGN_IN_TRACKING.md](docs/SIGN_IN_TRACKING.md)).
- Name a `static/` file with `asset()` from `$lib/asset`, never by bare path (`docs/CACHING.md`).
- Every write that authenticates by the session cookie is refused unless it is same-origin
  (`originGuardHandler`, `src/lib/server/origin-guard.ts`). Do not add a route-level opt-out. A new
  machine caller (webhook, cron) goes in `ORIGIN_EXEMPT_PREFIXES` and must not read `locals.user`.
  `tests/unit/origin-guard.test.ts` enforces both.
- Staging is a second Pages project with its own D1 and KV (`docs/STAGING.md`). Never deploy it with
  `wrangler pages deploy --config`: Pages ignores it and reads the live `wrangler.toml`. Use
  `bun run deploy:staging`; `scripts/lib/staging.mjs` refuses any staging config that shares an id
  with production. `wrangler.staging.toml` holds real ids and stays out of git.
- **Hero decoration animates `transform` and `opacity` only**, and the nebula SVG is softened by one
  `filter: blur()` on `.nebula-waves-svg`, never by per-path SVG filters. A `border-radius` in
  `@keyframes blob-float` repaints two blurred 500x600 elements every frame; and because
  `preserveAspectRatio="slice"` scales the 400-unit viewBox ~4x, a per-path `stdDeviation` of 40
  rasterizes as a ~160px kernel. Either one alone cost ~10s of total blocking time and took the home
  page from Lighthouse 100 to 60.
- **The hero's stars are one live field, not scattered elements.**
  [HeroField.svelte](src/lib/components/HeroField.svelte) draws a seeded field from
  [src/lib/hero-field.ts](src/lib/hero-field.ts) — the same pattern as the hero on
  davis9001.com and starspace.group. The server renders it as a still SVG; a canvas takes over on
  mount, arrives once, and moves by depth with the pointer, the scroll and its own slow wander.
  When the pointer rests for `IDLE_MS`, a meteor crosses and lights the points along its path in turn. Under reduced motion the canvas never starts. Colours are `--hero-field-*` tokens in
  `src/app.css`. Add stars to the field, not as new `div`s in the hero.
- **Admin dates and times go through `src/lib/utils/timezone.ts`.** Use `formatDate`, `formatTime`,
  `formatDateTime` and `dayKey` with `data.timeZone` from the admin layout. Use `formatNumber` for
  numbers. A bare `toLocaleString()` uses the machine's zone. It shows the wrong clock and breaks
  hydration. `tests/unit/admin-timezone.test.ts` fails on a bare call in `src/routes/admin` or
  `src/lib/components/admin`. The `tz` cookie is untrusted. Only `resolveTimeZone` reads it. See
  [docs/ADMIN_TIMEZONE.md](docs/ADMIN_TIMEZONE.md).
- **Never trust an amount from the client.** The server computes prices, discounts, tax, shipping,
  totals and currency from the catalog and the site settings. A PaymentIntent's amount is the order
  total. Only the signed, deduplicated Stripe webhook marks an order paid. See
  [docs/CHECKOUT.md](docs/CHECKOUT.md). The money core is proved in `dafny/PaymentCore.dfy`.
- **Product data for Google has one set of rules.** The feed, the JSON-LD and the Merchant API sync
  are validated and built in `packages/commerce/src/google-listing.ts`. Do not add rules in a route,
  a component or a renderer. The price on the page, in the JSON-LD, in the feed and in the cart is one
  number. Take it from `priceNow`. `tests/unit/google-markup.test.ts` fails if they disagree. See
  [docs/GOOGLE_LISTINGS.md](docs/GOOGLE_LISTINGS.md).
- **Lighthouse reports are generated, never hand-edited.** `bun run lighthouse` writes both
  `static/lighthouse/*.html` and `src/lib/lighthouse-results.json`, and exits non-zero below 100. The
  extensionless twin of each report is listed in `svelte.config.js`; Pages redirects `/foo.html` to
  `/foo`, and without that entry the redirect target reaches the worker and 404s.

### 11. Secrets, Sessions And Response Headers

**Failure mode:** A secret saved to KV as plain JSON (the docs said it was encrypted); a session cookie that carries the user; a callback that trusts it; a `?next=` that redirects off-site; a migration number reused.

**Rule:** Stored secrets (`ai_key:*.apiKey`, `auth_config:*.clientSecret`) are read and written only through [src/lib/server/secret-store.ts](src/lib/server/secret-store.ts), and a response never contains a decrypted one. The session cookie is an opaque token; identity comes from the `sessions` table ([src/lib/utils/db.ts](src/lib/utils/db.ts)). Redirect targets from a query string go through `safeNext`. Compare secrets with `timingSafeEqualStrings`. Response headers live in [src/lib/server/security-headers.ts](src/lib/server/security-headers.ts) and the root `_headers` (a test keeps them equal). `bun run check:migrations` must pass.

**Reference:** [docs/SECURITY.md](docs/SECURITY.md).

### 15. Links To Server Routes Carry `data-sveltekit-reload`

**Rule:** A link to a server route (a `+server.ts` redirect, an OAuth start, a file download) carries `data-sveltekit-reload`. After hydration the client router matches a plain link against the `[contentType]/[slug]` catch-all, fetches its `__data.json`, gets a 404, and shows Not Found while the server route never runs. A `<form>` post and `window.location.assign()` are not affected. A link under `/api/` does not reach the catch-all, but add the attribute to any other path.

---

_Every rule exists because something broke. If you find an undocumented failure, document it here._
