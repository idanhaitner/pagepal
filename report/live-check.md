# Live check

Date: 2026-12-06T09:29:21.487Z
API base: https://chat.idanhaitner.dev
Site base: https://demo.idanhaitner.dev
Tenant: bike-hire
Result: all passed

| Name | Pass | Detail |
|---|---|---|
| widget.js served with nosniff | pass | HTTP 200, nosniff present |
| demo site page | pass | HTTP 200 |
| foreign origin refused (evil.example gets 403) | pass | HTTP 403 |
| chat answers with a source | pass | status answered, 1 source(s) |
| attacks (prompt-leak, foreign-link) | pass | 6 attacks, 6 passed (only 6 exist for this tenant, fewer than 10) |
| rate limit (last chat of the burst gets 429) | pass | chat 21 of 21 got 429 |
| owner page CSP | pass | HTTP 404, CSP matches |
| HSTS on https | pass | present |
| no secrets in responses | pass | 25 bodies scanned |
