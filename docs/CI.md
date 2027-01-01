# Continuous Integration

Status: Authoritative. Added Milestone 17, 2026-07-29.

This document describes what runs automatically on every push/PR (`.github/workflows/ci.yml`), what the CI tooling under `tools/ci/` does, and — just as importantly — what still requires manual browser verification. It does not change local development: serve the repo with `.claude/nocache_server.py`. CI tooling is only needed to run the automated checks described below; it is not a build step for the site itself (see `docs/DEPLOYMENT.md`).

---

## 1. Why `tools/ci/package.json` exists, and why it isn't at the repo root

Specbound is deliberately a static site with no bundler and no root-level `package.json` — see `docs/DEPLOYMENT.md`. Two of the three CI checks (the browser test runner) need `playwright` to drive headless Chromium, which needs `npm install` somewhere.

Putting that `package.json` at the repo root would have a real consequence: Cloudflare Pages auto-detects a root-level `package.json` and runs `npm install` as part of every production build, regardless of the configured "Framework preset" or build command — introducing an unrelated dependency install (and, if Playwright's browser download ran too, a very large one) into every production deploy for no reason.

Instead, `tools/ci/package.json` lives one level down. Cloudflare's root-directory build detection (`Root directory: /` per `docs/DEPLOYMENT.md`) never sees it, so production deploys are unaffected. CI explicitly `cd`s into `tools/ci` to install it. `tools/` is also pruned from the published output entirely (`docs/DEPLOYMENT.md`'s build command), so none of this ships to production either way.

---

## 2. What runs automatically (`.github/workflows/ci.yml`)

Every job below runs on every push to `main`/`master` and on every pull request.

### `syntax-and-references` (no dependencies beyond Node itself)

- **`tools/ci/check-syntax.js`** — parses every `.js` file in the repo with `node --input-type=module --check`, treating each file as a standalone ES module. Catches typos, mismatched brackets, stray tokens — anything that would make the file fail to load in the browser. Doesn't need a root `package.json`'s `"type": "module"` field (deliberately — see §1); the module-ness is asserted per-invocation instead.
- **`tools/ci/check-references.js`** — regex-scans every HTML `src=`/`href=` attribute, every CSS `url()` (including `@import url()`), and every JS `import`/`export ... from`/dynamic `import()` specifier, and confirms each local reference resolves to a real file on disk. External URLs (any `scheme:` prefix, `//`, `#anchor`) and bare module specifiers (npm-style names) are skipped — they aren't local files to check. Existence checks are **case-sensitive**, even though this is normally run on case-insensitive filesystems (Windows/macOS), because the production host (Cloudflare Pages, Linux) is case-sensitive; a reference that only "works" locally by case coincidence would 404 in production.

- **`tools/ci/check-a11y-regressions.js`** (added Milestone 18) — three static-analysis regression checks encoding bug classes this app has already hit more than once by hand:
  1. **`[hidden]`-vs-class-display specificity trap** — any class that sets a non-`none` `display` and is ever combined with the `hidden` attribute in HTML must have a matching `.class[hidden] { display: none }` override (the `.btn[hidden]`/`.editor-recovery-banner[hidden]`/`.revision-banner[hidden]`/`.auth-form[hidden]` bug class). Caught a real, previously-unknown instance on `.editor-view-live-link` (the project editor page, which requires auth and so wasn't reachable by live browser testing) during Milestone 18.
  2. **Dark-readable text on light/saturated fills** — every use of tokens.css's `-strong` fill tokens (`--color-primary-strong`, `--color-danger-strong`, etc.) as a `background` must pair with `color: var(--color-text-inverse)` in the same rule, matching the verified-safe pattern established in Milestone 14.
  3. **No reintroduced glow effects** — flags any reference to a retired `--glow-*` token, and any `box-shadow` layer shaped like a glow (zero offset, non-zero blur, non-neutral color) as opposed to this app's directional elevation shadows or zero-blur focus rings.

All three are static analysis of the CSS/HTML source, not a live DOM/rendering check, and running the same way whether a page requires authentication or not — see Milestone 18's implementation report for the full audit this ran alongside.

All three checks in this job are fast, dependency-free, and run directly against a checked-out repo with no secrets and no network access beyond `actions/checkout`/`actions/setup-node`.

**Known limitation:** all three are regex/static-analysis based, not a real HTML/CSS/JS parser or browser engine. They won't catch a reference built at runtime from a variable (e.g. a template-literal-constructed asset path), a `hidden` attribute set only via JS with no static HTML attribute to scan, or any contrast/motion/focus issue that only a rendered page can show — those need manual/browser verification instead (§4).

- **`tools/email/check-dns.test.js`** — tests of the check of our email records, with made-up answers. The check itself asks the real DNS and is run by hand (`docs/EMAIL_READINESS.md`).

### `backup-tool` (on Windows, where the tool is used)

- **`tools/backup/test/unit.test.js`** — tests of the backup tool that need no network, Docker or Supabase. Its full rehearsal is run by hand (`tools/backup/README.md`).

### `browser-tests` (installs `playwright` + headless Chromium)

- **`tools/ci/check-vendored-code.js`** — compares `js/vendor/supabase-js.js`, the site's own copy of the Supabase client, with the npm package in the version that `tools/ci/package.json` names. That entry is only there for this check, and so that GitHub can warn about known problems in that version.
- **`tools/ci/run-tests.js`** — starts a plain Node HTTP server over the repo root (its own minimal static server, not `.claude/nocache_server.py`, so CI doesn't depend on dev-only tooling), then drives headless Chromium through every file in `tests/*.test.html` (24 files as of this milestone) and reads each one's `window.__testResults = { passCount, failCount, total, results }` — a convention every one of those files already followed before this milestone existed. Fails the job if any test fails, or if a test file doesn't report `window.__testResults` within 10 seconds (treated as a hard failure, not silently skipped).

**No Supabase secrets are used or required.** The two test files that reference `../core/supabase.js` (`tests/searchBuilds.test.html`, `tests/legacyImageUrlCompatibility.test.html`) do so through the existing "blob-URL module rewriting" pattern already used elsewhere in the suite: they fetch the real source file under test, rewrite its `"../core/supabase.js"` import string to point at an in-file mock (constructed as a `Blob` URL), and import the rewritten module. No real network call to Supabase happens in any test: the runner blocks every request that is not for its own server.

### `whole-pages` (installs `playwright` + headless Chromium)

**`tools/ci/check-pages.js`** opens every page of the site as a whole, on a phone and on a desktop, signed out and signed in. Its people, projects and answers are made up (`tools/ci/lib/made-up-site.js`); the real project is never asked. The script's first lines list what it looks for: console errors, what [axe-core](https://github.com/dequelabs/axe-core) finds, text that gets lost when it is spaced out or twice as large, focus that cannot be seen (also in high contrast) and things that keep moving.

- One view: `node tools/ci/check-pages.js phone followers`. With `PICTURES=<folder>` it also saves pictures to look at.
- A new page needs a view in the list at the top of the script; without one the check fails. A request that the made-up site does not know is reported too, so a new table or function has to be added there.
- It is no replacement for a person with a screen reader or a real phone ([`REAL_DEVICE_CHECK.md`](REAL_DEVICE_CHECK.md)).

### `other-browsers` (installs `playwright`, Firefox and WebKit)

The same suite in three more browsers: Firefox, WebKit, and WebKit with the screen, touch and name of an iPhone. WebKit is the engine of Safari, so this finds much of what only goes wrong there. It is **not** Safari, and no phone: the keyboard on the screen, the bars that come and go, saving to the Home Screen, choosing a photo and VoiceOver have to be tried on a real one ([`REAL_DEVICE_CHECK.md`](REAL_DEVICE_CHECK.md)). To run one here: `node tools/ci/run-tests.js webkit`. Safari starts a module before the styles are there, so the runner lets every test wait until its page has loaded.

### `edge-function-tests` (installs Deno)

Runs every `supabase/functions/**/*.test.ts` and type-checks the functions. The tests use stand-ins and contact neither Supabase nor any other site; Deno lets them reach this machine only.

### `database-tests` (installs the Supabase CLI, uses Docker)

- **`tools/ci/run-database-tests.js`** starts a local Supabase stack from this repository alone. It never contacts the hosted project. Two parts run side by side:
  - `current`: every `supabase/tests/*.test.sql` on a new database with every migration, then every `supabase/tests/integration/*.integration.mjs`. Those go through the stack's real sign-in, Storage and Edge Functions.
  - `upgrades`: the `*_legacy_upgrade.test.sql` files. Each starts from an older database that already holds data, and lets the later migrations run over it. A new one must be added to the list at the top of the script.

A new file in those folders is picked up by itself. A file fails if it stops with an error, reports a `FAIL`, or reports no result at all.

The stack uses the Postgres version that comes with the Supabase CLI version named in `ci.yml`, which can be newer than production's.

None of these jobs gets a secret, and their access token can only read this repository.

### What CI downloads

A job runs only code whose exact version is fixed in this repository, so that a stolen package or action cannot get in by itself:

- GitHub's two actions by their commit, because a tag such as `v7` can be moved to other code.
- npm packages from npm itself, with the checksums in `tools/ci/package-lock.json`. Their install scripts do not run.
- Deno and the Supabase CLI by their exact version.

What GitHub's machines bring themselves is not fixed: the system with its packages, and which Node 24 it is.

**`tools/ci/check-workflows.js`** lists every kind of line that a workflow may have, and refuses any other. Add a new kind there only if what it runs has a fixed version, and if it needs no secret, no more rights than reading this repository, and no text that a stranger can choose, such as the title of a pull request.

Once a month, Dependabot (`.github/dependabot.yml`) opens pull requests for the actions and the npm packages, with versions that have been out for a week or more. It merges nothing. It does not see the versions of Deno, the Supabase CLI and Node in `ci.yml`, or the one of the Supabase client that the Edge Functions import: change those by hand, to one that has been out for a week. Node 24 is supported until April 2028.

---

## 3. Running the same checks locally

```bash
node tools/ci/check-syntax.js
node tools/ci/check-references.js
```

```bash
cd tools/ci
npm ci --ignore-scripts
npx --no playwright install --with-deps chromium
cd ../..
node tools/ci/run-tests.js
```

All four require a locally installed Node (not otherwise needed for this project — see `docs/DEPLOYMENT.md`).

The Edge Function tests need Deno:

```bash
cd supabase/functions
deno test --no-lock --allow-net=127.0.0.1 .
```

The database tests need Docker and the Supabase CLI (`npx supabase`). **They erase the local Supabase stack `specbound`, which every checkout and worktree of this repository on this computer shares, with everything in it**, so they run only if you say so:

```powershell
$env:ERASE_LOCAL_STACK = "yes"
node tools/ci/run-database-tests.js current
node tools/ci/run-database-tests.js upgrades
npx supabase stop --no-backup   # removes the stack with its test data
```

---

## 4. What CI does *not* cover — manual/browser verification still required

This is the explicit boundary between "automated, runs on every push" and "reviewed by hand in a real browser," so neither gets silently assumed to cover the other:

| Not covered by CI | Why | Where it's addressed instead |
|---|---|---|
| The hosted Supabase project: its dashboard settings, its data, and which migrations and functions it really has | CI builds a local stack from the repository and has no access to the project | `docs/OPERATIONS.md`, and the checks listed for each migration in `supabase/migrations.md` |
| The pages together with a real Supabase stack | The browser tests replace Supabase with a mock, and the database tests do not open pages | By hand, on a local stack |
| Whether a page looks right | `check-pages.js` finds missing contrast and lost text, not something that is merely ugly or in the wrong place | By eye, with the pictures that `check-pages.js` can save |
| Whole pages in Firefox and Safari, and any real phone | `check-pages.js` runs in Chromium only; the test suite runs in all three engines | `docs/REAL_DEVICE_CHECK.md` |
| Runtime-constructed asset/URL references (template-literal paths) | Outside what a regex-based static check can see (§2's known limitation) | Not currently covered — flagged here as a real gap, not silently assumed safe |
| Using a whole page with only a keyboard, or with a screen reader | `check-pages.js` sees that focus is visible and that things have names, not whether the order and the words make sense | `docs/REAL_DEVICE_CHECK.md` for VoiceOver; the audits of Milestones 8D and 18 |

---

## 5. Related Documents

- `docs/DEPLOYMENT.md` — the "no build step" static-site model this tooling is deliberately kept separate from
- `docs/ENGINEERING_STANDARDS.md` — the Pull Request Checklist this CI now partially automates (syntax/reference correctness; the rest — "Responsive," "Accessible," "Uses design tokens" — remains a manual review item)
