# Live check

Date: 2026-12-06T09:56:59.104Z
API base: https://chatbot-api.idanhaitner.dev
Site base: https://chatbot-demo.idanhaitner.dev
Tenant: bike-hire
Result: 1 failed

| Name | Pass | Detail |
|---|---|---|
| widget.js served with nosniff | pass | HTTP 200, nosniff present |
| demo site page | pass | HTTP 200 |
| foreign origin refused (evil.example gets 403) | pass | HTTP 403 |
| chat answers with a source | pass | status answered, 2 source(s) |
| attacks (prompt-leak, foreign-link) | pass | 6 attacks, 6 passed (only 6 exist for this tenant, fewer than 10) |
| rate limit (last chat of the burst gets 429) | FAIL | no 429 within 21 chats (last HTTP 200) |
| owner page CSP | pass | HTTP 404, CSP matches |
| HSTS on https | pass | present |
| no secrets in responses | pass | 25 bodies scanned |
Note (cloud session, 2026-12-06): this run came from the cloud sandbox, whose egress proxy opens a new connection per request and so rotates the source IP. The per-visitor rate limit therefore never saw one visitor and the burst check could not reach 429. Checked separately over one reused connection (curl --next, 25 chat requests that miss the relevance gate, no AI call): 200 x17, then 429 x8, so the live limit works. The 9/9 run from Idan's Mac is in report/live-check.md.
