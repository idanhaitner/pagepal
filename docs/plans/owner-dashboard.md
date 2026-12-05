# Owner Dashboard (Round B3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the B2 owner page into a premium, session-based owner dashboard with three sections (chatbot usage, what customers ask about, missing information).

**Architecture:** Same Hono server and server-rendered owner page (`src/server/ownerPage.ts`) with the same CSP and headers. New pure modules: `src/insights/*` (stats, topics, masking, range) and `src/server/dashboardView.ts` (HTML from a plain model). Access moves from the token in every URL to a 30-day session cookie created from the existing owner link. A design gate with screenshots for Idan comes before the real data is wired in.

**Tech Stack:** TypeScript, Hono, PGlite/Postgres + pgvector, Voyage embedder (budgeted), vitest + happy-dom, Playwright.

**Spec:** `docs/specs/owner-dashboard.md` (approved 2026-12-05). The parent specs `docs/specs/design.md`, `docs/specs/features-1.md` and `CLAUDE.md` still apply.

**Task numbering continues from B2:** Tasks 28 to 34. Branch `build/b3-dashboard` (on top of `build/b2-round1`; merge `main` in once PR #6 is merged, never rebase).

## Run protocol

As in `docs/plans/features-1.md` (`npm test` green before each commit, STATE.md after every task, BLOCKED_MANUAL on spend/401/missing secret, the weekly 95% usage rule, at most 5 tasks per run), plus:
- **No real-AI runs in this plan** except Task 34's real e2e screenshots (< $0.05). Anthropic credit is low (STATE.md). Topics use the Voyage embedder only (budgeted), and the dashboard never makes an AI call.
- **Task 32 ends at a design gate:** set `status: BLOCKED_MANUAL` with "Review dashboard screenshots" and notify Idan. Task 33 starts only after he approves the look (recorded in STATE.md).
- Never open `evals/**/held-out/`.

## Global Constraints

- Sessions: 30 days; owner links: 14 days (`OWNER_LINK_DAYS`), reusable until expiry; only sha256 of any token or session id stored.
- Cookie `ssb_owner`: `HttpOnly; SameSite=Strict; Path=/o/<tenantId>; Max-Age=2592000`, plus `Secure` unless `publicBaseUrl` is `http://localhost…`.
- Time ranges: exactly 7, 30, 90 days; default 30; anything else → 30. Nothing older than 90 days is read.
- Dashboard follows `gapFixer`; flag off → the same 404 bytes as every other failure.
- Every visitor wording shown is escaped and masked (emails, phone numbers).
- Top 10 topics; topic label = most frequent wording; grouping threshold = `GAP_SIMILARITY` from `src/gaps/cluster.ts`.
- New message fields: `conversationId` matches `/^[A-Za-z0-9_-]{16,32}$/`; `pagePath` ≤ 300 chars, starts with `/`, query/hash dropped; both optional (old widgets keep working).
- CSP stays as in `src/server/ownerPage.ts` (`default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`): styles go in an inline `<style>`; no scripts, no external fonts, images or styles.
- Retention unchanged; purge adds expired `owner_sessions` and topics with no question in 90 days.

## Review Focus

1. A stolen/forwarded owner link after "sign out everywhere" must not sign anyone in (Task 29 test `revokeAll cancels open links`).
2. A session cookie of tenant A sent to `/o/tenantB` must get the 404 (Task 29 test `session is bound to its tenant`).
3. A visitor question containing `<script>`, an email and a phone number must appear escaped and masked in every section (Task 33 test `visitor text is escaped and masked everywhere`).
4. `?range=365`, `?range=abc`, `?range=-7` must behave as 30 days and never read older rows (Task 31 test `parseRange clamps`).
5. A business with no B3-era messages must show "counting since" notes, not zeros or NaN% (Task 31 test `empty tenant stats` and Task 32 empty-state screenshot).

---

### Task 28: Message fields (conversation, page, language)

**Files:**
- Modify: `src/db/schema.sql` (messages: `conversation_id text`, `page_path text`, `reply_lang text`, `topic_id int`; index `(tenant_id, created_at)` if missing), `src/security/input.ts`, `src/server/app.ts` (`/v1/chat` insert), `widget/src/transcript.ts`, `widget/src/widget.ts`
- Test: `test/security.test.ts`, `test/api.test.ts`, `test/widget.test.ts`

**Interfaces:**
- Produces: `validateChat(body)` result gains `conversationId?: string; pagePath?: string`; `visitorLang(question: string, tenant: Tenant): string` in `src/rag/prompt.ts` (detected supported language via `scriptLanguage`/`latinLanguage`, else `tenant.language`); messages rows carry the new columns.

- [ ] Step 1: failing tests: valid `conversationId`/`pagePath` pass through; bad id (15 chars, 33 chars, `a b`, non-string) → 400; `pagePath` `/x?y#z` stored as `/x`; > 300 chars or not starting with `/` → 400; missing both still OK; `/v1/chat` stores `conversation_id`, `page_path`, `reply_lang` (es question on a languages tenant → `es`; English → `en`); widget sends the same `conversationId` across messages and page loads in one tab (kept in the transcript sessionStorage) and a new one after the tab's transcript is cleared; widget sends `location.pathname`.
- [ ] Step 2: implement; widget size still under the test cap; green; commit `feat(insights): store conversation, page and language per question (Task 28)`.

### Task 29: Owner sessions and sign-in

**Files:**
- Create: `src/gaps/ownerSessions.ts`, `test/ownerSessions.test.ts`
- Modify: `src/db/schema.sql` (`owner_sessions(session_hash text primary key, tenant_id text not null, created_at timestamptz not null default now(), expires_at timestamptz not null)`), `src/server/ownerPage.ts`, `src/notify/purge.ts`, `test/ownerPage.test.ts`

**Interfaces:**
- Produces:
  - `OWNER_SESSION_DAYS = 30`
  - `createOwnerSession(db, tenantId, now?): Promise<{ sessionId: string; expiresAt: Date }>` (32 random bytes hex)
  - `checkOwnerSession(db, tenantId, sessionId: unknown, now?): Promise<boolean>`
  - `revokeAll(db, tenantId): Promise<void>` (deletes the tenant's sessions and owner links)
  - routes: `GET /o/:id?t=<token>` → sign-in page with one POST button (no data shown); `POST /o/:id/signin` (token in body, same-origin) → set cookie, 303 to `/o/:id`; `GET /o/:id` with valid session → the owner page (B2 content for now); `POST /o/:id/signout-all` → `revokeAll`, clear cookie, 303 to a signed-out page; existing actions (answer, dismiss, edit, delete) authenticate by session, no token in forms.

- [ ] Step 1: failing tests: create/check/expiry (day 29 ok, day 31 not); session bound to its tenant; `revokeAll cancels open links` (old token can no longer sign in); GET with token renders the button page and creates no session (link scanners); POST signin sets cookie with every attribute in Global Constraints and redirects to the clean URL; no token appears in any HTML after sign-in; every failure (bad id, unknown tenant, flag off, bad/expired token, bad/expired/other-tenant session) gives byte-identical 404; POST without same-origin → 403; rate limit still runs before any lookup; purge removes expired sessions.
- [ ] Step 2: implement; update B2 owner-page tests to the session flow (same assertions, new auth); green; commit `feat(owner): session sign-in from the owner link (Task 29)`.

### Task 30: Topics (what customers ask about)

**Files:**
- Create: `src/insights/topics.ts`, `test/topics.test.ts`
- Modify: `src/db/schema.sql` (`topics(id serial primary key, tenant_id text not null, label text not null, wordings jsonb not null default '[]', label_embedding vector(1024), created_at, last_seen timestamptz)`), `src/gaps/cluster.ts` (extract the shared greedy grouping into an exported helper used by both), `scripts/digest.ts`, `src/notify/purge.ts`

**Interfaces:**
- Consumes: `GAP_SIMILARITY`, `clean`, the budgeted `Embedder`.
- Produces: `updateTopics(db, embedder, tenantId, since: Date): Promise<{ created: number; assigned: number }>`: groups answered messages with `topic_id is null` and `created_at >= since` (owner-answered included); joins an existing topic when cosine ≥ `GAP_SIMILARITY` with its label; sets `messages.topic_id`; label = most frequent wording; ≤ 5 sample wordings. Digest script calls it with `since = now - 90 days` (first run backfills; later runs only see unassigned rows).

- [ ] Step 1: failing tests (fake embedder): similar wordings share a topic; unrelated ones don't; second run assigns only new rows and makes no embed call for already-assigned ones; tenant isolation (same wording in two tenants → two topics); not_sure messages are ignored; rows older than `since` untouched; `updateGaps` behaviour unchanged (existing gap tests stay green); purge deletes topics with no message in 90 days.
- [ ] Step 2: implement; green; commit `feat(insights): group answered questions into topics (Task 30)`.

### Task 31: Dashboard data

**Files:**
- Create: `src/insights/range.ts`, `src/insights/mask.ts`, `src/insights/stats.ts`, `test/insights.test.ts`

**Interfaces:**
- Produces:
  - `parseRange(raw: unknown): 7 | 30 | 90`
  - `maskPersonal(s: string): string`: emails → first char + `***@***.` + TLD; phone-like runs of ≥ 7 digits (spaces, dashes, dots, parentheses and a leading `+` allowed) → keep a leading `+`, last 3 digits, rest `•`.
  - `type DashboardModel = { tenantName: string; accent: string; range: 7|30|90; countingSince: Date | null; usage: { conversations: number | null; questions: number; answeredPct: number | null; emailRequests: number; topPages: string[]; languages: { lang: string; pct: number }[] }; topics: { label: string; count: number; previous: number; isNew: boolean; wordings: string[] }[]; missing: { open: { gapId: number; label: string; count: number; wordingCount: number; lastSeen: Date; wordings: string[] }[]; answered: { answerId: number; question: string; answer: string; updatedAt: Date }[] } | null; sample: boolean }`
  - `buildDashboardModel(db, tenant: Tenant, range, now?): Promise<DashboardModel>`: all queries tenant-scoped and `created_at >= now - range days`; `previous` = the same length just before; conversations/topPages/languages from rows with the new fields only (null/empty plus `countingSince` when none); `missing` null when `gapFixer` is off; every wording passed through `maskPersonal`.
  - `sampleDashboardModel(tenant, suggestions: string[], now?): DashboardModel` (`sample: true`, fixed fictional counts).

- [ ] Step 1: failing tests: `parseRange clamps` (7/30/90 kept; `365`, `abc`, `-7`, undefined → 30); masking cases (two emails, `+44 20 7946 0123`, `(555) 123-4567`, dates and prices like `2026-12-05` or `$1,500` left alone); range boundaries (a row at exactly 30 days in/out); previous-period counts; tenant isolation for every field; `empty tenant stats` (no rows → zeros where honest, nulls + countingSince null, no NaN); answeredPct rounding; top 10 limit; sample model has `sample: true` and no db access.
- [ ] Step 2: implement; green; commit `feat(insights): dashboard data model (Task 31)`.

### Task 32: Dashboard look (design gate)

**Files:**
- Create: `src/server/dashboardView.ts`, `test/dashboardView.test.ts`, `scripts/dashboard-preview.ts`, `report/screenshots/dashboard-*.png`

**Interfaces:**
- Consumes: `DashboardModel` (Task 31).
- Produces: `renderDashboard(model: DashboardModel): string` (full HTML document, pure). `scripts/dashboard-preview.ts` writes preview pages from fixed models (busy tenant, empty tenant, gap fixer with long wordings, sample demo) and takes screenshots with Playwright: desktop 1280 and phone (iPhone 13), light and dark.

- [ ] Step 1: load `claude-skills:design-taste-frontend` (or `claude-skills:better-ui` if missing) and follow it for the visual work, within the spec's "Look and feel". Premium, calm, system font stack, accent from the model, light and dark via `prefers-color-scheme`, no external assets, no script at all (range switch and actions are plain links and forms).
- [ ] Step 2: failing tests: every model string is escaped (`<script>` label renders as text); `sample: true` shows a visible "Sample data" badge; empty states render "counting since"/"no questions yet" text, never `NaN` or `undefined`; `missing: null` hides that section; range links are plain `<a href="?range=7|30|90">` with the current one marked; forms post to `/o/<id>/answer|dismiss|edit|delete|signout-all`.
- [ ] Step 3: implement; green; run `npx tsx scripts/dashboard-preview.ts`; check every screenshot yourself (alignment, contrast, nothing clipped on the phone); commit `feat(owner): premium dashboard view with design preview (Task 32)`.
- [ ] Step 4: **Design gate.** STATE.md `status: BLOCKED_MANUAL`, blocker "Review dashboard screenshots report/screenshots/dashboard-*.png and approve or request changes"; push; notify Idan ("Dashboard design ready: review screenshots"). Stop.

### Task 33: Wire the dashboard

**Files:**
- Modify: `src/server/ownerPage.ts` (GET `/o/:id` with session → `renderDashboard(await buildDashboardModel(...))`; `?range=`; actions redirect back with the range kept), `src/server/app.ts` (`GET /p/:tenantId/dashboard?t=<viewToken>` → `renderDashboard(sampleDashboardModel(...))`, same view-token check, expiry and rate limit as `/p/:tenantId`, read-only: forms disabled), `src/server/prospect.ts` (link to it from the prospect page)
- Test: `test/ownerPage.test.ts`, `test/api.test.ts`

- [ ] Step 1: failing tests: signed-in GET shows the three sections with real seeded data; `visitor text is escaped and masked everywhere` (`<script>alert(1)</script> mail me at jo@example.com or +44 20 7946 0123` in a gap wording and a topic wording); answer → item moves to Answered and the bot retrieves it (existing B2 assertion); range kept after an action; sample dashboard: wrong/expired view token → the `/p` 404, `Sample data` badge, no session cookie set, forms disabled, rate-limited.
- [ ] Step 2: implement; green; commit `feat(owner): dashboard with live data and prospect sample (Task 33)`.

### Task 34: End to end, security, report, gate

**Files:**
- Modify: `e2e/features.spec.ts` (or add `e2e/dashboard.spec.ts`), `scripts/e2e-server.ts` (hook creates an owner link for the test), `REPORT.md`, `report/security-scan.md`, `docs/guide/product-handbook.html`, `docs/product-handbook.pdf`, `STATE.md`

- [ ] Step 1: Playwright (fake mode for CI; real mode once for screenshots): digest link → button → dashboard at the clean URL; reload with the cookie; ask a question in the widget, run the topics/gaps job via the hook, see it in the dashboard; answer a gap, ask again in the widget → "From <business>"; sign out everywhere → the old link gives 404; prospect sample dashboard shows the badge; phone viewport screenshot.
- [ ] Step 2: `npm test`, `npm run typecheck`, `npm run build:widget`, fake-mode e2e green.
- [ ] Step 3: `claude-skills:vibe-security` over `git diff build/b2-round1...HEAD` (ids continue after VS-17); fix Critical/High with TDD; Medium/Low if cheap, else REPORT Known gaps.
- [ ] Step 4: REPORT.md section "Owner dashboard" (what it does for a buyer, screenshots, security notes, known gaps); handbook update per CLAUDE.md (features, FAQ "How does the owner sign in?", roadmap, revision row) and `npm run docs:handbook`.
- [ ] Step 5: STATE.md `status: AT_GATE`, `gate: B3`; push; PR `build/b3-dashboard` → `main` titled "Owner dashboard (B3)", body = the REPORT section; notify Idan "B3 dashboard ready: review PR".
