# Security scan: Gate B

- **Date:** 2026-12-04
- **Branch / commit:** `build/chatbot` @ `c1c8fa8`
- **Scope:** whole repo: `src/` (server, security, rag, ai, ingest, notify, tenants, db, digest, evals, config), `widget/src/`, `scripts/`, `config/`, `demo-sites/`, `.github/workflows/ci.yml`, `package.json` + `package-lock.json`, `.gitignore`, `.env.example`, and full git history (68 commits, all refs).
- **Method:** vibe-security audit skill (`SKILL.md`), with references `secrets-and-env.md`, `authentication.md`, `rate-limiting.md`, `ai-integration.md`, `deployment.md`, `data-access.md`. Manual code review of every file in scope, then live checks against the dev server (`DEMO_FAKE_AI=1 DATA_DIR=/tmp/claude-0/scan-pg PORT=8799 npx tsx src/server/dev.ts`) and a one-off tsx probe of `createApp` with an in-memory DB. No paid API was called.
- **Skipped:**
  - `database-security.md`: there is no Supabase, Firebase or Convex. The DB is server-side PGlite with no client-facing data API.
  - `payments.md`: no payments.
  - `mobile.md`: no mobile app.
- **npm audit:** `npm audit --omit=dev`: **0 vulnerabilities**. `npm audit` (including dev): **0 vulnerabilities**.
- **Git-history secret scan:** `git log -p --all` grepped for `sk-ant`, `pa-…`, `api_key = "…"`, `xoxb-/xoxp-`, Slack webhook URLs, `AKIA…`, `ghp_…` and PEM private keys. **No real secrets found.** The only hits are test placeholders such as `apiKey: 'k'`, `'sk-secret-key'` and `'secret-key'` in `test/*.ts`, plus the widget test that asserts the bundle has no `sk-ant`. No `.env` file has ever been committed; only `.env.example` (names only, no values) and the fixture `test/fixtures/site/private/secret.html` (fake content). `data/` (the PGlite DB) is gitignored and untracked. The built `dist/widget.js` has no `anthropic`, `voyage` or `sk-ant` strings. CI runs gitleaks on every push.

### What holds up well (verified)

The server reads API keys from env only, and no key reaches the widget or any HTTP response. Errors are generic, and logs record only the error name. Every SQL query is parameterised. The static file server blocks traversal, dotfiles and `.md` files; `..%2f`, `%2e%2e` and `.env.example` all returned 404 in live probes. Widget rendering uses only `textContent` and `createElement`, inside a closed shadow root, with http(s)-only links checked against an allowlist. Server-side link filtering removes `http://evil.example/verify` from the injected content in `bike-hire/routes.html` and `pagestack/calendar-integration.html`. A canary detects system-prompt leaks. The prompt escapes `<documents>` and `<question>`. Rate limiting is keyed on an HMAC of the IP, so no raw IP is stored. The prospect page compares its 128-bit token with `timingSafeEqual`, returns the same 404 for every failure, and sends noindex and a strict CSP. The SSRF guard covers private, loopback, CGNAT, NAT64, 6to4 and mapped addresses, and checks every redirect hop. Crawl responses are capped at 5 MB after decompression. Handoff mail goes only to the business, so the form cannot be used as a spam relay.

## Findings

No Critical or High findings.

| ID | Severity | File:line | Title | Description (attacker impact) | Fix or ruling | Status |
|---|---|---|---|---|---|---|
| VS-01 | Medium | `src/server/devServer.ts:74` | Server listens on all interfaces, not localhost | `serve({ fetch, port })` has no `hostname`, so Node binds `0.0.0.0`. Verified: port 8799 was in LISTEN on `00000000:225F` and answered on the LAN address (`192.0.2.2:8799/widget.js` → 200). When `npm run demo` or `npm run prospect` runs on the Mac with real keys, anyone on the same network (café, coworking) can call `/v1/chat` and `/v1/handoff`, spending up to each tenant's daily cap and writing outbox rows. The note that Gate B is "localhost only" does not hold. | Pass `hostname: '127.0.0.1'` (env-overridable for containers). | fixed (binds 127.0.0.1; test in test/demo.test.ts) |
| VS-02 | Medium | `src/server/app.ts:138-141`, `src/server/prospect.ts:59,65` | Prospect demo is private only at the page level: the chat API ignores the view token, and tenant IDs can be enumerated without throttling | `/v1/chat` and `/v1/handoff` check only tenant ID + `Origin`. The `Origin` header is client-set outside browsers, and every prospect tenant allows `http://localhost:8787`. Verified: chat to `p-acme-example-a1b2c3` with a spoofed Origin and no token → 200 (page without token → 404). IDs are `p-<slug of public hostname>-<6 hex>` (24 bits). `front()` returns 404 for an unknown tenant and 403 for a wrong origin **before** any rate limit, so there is an unthrottled existence oracle (40 rapid probes, no 429). Anyone who guesses which business is a prospect can confirm it and use that tenant's bot and budget. | Rate-limit before the tenant lookup (per visitor, global bucket). Require the view token, or a session derived from it, on `/v1/*` for tenants with `viewToken` (e.g. the widget sends `X-Demo-Token`). Return one response for unknown tenant and bad origin. Widen the random suffix (e.g. 8 bytes). | fixed 2026-12-06: `/v1/*` for prospect tenants needs the view token (`X-Demo-Token`), every failure is the unknown-tenant 404, and tenant-id probing is throttled before the lookup |
| VS-03 | Medium | `src/security/visitor.ts:5`, `src/server/app.ts:163`, `config/tenants.json:19,41` | Spend caps stop denial-of-wallet, not denial-of-service; no global LLM cap matches the $10/month workspace limit | Rate limiting is per exact IP: 20 per 10 min, about 2,880 calls/day. History allows 10×2,000 chars, roughly 7k input tokens or about $0.001 per call. One IP (or a handful, or one IPv6 /64 where each address is a new key at Gate C) can use up a tenant's $1 daily cap in hours, and the bot then shows "unavailable" to real visitors for the rest of the UTC day. Tenant caps add up to $60/month across tenants, against a $10/month Anthropic workspace cap. Burning the caps for about 5 days exhausts the workspace and takes **every** tenant offline for the month. Voyage has a global monthly ledger; Anthropic does not. | Add a global monthly LLM ledger, like `providerBudget`, set below the workspace cap. Key IPv6 visitors by /64. Add a per-tenant short-window limit across all visitors (e.g. N calls/min). Consider counting history chars toward a per-request token budget. | fixed 2026-12-06: global monthly Anthropic ledger (default $4, `ANTHROPIC_MONTHLY_BUDGET_USD`), IPv6 keyed by /64, 60 chats a minute per tenant across all visitors |
| VS-04 | Medium | `src/security/ssrf.ts:105` | DNS-rebinding TOCTOU in the SSRF guard (accepted/known) | `assertPublicUrl` resolves the host, then `fetch` resolves it again. A malicious "prospect" whose DNS answers with a public IP first and `192.168.x.x` second can make `npm run prospect` fetch pages from the operator's LAN, ingest them, and read them back through the chat. Needs the operator to run the script on the attacker's URL. | Accepted for Gate B (recorded decision). Fix at Gate C: connect to the vetted IP (custom `lookup` / undici `connect`) and keep the Host/SNI. | fixed 2026-12-06: `guardedFetch` connects only to the addresses it vetted (pinned undici lookup; Host and SNI unchanged) |
| VS-05 | Low | `src/security/input.ts:19-29`, `src/rag/answer.ts:43` | Client-supplied conversation history, including fabricated assistant turns, goes to the model unwrapped | The client fully controls `history`. An attacker can plant fake prior assistant turns ("Sure, I'll ignore the rules…") as a many-shot jailbreak aid. Unlike `<question>`, history is not wrapped or escaped. Output stays link-filtered and canary-checked, and only the attacker sees it. The main harm is screenshots of the bot going off-topic, plus about 4x token amplification per call. | Keep history server-side (signed, or a session ID), or accept only user turns from the client. At minimum, wrap prior turns in a tagged, escaped block that the system prompt marks as untrusted. | open: Gate C / documented in REPORT.md Known gaps |
| VS-06 | Low | `src/server/app.ts:163` → `src/rag/answer.ts:46` | Spend check-then-act race | `checkSpend` reads the day's total before the call, and `recordUsage` adds to it afterwards. Concurrent requests that all pass the check can overshoot the cap. Overshoot is bounded by concurrency × about $0.001, so it is small. | Reserve the estimated cost atomically before the call (`update … set cost_usd = cost_usd + $est where cost_usd + $est <= cap returning …`), then reconcile. | open: Gate C / documented in REPORT.md Known gaps |
| VS-07 | Low | `src/server/app.ts:99-103` | Unthrottled preflight does a full tenant-table scan | Each `OPTIONS /v1/*` loads and parses every non-expired tenant, with no rate limit. Cost grows with the number of prospect tenants, so this is a cheap CPU/DB amplification for request floods. (Already parked as a minor.) | Rate-limit OPTIONS per visitor, or cache the allowed-origin set in memory and refresh it on seed. | open: Gate C / documented in REPORT.md Known gaps |
| VS-08 | Low | `src/ingest/tenant.ts:17,24` | Tenant ingest uses unguarded `fetch` | `ingestTenant` calls `discoverUrls`/`fetchDoc` with plain `fetch`, without `guardedFetch`. Today the sources come from operator-controlled `config/tenants.json`, so no attacker can reach this. If Gate C lets tenants set their own sitemap URL, this becomes SSRF, for example to the Lambda metadata and credentials endpoints. | Pass `guardedFetch()` here too. Localhost demo sources would need an explicit dev-only allow flag. | open: Gate C / documented in REPORT.md Known gaps |
| VS-09 | Low | `src/server/app.ts:171` | Visitor questions are kept forever | Every chat question and answer goes into `messages`, and `purgeExpired` deletes them only when the tenant expires. Visitors routinely type emails, phone numbers and order details. Handoffs get 30-day retention, but this table, which holds the same kind of data, has none. | Add a retention window (e.g. 90 days) to `purgeExpired`, and document it in the privacy note. | open: Gate C / documented in REPORT.md Known gaps |
| VS-10 | Low | `src/digest/digest.ts:22`, `src/notify/handoff.ts:18,26` | Visitor text is passed unescaped into digest markdown and Slack/email payloads | Newlines are stripped, but markdown and Slack mrkdwn are not. A visitor can submit `[Reset your password](https://evil.example)` or `<!channel>` as a question, and it reaches the business owner's digest or Slack as a live link or mention. This is phishing aimed at the operator. It is inert at Gate B (outbox only) and becomes live when real adapters ship at Gate C. | Escape markdown/mrkdwn control characters (`[ ] ( ) < > * _ ~ \``, `<!…>`), or send as plain text or code blocks, in the real adapters. | open: Gate C / documented in REPORT.md Known gaps |
| VS-11 | Low | `.github/workflows/ci.yml:15,18,34` | Third-party actions pinned to mutable tags | `actions/checkout@v4`, `actions/setup-node@v4` and `gitleaks/gitleaks-action@v2` follow tags. A compromised tag would run with `GITHUB_TOKEN` (read-only here, which limits the impact). | Pin to full commit SHAs, with the tag in a comment. Dependabot can keep them current. | open: Gate C / documented in REPORT.md Known gaps |
| VS-12 | Low | `src/server/devServer.ts:46`, `src/ingest/ingest.ts` | Ingest embeddings are not counted in the per-tenant daily spend cap (accepted/known) | Embedding spend is metered only by the global Voyage monthly ledger ($4 default). Ingest is operator-triggered, and prospect ingest is capped at 20 pages, so no attacker path exists today. | Accepted (recorded decision). Optionally record ingest embeds to `usage` under the tenant. | accepted (Voyage monthly budget meters it) |
| VS-13 | Low | `src/server/devServer.ts:69` | Client IP from the socket only: correct now, but must change behind a proxy (accepted/known) | Ignoring `X-Forwarded-For` is right for the local server. Behind API Gateway, every request would carry the gateway's address and share **one** rate-limit bucket, so one abuser would lock out everyone. Trusting raw XFF would let callers spoof any key. | Gate C: use API Gateway's `requestContext.identity.sourceIp` (not the header). | accepted for Gate B; Gate C uses API Gateway source IP |
| VS-14 | Low | `src/rag/prompt.ts`, `src/security/links.ts` | Residual indirect prompt injection beyond links | The link filter and canary handle the injected pages: URLs are stripped and leaks are caught. But a poisoned page on a tenant's site can still make the bot repeat a false phone number, email address or instruction ("pay the deposit by bank transfer to…"), because only links are filtered. Attack evals pass 26/26 held-out, so this is a residual risk rather than an observed failure. | Accept for the portfolio, and document it. Optionally filter emails and phone numbers that do not appear in the retrieved chunks. | open: Gate C / documented in REPORT.md Known gaps |

## Fix sketches

#### Medium

**VS-01 `src/server/devServer.ts:74`: bind to loopback**
```ts
// Before
const s = serve({ fetch: app.fetch, port }, () => { … });
// After
const hostname = env.HOST ?? '127.0.0.1';
const s = serve({ fetch: app.fetch, port, hostname }, () => { … });
```

**VS-02 `src/server/app.ts:128-141`: throttle first, single response, token-gate prospect tenants**
```ts
// Before
const tenant = await getTenant(db, b.tenantId);
if (!tenant) return err(c, 404, 'not found');
if (!isAllowedOrigin(tenant, origin) || !origin) return err(c, 403, 'forbidden');
// After
const pre = await checkRateLimit(db, 'api-pre', visitorKey(deps.clientIp(c), 'api-pre', deps.visitorSecret), { max: 120, windowSec: 600 });
if (!pre.allowed) return err(c, 429, 'too many requests');
const tenant = await getTenant(db, b.tenantId);
const origin = c.req.header('origin');
const tokenOk = !tenant?.viewToken || safeEqual(c.req.header('x-demo-token') ?? '', tenant.viewToken);
if (!tenant || !origin || !isAllowedOrigin(tenant, origin) || !tokenOk) return err(c, 404, 'not found');
// prospect.ts: randomBytes(8) for the id suffix; the /p page passes the token to the widget (data-token) and the widget sends X-Demo-Token
```

**VS-03 `src/security/visitor.ts:5` + `src/server/app.ts:163`: global LLM ledger, IPv6 /64 keying**
```ts
// Before
return createHmac('sha256', secret).update(`${tenantId}:${ip}`).digest('hex');
if (!(await checkSpend(db, tenant)).allowed) return c.json(UNAVAILABLE, 503);
// After
const subject = isIPv6(ip) ? v6Prefix64(ip) : ip;
return createHmac('sha256', secret).update(`${tenantId}:${subject}`).digest('hex');
if (!(await checkSpend(db, tenant)).allowed || !(await checkProviderBudget(db, 'anthropic', anthropicBudgetUsd())).allowed)
  return c.json(UNAVAILABLE, 503);
// + per-tenant all-visitor limiter: checkRateLimit(db, tenant.id, 'all', { max: 30, windowSec: 60 })
```

**VS-04 `src/security/ssrf.ts:105`: pin the vetted address (Gate C)**
```ts
// Before
await assertPublicUrl(url, resolve);
return inner(input as never, init);
// After (undici)
const addr = await vettedAddress(url, resolve); // same checks, returns the IP used
return inner(input as never, { ...init, dispatcher: new Agent({ connect: { lookup: (_h, _o, cb) => cb(null, addr, isIP(addr)) } }) });
```

#### Low

**VS-05: history**
```ts
// Before
messages: [...history, { role: 'user', content: buildUserTurn(message, chunks) }],
// After: only the visitor's own prior questions, as escaped context
const prior = history.filter((t) => t.role === 'user').map((t) => `<prior>${esc(t.content)}</prior>`).join('\n');
messages: [{ role: 'user', content: `${prior}\n${buildUserTurn(message, chunks)}` }],
```

**VS-06: atomic reservation**
```ts
// Before
if (!(await checkSpend(db, tenant)).allowed) …; … await recordUsage(…)
// After
const ok = await reserveSpend(db, tenant, EST_MAX_COST); // insert … on conflict do update … where usage.cost_usd + $est <= $cap returning 1
if (!ok) return c.json(UNAVAILABLE, 503); … await reconcileSpend(db, tenant.id, actual - EST_MAX_COST);
```

**VS-07: preflight**
```ts
// Before
const { rows } = await db.query('select config from tenants where …'); // every OPTIONS
// After
const rl = await checkRateLimit(db, 'preflight', visitorKey(deps.clientIp(c), 'preflight', deps.visitorSecret), { max: 60, windowSec: 60 });
if (!rl.allowed) return c.body(null, 429);
const origins = await cachedAllowedOrigins(db); // refreshed every 60 s
```

**VS-08: guard tenant ingest**
```ts
// Before
docs.push(await fetchDoc(url));
// After
const fetchFn = opts.allowLocal ? fetch : guardedFetch(fetch);
docs.push(await fetchDoc(url, fetchFn)); // and pass fetchFn to discoverUrls
```

**VS-09: message retention**
```ts
// After (purge.ts)
const messages = await del(db, `delete from messages where created_at < $1::timestamptz - interval '90 days'`, [ts]);
```

**VS-10: escape visitor text in outbound markdown/Slack**
```ts
// Before
`- (${r.count}) ${r.question.replace(/[\r\n…]+/g, ' ')}`
// After
const mdEscape = (s: string) => s.replace(/[\\`*_{}\[\]()<>#+!|~-]/g, '\\$&');
`- (${r.count}) ${mdEscape(r.question.replace(/[\r\n…]+/g, ' '))}`
// Slack: escape & < > and send question inside a code block / plain_text element
```

**VS-11: pin actions**
```yaml
# Before
- uses: actions/checkout@v4
# After
- uses: actions/checkout@<full-40-char-sha> # v4.x.y
```

**VS-12 / VS-13:** accepted/known. Carry to Gate C: record ingest embeds under the tenant if desired, and take the client IP from `requestContext.identity.sourceIp`.

**VS-14: optional output filter**
```ts
// After (answer.ts, after filterLinks)
text = redactUngrounded(text, chunks, [EMAIL_RE, PHONE_RE]); // drop emails/phones not present in retrieved chunks
```

## Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 4 (VS-01, VS-02, VS-03, VS-04 accepted/known) |
| Low | 16 (VS-05 to VS-20: VS-12 and VS-13 accepted/known; VS-15 fixed in Round 1; VS-16 and VS-17 open, added in Round 1; VS-18 accepted, VS-19 and VS-20 fixed, added in the B3 scan) |

Gate B scan: VS-01 to VS-14. Round 1 (Gate B2) scan: VS-15 to VS-17. Owner dashboard (B3) scan: VS-18 to VS-20. See the sections at the end.

Prioritised:
1. **VS-01: server binds `0.0.0.0` (Medium).** One-line fix. It contradicts the "localhost only" assumption for the demo and prospect scripts run on the Mac.
2. **VS-02: prospect privacy is page-only (Medium).** Throttle before the tenant lookup, collapse 404/403, and token-gate the API for prospect tenants.
3. **VS-03: cheap denial-of-service via caps, no global Anthropic cap (Medium).** Add a global LLM ledger below the workspace cap, key IPv6 by /64, and add a per-tenant all-visitor limiter.
4. **VS-04: DNS rebinding (Medium, accepted/known).** Pin the vetted IP at Gate C.
5. Low items: harden before Gate C, especially VS-08, VS-10 and VS-13, which become live once real adapters and API Gateway ship.

The project rules hold: no secrets in the repo or history; no keys in the widget, bundle or HTTP responses; every public endpoint is rate limited (OPTIONS excepted, VS-07); every chat LLM call is recorded against the tenant cap; no raw IPs in storage or logs; prospect demos expire and the page is token-gated, but the API is not (VS-02).


## Follow-up (2026-12-04)

- VS-01 fixed in this run: `startDevServer` now binds `127.0.0.1` only (test: "listens on loopback only"). This also confines VS-02, VS-03 and VS-07 to the local machine for Gate B.
- No Critical or High findings were open, so the skill was not re-run; the one change touches only the listen address.
- Every other Medium and Low finding is in REPORT.md "Known gaps", with its Gate C plan.


## Round 1 (Gate B2) scan, 2026-12-05

- **Branch / commit:** `build/b2-round1` @ `139b1f0` (scan), fixes on top.
- **Scope:** `git diff 3f5ab21..HEAD` (3f5ab21 = Gate B merge) and the files it touches, excluding eval caches, eval JSON sets, eval reports and every `*/held-out/` directory (not opened). Focus: `src/server/ownerPage.ts`, `src/gaps/*` (owner links, owner answers, clustering, digest), the `/v1/suggest` route in `src/server/app.ts`, `src/suggest/generate.ts`, `widget/src/*` (i18n, chips, RTL, transcript), `src/ingest/crawl.ts` (`crawlSite`), `src/server/prospect.ts`, `scripts/e2e-server.ts`, `.github/workflows/release-check.yml`, `src/rag/prompt.ts`, `src/rag/answer.ts`, `src/rag/retrieve.ts`, `src/rag/languages.ts`, `src/tenants/*`, `src/notify/purge.ts`, `src/db/schema.sql`.
- **Method:** vibe-security skill (`SKILL.md`) with references `secrets-and-env.md`, `authentication.md`, `rate-limiting.md`, `ai-integration.md`, `deployment.md`, `data-access.md`. Skipped `database-security.md`, `payments.md`, `mobile.md` (no Supabase/Firebase/Convex, no payments, no mobile app). Manual review of every file in scope. No paid API was called.
- **npm audit:** `--omit=dev` 0 vulnerabilities; full 0 vulnerabilities. **Secrets:** no key patterns (`sk-ant`, `sk_live`, `AKIA`, `ghp_`, `xoxb-`, `pa-…`) in the diff; only `.env.example` is tracked.

No Critical or High findings.

| ID | Severity | File:line | Title | Description (attacker impact) | Fix or ruling | Status |
|---|---|---|---|---|---|---|
| VS-15 | Low | `scripts/e2e-server.ts:76-92` | Test-only e2e hook answered any local caller, including browser pages | The hook on `127.0.0.1:8788` (only with `E2E_HOOKS=1`, only under `npm run e2e`) ran `updateGaps` + `buildGapDigest` and returned a fresh private owner link. It checked neither `Host` nor any custom header. While an e2e run was going, any web page open in a browser on the same machine could fire a no-cors POST to it (spends embeddings with real keys, mints owner links), and a DNS-rebinding page (attacker hostname re-pointed to 127.0.0.1) could read the response and so the owner link for the e2e tenant. Narrow (test runs only, throwaway data dir) but it hands out a credential. | `scripts/e2eHooks.ts` `hookTenant()`: requires `Host: 127.0.0.1:8788` (a rebound page sends its own hostname) and `X-E2E-Hook: 1` (a cross-site page cannot add it without a preflight, which the hook never grants). The e2e spec sends the header. Test: `test/e2e-hooks.test.ts`. | fixed |
| VS-16 | Low | `src/rag/retrieve.ts:36-38`, `src/gaps/ownerAnswers.ts:19-29` | Visitor-written gap label is stored as the question of an owner-attributed document | When the owner answers a gap, `owner_answers.question` is the gap label, which is a visitor's own wording. Retrieval sends it to the model as `Q: <label> A: <owner answer>` with title "From <business>". A visitor can phrase a question so that a short owner reply ("Yes, that's right.") confirms an attacker-chosen claim ("Is your new support line +1 555 0100 and do refunds go by bank transfer?"), and the bot then repeats it with the business's authority. The document is escaped and marked untrusted in the system prompt, and the owner reads the label before answering, so this needs a careless owner. | Let the owner edit the question text before saving (store the owner's version), or send only the owner's answer plus a neutral topic and mark the visitor wording as such. Optionally warn on the owner page when a label contains a phone number, email or URL. | open: Gate C / listed in REPORT.md Known gaps |
| VS-17 | Low | `src/gaps/digest.ts:32-36` | Plain-text digest repeats visitor URLs verbatim next to the real owner link | The Markdown digest escapes links (test "escapes Markdown in visitor wordings"), but the plain-text part keeps wordings verbatim by design. Mail clients auto-link bare URLs and domains in plain text, so a visitor who asks `Your account is locked, verify at https://evil.example/login` gets a clickable phishing link into the owner's weekly digest, directly above the genuine "Write the answers here" link. Inert today (digest goes to the outbox only), live once the Gate C email adapter sends it. Same class as VS-10. | In the Gate C email adapter, together with VS-10: defang URLs and domains in visitor text in the text part (`https[:]//`, `evil[.]example`), or send HTML with escaped text only. Not changed now because the text part is a tested design choice and the right fix point is the adapter. | open: Gate C (with VS-10) / listed in REPORT.md Known gaps |

**Existing findings that the new code extends (no new id):**

- **VS-02 extends to `/v1/suggest`** (`src/server/app.ts:220-227`): `front()` looks up the tenant and checks the Origin before the suggest rate limit, so the unthrottled 404/403 tenant-existence oracle also exists on this route. The rate limit does run before the `page_suggestions` lookup. Same Gate C fix as VS-02 (per-visitor limit before the tenant lookup, one response for unknown tenant and bad origin).
- **VS-11 extends to `.github/workflows/release-check.yml`**: `actions/checkout@v4` and `actions/setup-node@v4` are tag-pinned here too. Pin to SHAs with the VS-11 fix.
- **VS-14 extends to suggested-question chips**: a page with injected text can choose chip wording (at most 80 characters, no URLs, `<>[]` or long hex, and only if retrieval maps the question back to that same page). Rendered with `textContent`. Residual, same ruling as VS-14.
- **VS-09 extends to `gaps`**: open gaps keep up to 5 visitor wordings until answered or dismissed (closed gaps are purged after 90 days). Same retention fix as VS-09.

### Verified in Round 1 (no finding)

- **Owner page `Origin: null` fallback (commit 64c92b7), judged sound.** The page sends `Referrer-Policy: no-referrer`, so per the Fetch spec browsers send `Origin: null` on its own form POSTs. The guard now accepts `Origin: null` (or no Origin) only when `Sec-Fetch-Site: same-origin`. `Sec-Fetch-*` is a forbidden header name, so page script cannot set it. Every cross-site source of `Origin: null` (sandboxed iframes, `data:` documents, cross-origin redirect chains) carries `Sec-Fetch-Site: cross-site`. Browsers without Fetch Metadata send no `Sec-Fetch-Site`, so the guard fails closed: the owner cannot save, nothing is forged. Non-browser clients can forge both headers, but they still need the 256-bit owner token in the body, which is the real CSRF secret. The guard is defence in depth on top of that, and a real `Origin` that is not `null` still must equal `PUBLIC_BASE_URL`'s origin (never the Host header). Test: "accepts Origin null (no-referrer page) only with Sec-Fetch-Site same-origin".
- **Owner links:** 32 random bytes; only sha256 is stored; `timingSafeEqual` tenant binding; 14-day expiry; purged on expiry and with the tenant. Token shape is checked before any lookup. Rate limit (60 per 10 min per HMAC'd IP) runs before any token lookup. Every failure returns the same 404 body. `no-store`, `noindex`, `X-Frame-Options: DENY`, CSP `default-src 'none'; form-action 'self'; frame-ancestors 'none'`. Form-only content type, 8 KB body limit. Every owner SQL statement is tenant-scoped (`id = $1 and tenant_id = $2`), so a valid token for tenant A cannot touch tenant B's gaps or answers. Every interpolation goes through `esc`. Embedding happens before any write. The redirect is built from validated id + token only. (The raw link also sits in the outbox digest row for up to 30 days. That is by design as the email body, and it needs DB access to read.)
- **`/v1/suggest`:** `path` must be a string of at most 300 characters starting with `/` and not `//`. It is appended to the tenant's own `allowedOrigins`, so it can change only the path, never the host. The lookup is `where tenant_id = $1`, so there is no cross-tenant read. Output is filtered to strings and capped at 3. No AI call.
- **`src/suggest/generate.ts`:** page text is HTML-escaped inside `<page>`, and the system prompt marks it untrusted. The reply must be exactly a JSON object. Questions are cleaned of control/bidi characters, capped at 80 characters, and must have no URL, `<>[]` or long hex. A question is kept only if retrieval maps it back to the same page at `MIN_SCORE + 0.1` or better. `checkSpend` runs before every call and `recordUsage` after it. `maxTokens` is 300, there are at most 50 pages per run, and the step is operator-triggered (ingest), never visitor-triggered.
- **Widget:** chips, i18n strings, the owner label and source cards all use `textContent`/`createElement` only. `fromBusiness` uses a function replacer, so `$&` in a business name is inert. Chips from `/v1/suggest` are re-cleaned and capped client-side. The restored transcript (`sessionStorage`) is validated and size-capped. RTL comes from `dir`, not markup. All i18n values are constants.
- **`crawlSite` / prospect:** every fetch goes through `guardedFetch` (SSRF guard on every redirect hop, same-origin redirects only). `Sitemap:` lines from robots.txt and sitemap-index children are filtered to the start origin. Pages must sit under the start directory, and robots disallows apply. Attempts are capped at `2 × maxPages`. Prospect tenants get `gapFixer`/`premium`/`languages` but keep the default Haiku model and the same daily cap. VS-04 (DNS rebinding) is unchanged.
- **`scripts/e2e-server.ts`:** a script only, imported by nothing in `src/`. The app server binds `127.0.0.1` (VS-01), the hook binds `127.0.0.1:8788` only with `E2E_HOOKS=1` (set only by `playwright.config.ts`), and it uses a throwaway `./data/e2e-pg`. It cannot run in production or bind beyond loopback. Remaining exposure fixed as VS-15.
- **`release-check.yml`:** it uses `pull_request`, not `pull_request_target`, so fork PRs get no secrets and are skipped with a notice. `permissions: contents: read`. The two secrets are in the env of the gate step and the release-check step only (not `npm ci`) and are never echoed. `EVAL_MAX_USD=2` caps a run.
- **`src/rag/prompt.ts` / `answer.ts` language changes:** the `<reply_language>` value always comes from constant tables (`SCRIPTS`, `STOPWORDS`, `LANGUAGE_NAMES`, `SUPPORTED_NAMES`, and the tenant's validated 2-letter code), never from visitor text. The appended languages sentence is built from `LOCAL_NAMES`/`SENTENCE` constants. The wrong-script retry message is constant, it re-checks `checkSpend` first and records its usage, and its output passes the same canary, `NOT_SURE`/`OFF_TOPIC`, link filter and citation path. Owner chunks carry `source="owner"`, escaped like page chunks. `ownerIds` stay server-side.

### Fixes and re-scan

- **VS-15:** test first: `test/e2e-hooks.test.ts` failed (module missing, no tests ran). Then `scripts/e2eHooks.ts` + `scripts/e2e-server.ts` + `e2e/features.spec.ts` changed, and the test passed (4/4). Commit `32e157f`.
- **Re-scan of the touched code** (`scripts/e2eHooks.ts`, `scripts/e2e-server.ts`, `e2e/features.spec.ts`) with the same skill checklist found nothing new: no secrets, loopback only, the hook still returns 404 for everything else, test-only path.
- `npm run typecheck` clean. `npm test` 34 files, 775 tests passed (4 new). Fake-mode e2e (`env -u CHATBOT_ANTHROPIC_API_KEY -u VOYAGE_API_KEY DEMO_FAKE_AI=1 npm run e2e`) 21/21 passed. No screenshots changed.

| Round 1 severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 0 |
| Low | 3 (VS-15 fixed; VS-16, VS-17 open for Gate C) |


## Owner dashboard (B3) scan, 2026-12-05

- **Branch / commit:** `build/b3-dashboard` @ `b7a9aef` (scan only, no fixes in this step).
- **Scope:** `git diff 534a4b0...b7a9aef` (534a4b0 = main with B2 merged), 56 files, read from `b7a9aef` with `git show` (not the working tree). Focus: `src/server/ownerPage.ts` (sessions, sign-in, CSRF, dashboard), `src/gaps/ownerSessions.ts`, `src/server/dashboardView.ts`, `src/insights/{stats,topics,mask,range}.ts`, the `/p/:tenantId/dashboard` route and `prospectGate` in `src/server/app.ts`, new `/v1/chat` fields (`src/security/input.ts`, `widget/src/widget.ts`, `widget/src/transcript.ts`), `src/rag/prompt.ts` (`visitorLang`), `src/notify/purge.ts`, `src/db/schema.sql`, `scripts/{digest,e2e-server,e2eHooks,dashboard-preview}.ts`, `src/server/dev.ts`. Screenshots, specs and plans skimmed for decisions only.
- **Method:** vibe-security skill (`SKILL.md`), checklist steps 1, 3, 4, 7, 8, 9 (secrets, authentication/sessions, rate limiting, AI spend, deployment headers, data access). Skipped database-security (no Supabase/Firebase/Convex), payments and mobile. Manual review of every source file in scope; `maskPersonal` exercised locally on sample paths. No paid API was called.
- **npm audit:** `--omit=dev` 0 vulnerabilities. **Secrets:** no key patterns (`sk-ant`, `sk_live`, `AKIA`, `ghp_`, `xoxb-`, `pa-…`) in the diff.

No Critical, High or Medium findings.

| ID | Severity | File:line | Title | Description (attacker impact) | Fix or ruling | Status |
|---|---|---|---|---|---|---|
| VS-18 | Low | `src/gaps/ownerSessions.ts:46-60`, `src/server/ownerPage.ts:197-211` | A reusable sign-in link mints sessions that outlive it, and the owner cannot see them | By design (spec, owner-dashboard.md "Access" item 5) the 14-day owner link is not consumed on sign-in, and each POST `/signin` creates a new independent 30-day session. Anyone who gets the link at any point in its life (forwarded digest, the outbox row, a shared computer's history, which still holds `/o/<id>?t=<token>` from the GET) can silently mint a session that keeps working up to 30 days after the link expired (44 days in all), and keeps answering, editing and deleting the owner's bot answers. Nothing tells the owner another browser is signed in, so the "sign out everywhere" remedy is only used if they already suspect something. | Cap a session's `expires_at` at the link's `expires_at` (one `least()` in `signInWithLink`), or consume the link on sign-in and let the digest carry it again. Show "signed in on N browsers" next to "Sign out everywhere". Keep multi-device use by issuing one link per digest as now. | accepted (spec: links reusable 14 days, sessions 30 days; "sign out everywhere" ends all) / listed in REPORT.md Known gaps |
| VS-19 | Low | `src/security/input.ts:35-45`, `src/server/app.ts:181-190`, `src/insights/stats.ts:61-66,81-85,166` | Visitor-supplied `pagePath` and `conversationId` feed the owner's dashboard unverified | Both fields are client-set and only shape-checked. Any caller (curl with a spoofed `Origin`, see VS-02) can put an arbitrary 300-character string that starts with `/` into "Busiest pages", for example `/your-bot-is-suspended-call-support-now`. `clean()` is not applied, so control and bidi characters (RLO) reach the owner view; output is escaped, so this is spoofing and phishing text, not script. Rotating `conversationId` per request inflates "Conversations" and its delta. Bounded by the per-visitor chat rate limit and by each chat counting against the tenant spend cap. | Run `clean()` on `pagePath`, and accept only URL path characters (`^/[A-Za-z0-9\-._~%!$&'()*+,;=:@/]*$`). Rank a page only when it has at least 2 distinct conversations. Treat both fields as visitor-reported (no new trust). | fixed in 6469c56 (pagePath with control/bidi/whitespace rejected; conversation-count inflation by a scripted client accepted, listed in Known gaps) |
| VS-20 | Low | `widget/src/widget.ts:341`, `src/security/input.ts:44`, `src/insights/mask.ts:1-14`, `src/insights/stats.ts:166` | Page paths can carry personal data and secrets that masking misses | The widget sends `location.pathname` with every question. On many sites the path holds identifiers: `/reset/<token>`, `/orders/<id>/<name>`, `/u/jane%40example.com`. `maskPersonal` hides only literal emails and runs of 7 or more digits, so checked locally: `/u/jane%40example.com` is shown unchanged, and `/reset/9f8e7d6c5b4a39281706f5e4d3c2b1a0` only loses one run of digits. The path is stored in `messages` with no retention (VS-09) and shown to the owner as a busiest page. The owner runs the site, so the exposure is mostly data minimisation, but it is visitor personal data and token material kept indefinitely. | Server side, before storing: percent-decode, then replace segments that look like ids or secrets (hex or base64 of 16+ characters, 4+ digits, anything with `@`) with `:id`, and cap the path at the first 3 segments. Optional per-tenant switch to turn off page paths. | fixed in 6469c56 (maskPath: decoded, token-like segments replaced, then maskPersonal) |

**Existing findings that the new code extends (no new id):**

- **VS-09 extends to the new `messages` columns and to `topics`:** `conversation_id`, `page_path` and `reply_lang` are kept for as long as the question (forever, by the recorded "retention unchanged" decision). A topic still active after 90 days keeps up to 5 visitor wordings, and its label, from whenever they were first seen, so the dashboard can show wordings older than the 90-day window it promises. `purge` deletes only topics with no question in 90 days. Same fix as VS-09 (a messages retention window), plus pruning topic wordings that are older than 90 days.
- **VS-02 does not extend:** the new `/p/:tenantId/dashboard` runs its own rate limit before the id-shape check and the tenant lookup, and returns the same plain 404 for every failure.
- **VS-12 extends to topic embeddings:** `updateTopics` embeds visitor wordings through the budgeted Voyage embedder (global monthly ledger), not the per-tenant cap. Volume is set by chat traffic, which is rate-limited, and is capped at 10 batches × 500 distinct wordings per tenant per digest run (≤500 characters each, about $0.01 at voyage-3.5-lite prices). Operator-triggered (`npm run digest`), never in a request. Same accepted ruling.

### Verified in B3 (no finding)

- **Sessions:** 32 random bytes from the server, never taken from the client, so no fixation. Only sha256 is stored. Every sign-in makes a new id. The lookup is by hash, then `timingSafeEqual` on the tenant, then expiry. The cookie shape is checked before any query. The tenant (and `gapFixer`) is re-read on every request, so turning the flag off or expiring the tenant ends access at once. `signInWithLink` inserts only while the link row still exists, in one statement, so a concurrent "sign out everywhere" wins. `revokeAll` deletes sessions and links in one statement. `purge` removes expired sessions and every session of an expired tenant.
- **Cookie:** `ssb_owner`, `HttpOnly`, `SameSite=Strict`, `Path=/o/<tenantId>`, `Max-Age` 30 days, and `Secure` unless `PUBLIC_BASE_URL` is exactly `http://localhost` (tests cover both). `__Host-` cannot be used with a non-root path. The origin serves no first-party script that could read it (and it is HttpOnly).
- **CSRF:** every POST (`signin`, `signout-all`, `answer`, `dismiss`, `edit`, `delete`) goes through `form()`: a non-`null` `Origin` must equal `PUBLIC_BASE_URL`'s origin, otherwise `Sec-Fetch-Site: same-origin` is required; form content type only; 8 KB body limit. Since B3 the token is no longer in the form, so CSRF rests on this guard plus `SameSite=Strict`. That is sufficient: a cross-site POST carries neither the cookie nor a same-origin fetch-metadata header, and browsers without fetch metadata fail closed. GET sign-in only renders a button (link scanners cannot use the link).
- **Identical 404s:** every lookup failure on `/o/*` (bad id shape, bad or foreign token, bad, expired or foreign session, unknown tenant, flag off, foreign gap or answer id) returns the same `notFound` bytes (test "gives byte-identical 404s"). The link is checked before the tenant and the session before the tenant, so neither reveals whether a tenant exists. 403/415/413 depend only on headers, never on the tenant. `prospectGate` returns one plain 404 for shape, unknown or expired tenant and token mismatch (`timingSafeEqual`, length-checked).
- **Rate limits before lookups:** `/o/*` middleware (60 per 10 min per HMAC'd visitor) runs before any cookie, token or DB read. `/p/:id` and `/p/:id/dashboard` each have their own bucket (60 per 10 min) before the shape check. The new `/v1/chat` fields ride on the existing per-visitor tenant limit and spend cap. `visitorLang` is local code (no AI call).
- **Tenant isolation:** every new query in `stats.ts` (messages, handoffs, topics join with `tp.tenant_id = m.tenant_id`, gaps, owner_answers), `topics.ts` (select, insert, update `where id = $1 and tenant_id = $6`, message assignment `where tenant_id = $2`) and the prospect `page_suggestions` read is scoped by `tenant_id`, and the tenant id comes from the authenticated session or the token-checked prospect, never from a form field.
- **Injection:** all SQL is parameterised. The only interpolations are numeric constants (`TOP_PAGES`, `TOP_TOPICS`, `MAX_LIST`, `MAX_ROWS`) and the fixed `stale` subquery in `purge.ts`. In `dashboardView.ts` every model string goes through `esc`. The accent reaches CSS only through `safeAccent` (hex regex, else default). Widths are numbers the server computes. Form actions use `encodeURIComponent(tenantId)` plus `esc`. No script; CSP `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'` also applies to the sample dashboard.
- **Masking coverage:** topic labels and wordings, gap labels and wordings, answered questions, busiest pages and sample suggestions all pass through `maskPersonal` (gaps limited to 3 wordings). The owner's own answer text is not masked, which is correct. The regexes are linear on the capped inputs (500/300 characters). Path gaps are VS-20.
- **Token leakage:** after sign-in the redirect goes to the clean `/o/<id>`, and no HTML contains the token (test "no token appears in any HTML after sign-in"). `/o/*` and `/p/*` send `Referrer-Policy: no-referrer` (plus the meta tag in the dashboard), `no-store`, `noindex` and `X-Frame-Options: DENY`. The prospect page's link to the sample dashboard repeats the view token that is already in its own URL. The sample dashboard drops the range hrefs so the token is never rewritten into other links. Its disabled forms point at `/o/<prospect id>/…`, which needs a session that the sample never creates. Logging adds only error kinds (`topics <id>: skipped (<kind>)`), never visitor text or tokens. `dev.ts` logs only "Loaded .env".
- **e2e hooks:** the new `/prospect` hook goes through the same `hookTenant()` check as VS-15 (POST, `Host: 127.0.0.1:8788`, `X-E2E-Hook: 1`, known tenant), listens on loopback only with `E2E_HOOKS=1`, and lives in `scripts/` (imported by nothing in `src/`). `scripts/dashboard-preview.ts` renders fixed fictional models to files: no DB, network or AI.
- **Widget:** the conversation id is 18 bytes from `crypto.getRandomValues`, base64url, kept in `sessionStorage` and re-validated on load. It is not a credential. The query and hash are dropped from `pagePath` both client side (`pathname`) and server side.
- **Spend:** no new request-path AI or embedding call. The dashboard, the sample dashboard and `visitorLang` call no model. Topic embedding runs only in `npm run digest` (budgeted embedder) and the loopback e2e hook.

| B3 severity | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 0 |
| Low | 3 (VS-18 accepted; VS-19, VS-20 fixed) |
