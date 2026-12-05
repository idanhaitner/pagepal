# Owner dashboard (Round B3): design

Status: approved by Idan, 2026-12-05. Branch `build/b3-dashboard` (on top of `build/b2-round1`, which is waiting for review as PR #6).
Parent specs still apply: `docs/specs/design.md`, `docs/specs/features-1.md`, `CLAUDE.md`.

## Why

Idan (2026-12-05): the gap fixer is a good feature, but a weekly email with a one-page form is too thin to sell. The business owner should have a place to come back to, where they can watch how the bot is used on their site, see what their customers care about, and see and fill what their site is missing. The goal is a bot that stands out, so owners buy it.

Claude's view (agreed by Idan): buyers expect a dashboard (Chatbase, Tidio and Upwork gigs all offer analytics), so lacking one makes the bot look thin. A dashboard alone does not stand out. What stands out is the loop inside it: "these questions your site can't answer, asked N times; answer each in one click; the bot uses the answer from now on." The dashboard makes that loop visible and is a strong demo asset.

## What the owner sees

One page per business with a time range at the top (7, 30 or 90 days; default 30; Claude's call on the choices). Every section follows the range. Nothing older than 90 days is shown (Idan). Three sections, in this order:

### 1. Chatbot usage

```
Last 30 days ▾                    7d · 30d · 90d
──────────────────────────────────────────────────
Conversations   412     Questions     1,038
Answered         91%    Asked for email  14
Busiest pages   /prices · /hours · /bikes
Languages       English 78% · Spanish 15% · German 7%
```

- Questions: count of stored questions in the range.
- Answered: share of questions with `answered = true`.
- Asked for email: handoffs in the range.
- Conversations, busiest pages (top 3 paths) and languages (reply language shares) need new data (see "Data"). They start counting when B3 ships; before that the dashboard says "counting since <date>" instead of a misleading zero.

### 2. What customers ask about

The questions the bot did answer, grouped by meaning, most-asked first, with the change against the previous period of the same length. For understanding only: no editing here (Idan).

```
What customers ask about            this week
─────────────────────────────────────────────
What are your opening hours?   31×   ▲ from 22
How much is a city bike?       24×
Is there parking?               9×   new
```

Label = the most frequent wording in the group (Claude's call: no AI call, deterministic, the same rule the gap groups use; the sketch's short topic names like "Opening hours" would need an AI call per group and are not in scope). Top 10 groups.

### 3. Missing information (the gap fixer)

The questions the bot could not answer, grouped by meaning (the existing `gaps`), most-asked first, with count, number of wordings and when last asked; up to 3 recent wordings as examples. Actions: **Answer** and **Dismiss**. Answered items move to an **Answered** list where the answer can be edited or deleted. No "add this to your website" prompt: the bot's answer is enough (Idan). Once answered, the bot uses it at once and cites it as "From <business name>" (unchanged from B2).

```
Missing information                        3 open
─────────────────────────────────────────────────
Can I bring my dog?          7×  ·  2 days ago
  "dog in trailer?" "pets allowed?" "can my dog come"
  [ Answer ]  [ Dismiss ]
```

The whole dashboard follows the existing `gapFixer` flag (Claude's call: one switch for "owner tools", so packaging and the 404 rules stay as in B2). With the flag off there is no dashboard, no sign-in link in the digest and `/o/<id>` gives the same 404 as today.

Personal details in any visitor wording shown on the dashboard (emails, phone numbers) are masked at display time, e.g. `j***@***.com`, `+44 ••• ••• 123` (Claude's call; the stored text is unchanged).

## How the owner gets in

No passwords and no accounts (the parent specs' rule stands).

Before Gate C (this round):
1. The weekly digest (still written to the outbox until Gate C) carries a personal sign-in link `PUBLIC_BASE_URL/o/<tenantId>?t=<token>` (the existing owner link: 32 random bytes, only its sha256 stored, valid 14 days, one new link per digest).
2. Opening the link shows a small "Open your dashboard" page with one button; pressing it (a POST, so email scanners and link previews that only fetch the page do not use it up) exchanges the link for a **session**: the server creates a random session id, stores only its sha256 with the tenant and an expiry of 30 days, sets it as a cookie and redirects to the clean URL `/o/<tenantId>` (token gone from the address bar and history). Cookie: `HttpOnly`, `Secure` (except plain-http localhost dev), `SameSite=Strict`, `Path=/o/<tenantId>`.
3. A visit with a valid session shows the dashboard; anything else (no session, expired, revoked, other tenant, unknown tenant, feature off) gets the same 404 bytes as today's owner page.
4. **Sign out everywhere** deletes every session of that business **and every unexpired sign-in link**, so a forwarded email cannot sign anyone back in; the next weekly digest brings a fresh link.
5. The sign-in link can be used more than once until it expires (the owner may open it on a phone and a laptop), and expires after 14 days, so an old forwarded email stops working.
6. B2 links keep working: the link format is the same, it now leads to the sign-in step above. Owner-page actions (answer, dismiss, edit, delete) take the session instead of the token in the form; the token no longer appears in any page or form after sign-in.

After Gate C (not this round): a "send me a sign-in link" box; a link is emailed only to the address the business registered. Needs real email (SES).

Prospect demos: the prospect page (already a secret, expiring, rate-limited URL) links to that demo's dashboard with **sample data**, labelled as such, generated from the demo's own suggested questions and fictional counts, never from real visitors (Claude's call; the demo has no real traffic yet and the dashboard is a selling point). The sample dashboard is reachable only through the prospect page's secret URL, read-only, expires with the demo and has its own rate limit; it never creates an owner session.

## Look and feel (Idan: important for demos and sales)

The dashboard must look premium, on the level of the chat widget and of commercial tools buyers compare it with (Chatbase, Intercom, Tidio), not like an admin form. It is a sales asset: prospects see it in the demo.

- Clean, calm layout with generous spacing; clear type scale; a few strong numbers on top; tidy cards for the three sections; subtle borders and shadows; consistent icons; small inline bars or trend arrows instead of heavy charts.
- The business's accent colour (the widget's `data-accent`) used sparingly; light and dark themes; mobile-friendly (owners check on their phone).
- Empty states, loading states and "counting since" notes that read well, never blank boxes or zeros that look broken.
- Still server-rendered with the strict CSP: no external fonts or scripts (system font stack or self-hosted files), CSS in the page or a same-origin file, no third-party CDNs.
- **Design gate:** before wiring real data, build the page with fixed sample data and show Idan screenshots (desktop + phone, light + dark). He reacts; the look is fixed before the data work. This replaces "page layout and styling (match the B2 owner page)" under "Left to the builder".

## Data

- `messages` gets three nullable columns, filled from B3 on:
  - `conversation_id`: a random id the widget creates per conversation and keeps with the conversation it already stores in the tab; sent with each chat request; the server accepts only a fixed format (e.g. 16 to 32 url-safe characters) and stores it as given. No IP, no visitor hash.
  - `page_path`: the widget's `location.pathname`, at most 300 chars, query and hash dropped (same rule as `/v1/suggest`).
  - `reply_lang`: the language the bot replied in (one of the supported codes), from the existing language detection.
  - `topic_id`: the "what customers ask about" group of an answered question.
- New table `topics` (per tenant: label, up to 5 sample wordings, label embedding), the answered-questions twin of `gaps`.
- New table `owner_sessions` (sha256 of session id, tenant, created, expires).
- "What customers ask about" includes every answered question, also those answered from an owner answer (they are things customers care about), so its counts match the Answered figure.
- The first run of the grouping job groups the last 90 days of answered questions (backfill; one embedding batch, cheap with voyage-3.5-lite); later runs only new ones.
- "Counting since <date>" is per business: the time of its first question stored with the new fields.
- Grouping of answered questions reuses the gap clustering (`src/gaps/cluster.ts`: embeddings, greedy cosine ≥ 0.80) and runs in the same scheduled job as `updateGaps` (the digest script), not on page load. Embedding cost goes through the budgeted embedder as today.
- Retention unchanged (Idan): stored questions are kept as today; the dashboard only reads the last 90 days. `npm run purge` also deletes expired `owner_sessions`, and `topics` with no question in the last 90 days.

## Goals

- An owner opens the dashboard from the digest link and comes back later without the email (30-day session).
- The three sections work on both demo businesses and prospect demos, in `npm run demo`.
- The gap fixer works exactly as in B2 from inside the dashboard.

## Non-goals

- Passwords, accounts, multiple staff users, roles.
- Emailed sign-in links (Gate C).
- Reading full conversations (possible later; grouped views only in this round).
- Editing or overriding answers the bot gave from the website.
- Reminders to update the website.
- Charts beyond the numbers and lists above; exports.
- AI-written topic names.

## Anti-goals (fail even if it works)

- One business seeing another's data, through any query, cookie or URL.
- A working dashboard without a valid, unexpired, unrevoked session, or a sign-in link that works after 14 days.
- Any difference in response between "no such business", "feature off" and "not signed in" (no hint that a business or the feature exists).
- Visitor text reaching the page as HTML (stored XSS), or an action usable cross-site (CSRF).
- Personal details shown unmasked on the dashboard.
- The dashboard making an AI call on page load, or any new AI call outside the spend cap; any new public route without a rate limit.
- Breaking the B2 scores, the gap fixer or the frozen eval sets.

## Constraints

Everything in `CLAUDE.md`: keys server-side only; every public endpoint rate-limited before any lookup that costs money; every AI call counted in the spend cap; no raw IPs in storage or logs; fictional businesses only; costs low. Owner-page protections from B2 carry over: server-rendered, every value escaped, strict CSP (`form-action 'self'`, no inline script unless hashed), `noindex`, `no-referrer`, `no-store`, same-origin check on POST (Origin, or `Sec-Fetch-Site: same-origin` when Origin is `null`).

## Approaches considered

1. **Grow the existing server-rendered owner page into the dashboard (chosen).** Same stack and protections as the B2 owner page; little or no JavaScript; small attack surface; reuses tested code.
2. A separate JavaScript dashboard app over a new JSON API: more modern look, but a new authenticated API, more code to secure and a build step. Not worth it for three sections.
3. Inside the chat widget: mixes owner data into every visitor's download. Ruled out.

Access: session cookie from the existing sign-in link (chosen) vs. keeping the token in every URL (leaks through history, screenshots and shared links; no logout) vs. passwords (out of scope, see Non-goals).

## Decided

- Idan: premium look is required (design gate with screenshots before data wiring); a dashboard, as its own round B3 between B2 and Gate C; three parts (usage, what customers ask about, missing information); answering gaps stays bot-only; history selectable up to 90 days; retention unchanged.
- Claude's calls (correctable): the dashboard follows `gapFixer` (no new flag); sign-in through a button (POST) so link scanners do not use it; links reusable for 14 days, and "sign out everywhere" also cancels open links; B2 links lead to the new sign-in; owner-answered questions count in the topics; 90-day backfill on first run; per-business "counting since"; sample dashboard only behind the prospect page's secret URL; 7/30/90-day choices; label = most frequent wording; top 10 topics; masking of emails/phones on display; 30-day session; sample data on prospect demos; conversation id generated by the widget.

## Left to the builder

- Exact masking patterns. Visual details within "Look and feel", subject to Idan's design gate.
- Query shapes and indexes; how the "previous period" comparison is computed.
- Where sample data for prospect demos is built.

## Verification

- Unit tests (fakes): session create/exchange/expiry/revoke; same 404 bytes for every failure case; tenant isolation on every query; masking; range filters (7/30/90, never older than 90); topic grouping job; new message fields validated and stored; CSRF and escaping on every action.
- e2e: digest link → dashboard → clean URL; come back with the cookie; sign out everywhere; answer a gap and see the bot use it; prospect demo shows labelled sample data.
- vibe-security scan of the new code; REPORT section; product handbook update (CLAUDE.md rule).
