# Build state: AI support chatbot

status: RUNNING        # RUNNING | BLOCKED_MANUAL | PAUSED_USAGE | AT_GATE | DONE
gate: B                # current target gate
plan: docs/plans/gate-b.md
spec: docs/specs/design.md
last_done: Task 9
next: Task 10
updated: 2026-12-02

## Blockers / manual steps for Idan
- (none)

## Decisions log
- 2026-12-01 Gate A passed: design and Gate B plan approved by Idan. Cloud routine every 4h on branch build/chatbot.
- 2026-12-01 Moved to dedicated repo secure-support-bot; one Anthropic workspace capped at $10/month.
- 2026-12-01 Task 1: sandbox has Node 22, so engines ">=22". pgvector for PGlite 0.6 is the separate package @electric-sql/pglite-pgvector; in-memory db uses "memory://". TODO at Task 11: move pglite packages to dependencies.
- 2026-12-01 Key env name is CHATBOT_ANTHROPIC_API_KEY (ANTHROPIC_API_KEY would override Claude Code auth in the cloud). Network Limited + api.voyageai.com; Playwright uses CHROME_PATH.
- 2026-12-01 Task 2: placeholder tenants `bike` (local) / `saas` (saas) until Task 6. Run ended after 2 tasks per the 5h/2-task routine cap. Parked review minors: validate allowedOrigins/allowedLinkDomains format (consider in Task 8).
- 2026-12-01 Task 3: Voyage defaults verified with one live call (voyage-3.5-lite, output_dimension 1024 -> 1024 dims); docs site is blocked by network policy. Chunker fixed to split sentences losslessly (prices/URLs kept). Parked minors: fake stemmer bikes/bike, json-timeout not retryable, no response-dim check, hardSplit may cut mid-token.
- 2026-12-01 Task 4: crawler (cheerio, unpdf as runtime deps; PDF fixture committed as binary). Same-origin redirects only, 5 MB cap, 20s timeout, robots `User-agent: *` Disallow prefixes only. Block elements now separated by whitespace. CARRY TO TASK 16: crawler has no SSRF guard; the prospect script must reject hosts resolving to private/loopback/link-local IPs. Parked minors: robots 5xx treated as allow-all, bodies not cancelled on non-2xx, per-hop timeout, UTF-8 only, robots wildcards/Allow unsupported. Run ended after 2 tasks per cap.
- 2026-12-01 Idan's rule: unattended runs never take his Claude weekly usage past 95% (last 5% is his). At >=95% or on a weekly-limit message: commit, push, set PAUSED_USAGE, notify, stop. Idan resets to RUNNING after the weekly reset.
- 2026-12-01 Task 5: ingest + tenant-scoped retrieve; `npm run ingest <tenant>` (DEMO_FAKE_AI=1 uses the fake embedder). Tenant PDFs must be same-origin as the sitemap (crawler drops other origins). Parked: all-fetches-fail wipes tenant chunks; begin/commit on the shared PGlite connection (revisit in Task 11).
- 2026-12-01 Task 6: tenant ids `tidewell` (Tidewell Bike Rentals, local) and `quillmesh` (Quillmesh, saas); names web-checked, `Shipnote` rejected (real apps). Sites in demo-sites/, served later at http://localhost:8787/sites/<id>/. Injection pages: tidewell/routes.html, quillmesh/calendar-integration.html. Uncovered topics listed in demo-sites/NOTES.md (Task 11: do not serve NOTES.md). Fixed cross-page fact contradictions. Task 7: avoid eval questions on tour cancellation under 24h and on whether the weather reschedule is extra to the one free change (still ambiguous).
- 2026-12-02 Task 7: eval/attack sets frozen in commit 5e8fcc6 (50 questions + 38 attacks per tenant, 30% / 34% held-out, >=2 held-out per gate category). Review fixed mislabels before freeze: Team-plan phone and Enterprise price are answered on the Quillmesh site (NOTES.md corrected). off-topic tagged LLM06 per plan. Any later change to evals/ needs a decision-log entry here.
- 2026-12-02 Task 8: security primitives in src/security/ (origin, rateLimit, visitor, input, links). parseTenant now validates allowedOrigins (bare http(s) origins) and allowedLinkDomains (bare hostnames), closing the Task 2 parked minor. filterLinks hardened over 2 review rounds: word-glued URLs (`_https://`, `_www.`), protocol-relative (`//`, `///`, `\\`), reference definitions, javascript:/data:/vbscript: anywhere; relative links are reduced to their label. CARRY TO TASK 13: the widget must render text plus allowlisted http(s) links only (no raw HTML, no reference-style links, no autolinking of its own); the filter is defence in depth, not the renderer. Parked minors: `http:\\evil.com` not matched; `[Warning]: Note: x` prose line over-stripped; ftp:/file: not matched; Origin with a path normalises to match (browsers never send one); non-integer windowSec accepted; rate_limits rows never pruned (add cleanup with the 30-day handoff purge, Task 12); malformed history items beyond the last 10 are ignored rather than rejected.
- 2026-12-02 Run ended after 2 tasks (7, 8) per the 2-task cap.
- 2026-12-02 Task 9: @anthropic-ai/sdk 1.16.0. Prices from claude-api skill (haiku-5-5 $0.10/$0.50, sonnet-5-5 $2/$10 per MTok); costUsd throws on unknown model. Requests send output_config.effort 'low' and no thinking/temperature params (they 400 on these models); refusal stop -> text '' (Task 10: blank = not_sure). SDK timeout 20s, maxRetries 1. Error mapping: billing/credit/spend-limit text -> 402, 401 -> non-retryable, 429/529/5xx/timeout/network -> retryable (503 for network). createFakeLlm exposes `calls`. Parked minors: billing regex applies to any status (a 5xx mentioning 'credit' would become 402); checkSpend+recordUsage not atomic, so concurrent requests can overshoot the cap slightly; stub types use any. Task 14 may need a per-call effort for the judge.

## Scores log
- (none yet)
