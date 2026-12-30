# Specbound Architecture

Status: Authoritative. Approved 2026-07-28, facts brought up to date 2026-12-23. Supersedes `archive/architecture-v0.7.md`.

This is a short current map of how the system is actually built, not a restatement of the detailed docs it points to. For the two areas with real depth — auth/RLS and storage — read `AUTH_ARCHITECTURE.md` and `STORAGE_ARCHITECTURE.md` directly; this document won't duplicate them.

---

# Stack

Vanilla HTML, CSS, and JavaScript (ES modules), no bundler, no framework. Supabase for auth, Postgres, Storage, and (since Milestone 23) Edge Functions. Deployed as static files.

This is a deliberate choice, not a gap — see `ENGINEERING_STANDARDS.md` and the master prompt's "existing implementation rule": preserve the current stack unless the owner explicitly approves a migration. Do not introduce a bundler or framework as a side effect of any other work.

---

# Folder Layout

```
assets/        static assets only
css/           base/, components/, layout/, pages/
js/            components/, config/, core/, features/, pages/, repositories/, services/, utils/, vendor/ (the Supabase library)
pages/         HTML pages only
supabase/      migrations/ and rollbacks/, functions/ (Edge Functions), schedules/ (database jobs, installed by hand), tests/, migrations.md
docs/          this folder
tests/         browser tests (*.test.html), run by CI
tools/         ci/ (checks and test runners), backup/ (encrypted backups)
```

See `ENGINEERING_STANDARDS.md` for the full naming and layering conventions. The short version, enforced in practice: Pages assemble. Components render. Services perform business logic. Repositories are the only thing allowed to talk to Supabase. Utilities are pure and never touch the DOM.

---

# Data Model, at a Glance

Using the terminology from `TERMINOLOGY.md` (see that document's Deprecated Terms table for how these map onto current table/file names, which have not been renamed):

- **Builder** → `profiles` table. Created by a trigger on `auth.users` (`0000_baseline_pre_tracked_tables.sql`).
- **Project** → `builds` (published) and `project_drafts` (private editing state), linked via `project_media` and `revision_media` for images.
- **Build Log** → `build_revisions`: the state of the project at that moment, which never changes, and the words of the log, which its owner can correct.
- **Comments, Follows, Notifications** → `comments`, `follows`, `notifications` tables. Approved community features per `SCOPE.md`.
- **Likes, Saves, Activity Feed** → `likes` and `saved_builds` tables, `get_activity_feed()`. Approved, see `SCOPE.md`.
- **Parts** → `components` and the tables around it, see Milestone 19 below.
- **Trust and safety** → `content_reports`, `moderation_actions`, `legal_holds`, `feedback_submissions`, `profile_roles`, `agreements`.
- **Running the site** → `account_deletion_jobs` and `account_deletion_challenges`, `write_counts` (limits), `client_errors` (`OPERATIONS.md` §7).

Every table has Row Level Security enabled. `supabase/tests/access_matrix.test.sql` says for each one who may do what, and fails for a table that it does not know. See `DATABASE.md` for the conventions this is built on.

---

# Security Posture, at a Glance

RLS on every table, a real Content-Security-Policy with no `unsafe-inline` (see `_headers`), consistent `escapeHtml`/`escapeAttribute` use in rendered markup, no secrets in client code. **`SECURITY_AUDIT.md`** has the threat model, who may do what, what is still to do, and the rules for new code. Full detail: `AUTH_ARCHITECTURE.md`, `STORAGE_ARCHITECTURE.md`, and the implementation report (2026-07-28).

---

# Related Documents

- `ENGINEERING_STANDARDS.md` — naming, layering, and code-review conventions
- `SECURITY_AUDIT.md` — threat model, access rules, findings, roadmap, and rules for new code
- `AUTH_ARCHITECTURE.md` — auth and profile RLS in full detail
- `STORAGE_ARCHITECTURE.md` — Storage bucket policy design in full detail
- `DATABASE.md` — schema conventions (UUIDs, timestamps, migrations, RLS-by-default)
- `DEPLOYMENT.md` / `OPERATIONS.md` — how this actually ships and runs
- `milestones/MILESTONE_19_PARTS_CATALOG_ARCHITECTURE.md` — structured parts catalog, moderated submissions, import, and affiliate-link schema
- `milestones/MILESTONE_23_SETUP_INVENTORY_SEARCH_SPECIFICATION.md` — Setup Inventory, the `product-metadata` Edge Function (this app's first) and its SSRF-defense design, scoped search, and builder join/history dates
