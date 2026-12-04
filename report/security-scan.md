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
| VS-02 | Medium | `src/server/app.ts:138-141`, `src/server/prospect.ts:59,65` | Prospect demo is private only at the page level: the chat API ignores the view token, and tenant IDs can be enumerated without throttling | `/v1/chat` and `/v1/handoff` check only tenant ID + `Origin`. The `Origin` header is client-set outside browsers, and every prospect tenant allows `http://localhost:8787`. Verified: chat to `p-acme-example-a1b2c3` with a spoofed Origin and no token → 200 (page without token → 404). IDs are `p-<slug of public hostname>-<6 hex>` (24 bits). `front()` returns 404 for an unknown tenant and 403 for a wrong origin **before** any rate limit, so there is an unthrottled existence oracle (40 rapid probes, no 429). Anyone who guesses which business is a prospect can confirm it and use that tenant's bot and budget. | Rate-limit before the tenant lookup (per visitor, global bucket). Require the view token, or a session derived from it, on `/v1/*` for tenants with `viewToken` (e.g. the widget sends `X-Demo-Token`). Return one response for unknown tenant and bad origin. Widen the random suffix (e.g. 8 bytes). | open: Gate C (mitigated at Gate B by VS-01: server reachable from localhost only) |
| VS-03 | Medium | `src/security/visitor.ts:5`, `src/server/app.ts:163`, `config/tenants.json:19,41` | Spend caps stop denial-of-wallet, not denial-of-service; no global LLM cap matches the $10/month workspace limit | Rate limiting is per exact IP: 20 per 10 min, about 2,880 calls/day. History allows 10×2,000 chars, roughly 7k input tokens or about $0.001 per call. One IP (or a handful, or one IPv6 /64 where each address is a new key at Gate C) can use up a tenant's $1 daily cap in hours, and the bot then shows "unavailable" to real visitors for the rest of the UTC day. Tenant caps add up to $60/month across tenants, against a $10/month Anthropic workspace cap. Burning the caps for about 5 days exhausts the workspace and takes **every** tenant offline for the month. Voyage has a global monthly ledger; Anthropic does not. | Add a global monthly LLM ledger, like `providerBudget`, set below the workspace cap. Key IPv6 visitors by /64. Add a per-tenant short-window limit across all visitors (e.g. N calls/min). Consider counting history chars toward a per-request token budget. | open: Gate C (global LLM ledger, /64 keying; Gate B server is localhost-only) |
| VS-04 | Medium | `src/security/ssrf.ts:105` | DNS-rebinding TOCTOU in the SSRF guard (accepted/known) | `assertPublicUrl` resolves the host, then `fetch` resolves it again. A malicious "prospect" whose DNS answers with a public IP first and `192.168.x.x` second can make `npm run prospect` fetch pages from the operator's LAN, ingest them, and read them back through the chat. Needs the operator to run the script on the attacker's URL. | Accepted for Gate B (recorded decision). Fix at Gate C: connect to the vetted IP (custom `lookup` / undici `connect`) and keep the Host/SNI. | accepted for Gate B; Gate C pins the vetted IP |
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
| Low | 10 (VS-05 to VS-14, of which VS-12 and VS-13 are accepted/known) |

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
