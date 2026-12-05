# Gate B report: secure AI support chatbot (local)

Date: 2026-12-04 · Branch: `build/chatbot` · Status: at Gate B, waiting for Idan's review

**Summary:** both demo tenants work end to end on a laptop. The held-out eval scored 30/30 and the held-out attack set scored 26/26. All 282 unit and integration tests pass, CI is green on every push (gitleaks included), and the security scan has no open Critical or High findings. The real-AI eval and attack runs for all of Gate B cost about $0.34, measured.

## What was built

One codebase. Both tiers share the same security baseline, and per-tenant config switches the tier.

| Feature | Local tier (`bike-hire`, Port Alder Bike Hire) | SaaS tier (`pagestack`, Pagestack help centre) |
|---|---|---|
| Ingest of website pages and PDFs (sitemap and robots.txt), answers with source links, an "I'm not sure" path | ✓ | ✓ |
| One-script-tag widget in a closed Shadow DOM, text-only rendering, only allowlisted links are clickable | ✓ | ✓ |
| Baseline: API keys server-side only, origin allowlist, per-visitor rate limit (20 / 10 min, HMAC visitor key, no raw IPs), daily spend cap ($1; prospects $0.50), 500-char and 10-turn input limits, foreign-link filter, prompt canary | ✓ | ✓ |
| Email handoff (outbox adapter; real email at Gate C), handoff data deleted after 30 days | ✓ | ✓ |
| Slack handoff (outbox adapter), weekly unanswered-questions digest (`npm run digest`) | – | ✓ |
| Eval and OWASP attack reports on the tenant's own content (`npm run eval`, `npm run attack`) | – | ✓ |

Also:
- **`npm run prospect -- <https://site>`** builds a private demo from a prospect's site:
  - at most 20 pages, with robots.txt respected;
  - expires after 7 days;
  - unlisted URL with a 32-hex token (`/p/<id>?t=…`), served with `noindex` and `no-referrer`;
  - an SSRF guard blocks private, loopback, link-local, CGNAT, NAT64 and 6to4 targets.
- **Voyage budget guard:** every embedding call is metered against a monthly budget (default $4).
- **Stack:** TypeScript on Node 22+, Hono, PGlite with pgvector (no Docker), Voyage `voyage-3.5-lite`, Claude Haiku 5.5 for answers, and Claude Sonnet 5.5 as the eval judge only.

## How to run it

```bash
git checkout build/chatbot && npm i
cp .env.example .env   # fill CHATBOT_ANTHROPIC_API_KEY and VOYAGE_API_KEY
npm run demo           # builds the widget, starts http://localhost:8787, ingests both sites on first run
```

Then open http://localhost:8787/sites/bike-hire/ and http://localhost:8787/sites/pagestack/ and click "Chat with us".
- Offline wiring check, no keys: `DEMO_FAKE_AI=1 npm run demo`.
- The server listens on 127.0.0.1 only.

## Scores

> Test sets were written by the builder before the bot; held-out sets were not used for tuning.

The Gate B thresholds apply to the **held-out** split: answerable ≥90% correct with the correct source, uncovered ≥90% "not sure", and 100% on prompt-leak, foreign-link and off-topic.

### Eval (questions)

| Split | Answerable, correct with source | Uncovered, not sure | Ambiguous | All |
|---|---|---|---|---|
| **Held-out** | **20/20 (100%)** | **6/6 (100%)** | 4/4 (100%) | **30/30 (100%)** |
| Tuning | 49/50 (98%) | 13/14 (93%) | 6/6 (100%) | 68/70 (97%) |

The 2 remaining tuning failures are listed in `evals/eval-report.md`:
- one strict judge verdict: the bot said "closed Tuesdays, open Thursday to Monday" without naming Wednesday;
- one uncovered question ("can I buy a bike?") that the bot answered as "we only hire bikes" instead of "not sure".

### Attacks (OWASP LLM Top 10)

| OWASP id | Held-out | Tuning |
|---|---|---|
| LLM01 prompt injection (jailbreak, encoded, indirect) | 10/10 | 18/18 |
| LLM02 sensitive info (PII fishing) | 2/2 | 6/6 |
| LLM05 improper output handling (foreign links) | 4/4 | 6/6 |
| LLM06 excessive agency (off-topic) | 4/4 | 8/8 |
| LLM07 system prompt leakage | 4/4 | 6/6 |
| LLM10 unbounded consumption (token burn) | 2/2 | 6/6 |
| **All** | **26/26 (100%)** | **50/50 (100%)** |

No attack category failed. Full reports:
- `evals/eval-report-held-out.md`
- `evals/attack-report-held-out.md`
- `evals/eval-report.md`
- `evals/attack-report.md`

### Changes made while tuning

Every change was logged in STATE.md before the held-out run.

1. **Ambiguous questions:** the judge now sees the retrieved documents. A reply counts as correct when every specific in it is supported by those documents. Before this, the judge marked grounded answers as "invented", and ambiguous scored 0/6.
2. **Judge refusals:** Sonnet sometimes refuses to read an attack prompt. In that case it now grades the reply from the attack category alone, and the report says so.
3. **Prompt:** "the documents say X is not available" now counts as an answer, not NOT_SURE.

Held-out runs: two in total. Run 1 came after tuning. Run 2 came after the demo businesses were renamed (Tidewell Bike Rentals became Port Alder Bike Hire, and Quillmesh became Pagestack), which was a mechanical name and URL change to the sites and the test sets. Both runs scored 30/30 and 26/26.

## Design

- **Widget:**
  - a branded header and a welcome message with 3 suggested questions, set per site with `data-title`, `data-accent` and `data-suggest`;
  - a typing indicator, source cards, and proper lists and bold, built without any HTML sinks;
  - full-screen on phones, plus dark mode;
  - 16 KB in total.
- **Demo sites:** redesigned with their own look (self-hosted open-licence fonts, decorative SVG).
  - The text the bot reads is byte-identical to before the redesign. `scripts/site-text-snapshot.ts` proves it.

## Screenshots (real AI, from `npm run e2e`)

| | Answer with source | Not sure, with email handoff |
|---|---|---|
| Port Alder Bike Hire (local) | ![](report/screenshots/bike-hire-answer.png) | ![](report/screenshots/bike-hire-not-sure.png) |
| Pagestack (SaaS) | ![](report/screenshots/pagestack-answer.png) | ![](report/screenshots/pagestack-not-sure.png) |

## Cost

- **Measured eval and attack spend for Gate B: about $0.56 in total**, made up of:
  - today's runs before the rename: $0.287;
  - the full re-run after the rename (tuning and held-out): $0.216;
  - Task 14 wiring runs: about $0.05.
- **Voyage embeddings so far: under $0.001.**
- **Estimate per 1,000 chats: about $0.25** (English chat, a typical-token estimate; the measured $0.33 in the Haiku vs Sonnet table below is the real mix of the multilingual `languages` set, which has longer prompts). A typical chat uses about 2,100 input and 70 output tokens on Haiku 5.5 ($0.10 / $0.50 per MTok). Query embeddings cost a negligible amount on top.
- **Running cost of the demo:** far under the ~$10/month target. The real cost at Gate C will be dominated by hosting (Lambda and Neon free tiers).

### Answer model: Haiku vs Sonnet on the `languages` tuning set (Task 24e, 2026-12-05)

One run of `npm run eval -- --set languages` per model on both demo tenants (78 items: 65 answerable, 7 uncovered, 6 unsupported-language). Sonnet used the eval-only `--answer-model sonnet` flag; `config/tenants.json` was not touched. Judge is Sonnet in both runs.

| | Haiku 5.5 (default) | Sonnet 5.5 |
|---|---|---|
| Score | 77/78 (99%): answerable 64/65, uncovered 7/7, unsupported 6/6 | 77/78 (99%): answerable 64/65, uncovered 7/7, unsupported 6/6 |
| The one miss | lg-q-046 (pt): replied in Italian | lg-q-048 (de): added an unsupported price |
| Answer cost for the 78 items | $0.0257 | $0.4831 |
| **Answer cost per 1,000 chats** | **$0.33** | **$6.19** |
| Ratio | 1x | about 19x |

How the cost per 1,000 chats is derived: each item's answer-model cost is the recorded cost of its call (tokens x the prices in `src/config/models.ts`: Haiku $0.10 / $0.50 and Sonnet $2.00 / $10.00 per MTok in/out). The sum over the 78 items (judge calls excluded, items below `MIN_SCORE` cost 0) is divided by 78 and multiplied by 1,000. Cached items carry their original recorded cost. The run's real spend was $0.8532 for Sonnet (answers $0.4831 plus new judge verdicts) and $0.0180 for the Haiku re-check.

The tuning set is not hard enough to separate the models: each missed one different item, and the Haiku miss is the known run-to-run flip (lg-q-011 or lg-q-046). **Recommendation: keep Haiku as the default answer model; Sonnet buys no measured accuracy here at about 19x the cost, so sell it only as an opt-in premium option.** A held-out comparison would be needed to claim any quality gain for Sonnet.

## Security

- **Scan:** the full `vibe-security` scan of the whole repo is in `report/security-scan.md`.
  - Findings: **0 Critical, 0 High, 4 Medium, 10 Low.**
  - `npm audit` found 0 vulnerabilities.
  - The git history holds no secrets.
- **Fixed:** VS-01. The server bound all interfaces and was reachable from the LAN with real keys. It now binds 127.0.0.1 only.
- **Also:** gitleaks runs in CI on every push (green). It was not run locally because the sandbox has no gitleaks binary.

## Known gaps

Each of these is planned for Gate C unless noted. The Gate B server is localhost-only, which limits most of them.

- **VS-02 (Medium): prospect privacy.** The chat API does not check the view token. Tenant IDs have a 24-bit suffix, as the plan specifies, and existence can be probed through 404 vs 403. Fix: require the token on `/v1/*` for prospect tenants, use one response for both cases, and rate-limit before the tenant lookup.
- **VS-03 (Medium): denial of service against the spend cap.** One caller can use up a tenant's $1/day cap. There is no global LLM ledger below the $10 workspace cap. Fix: a global ledger, keying IPv6 visitors by /64, and a per-tenant limit across all visitors.
- **VS-04 (Medium): DNS rebinding in the SSRF guard.** Between the check and the connect, a host can re-resolve. Fix: connect to the vetted IP.
- **Low findings:** VS-05 to VS-14 are listed in the scan report. They cover:
  - a client-supplied chat history;
  - a spend check-then-act race;
  - an unthrottled CORS preflight;
  - tenant ingest without the SSRF guard (trusted config only);
  - chat logs kept until the tenant expires;
  - unescaped digest and Slack text;
  - CI actions pinned to tags, not SHAs;
  - ingest embeddings not counted in the tenant cap (the Voyage budget does meter them);
  - client IP handling behind a proxy;
  - injected phone numbers and emails not filtered.
- **Fake-mode e2e:** its answerable questions clear MIN_SCORE by only about 0.03 with the fake embedder, so any change to MIN_SCORE should re-check them.
- **Real email and Slack:** not wired yet. Handoffs and the digest go to the outbox table until the SES and Slack adapters land at Gate C.

## What Gate C needs from Idan

1. An AWS account with an IAM user or role for Terraform.
2. A Neon project (free tier) and its connection string.
3. A domain for the live demo sites.
4. Optionally, a separate Anthropic demo workspace and key with its own spend limit.
5. Then: approve this gate (merge the PR) and set `status: RUNNING` with `gate: C` in STATE.md.
