# PagePal

![PagePal: an AI support widget that answers from a business's own pages](report/cover.png)

An AI support chat widget that answers website visitors from a business's own pages and documents, and is protected against abuse: prompt injection, runaway AI bills, key leaks and spam. One script tag adds it to a site.

**Live demo** (fictional businesses, nothing real):
- Port Alder Bike Hire (small-business tier): https://chatbot-demo.idanhaitner.dev/sites/bike-hire/
- Pagestack help centre (startup tier, docs + Slack handoff + weekly digest): https://chatbot-demo.idanhaitner.dev/sites/pagestack/
- Kirihama-tei, a restaurant whose site and menus are only in Japanese, including a photographed chalkboard menu; ask in English or Spanish: https://chatbot-demo.idanhaitner.dev/sites/kirihama/
- API and widget host: https://chatbot-api.idanhaitner.dev

A short write-up is in [`docs/writeup.md`](docs/writeup.md).

## What it does

- Answers only from the business's own site and PDFs, cites the page it used, and says "not sure" (with an email handoff) instead of guessing.
- Replies in the visitor's language on the premium tier: English, Spanish, French, German, Portuguese, Italian, Dutch and Arabic (right-to-left), even when the site itself is in another language.
- Reads photographed menus, price boards and scanned PDFs on the premium tier (Claude vision at ingest time, capped per run), so content that exists only as a picture can still be answered and cited.
- Handles dietary and allergy questions carefully: a dish is called vegan, halal or gluten-free only when the site says so, and every allergy answer adds a fixed "confirm with staff" note and the email handoff.
- Sends owners a weekly digest with a private link to a dashboard: usage, what visitors ask, and a one-box form to answer questions the bot could not. The bot then uses that answer and labels it as from the business.
- Matches the host site: colour, fonts, logo and position come from script-tag options, and a helper suggests them from the site's own CSS.
- Two tiers from one codebase: **local** for small businesses, **SaaS** for startups (docs re-sync, Slack handoff, eval and attack reports on their own content).

## Install on your site

1. Add one line to your site:
   ```html
   <script src="https://<bot-host>/widget.js" data-tenant="<your-id>" data-api="https://<bot-host>" defer></script>
   ```
2. Provide your site URL or sitemap, plus any PDFs.
3. List the domains the widget may run on, and the domains answers may link to.
4. Give a support email address for handoffs (and, on the SaaS tier, a Slack webhook URL).

`data-tenant` and `data-api` are required: without them the widget does not load.

**Look and feel.** Add any of `data-title="<chat title>"`, `data-suggest="<question>|<question>|<question>"` (starter questions), `data-accent="#rrggbb"`, `data-font="page"` (use your site's own font), `data-heading-font="<family>"`, `data-logo="<square PNG/JPEG/WebP/ICO on your own site>"` and `data-position="left|right"`. `npm run brand -- <https://your-site>` reads these from your site (static HTML and CSS only: no JavaScript run, no AI call) and prints a suggested tag to review.

**Languages.** Multilingual answers are a premium feature (`premium: true` in the tenant config, required for `languages: true`, `imageIngest: true` and the Sonnet answer model). In an unsupported language the bot answers in the site language and says which languages it supports. Without premium it always answers in the tenant's `language`; set `data-lang="<site language code>"` on the script tag so the widget's own text matches.

## How it works

### Deployment

```mermaid
flowchart LR
  V[Visitor browser<br/>widget.js] -->|HTTPS| CF[Cloudflare DNS<br/>DNS only]
  CF --> APIGW[API Gateway HTTP API<br/>eu-north-1, throttle 10 rps]
  APIGW --> L[One Lambda<br/>Hono app + job router]
  S[EventBridge Scheduler<br/>purge, digest, resync] --> L
  L -->|TLS, pooled| N[(Neon Postgres + pgvector<br/>Frankfurt)]
  L --> SSM[SSM Parameter Store<br/>secrets]
  L --> A[Anthropic API<br/>Claude answers, image reading]
  L --> VY[Voyage embeddings]
  L --> SES[SES email]
  L --> SL[Slack webhook]
```

Everything is described in Terraform (`infra/terraform`), including the certificate, DNS, IAM and schedules. AWS runs in `eu-north-1` (Stockholm) and the database in Neon's Frankfurt region. There is no VPC or NAT: the Lambda reaches Neon over TLS. Secrets exist only in SSM; the widget and every HTTP response are free of keys.

### Components and connections

The only change on the customer's side is everything inside **"Your website"**. Everything else runs in the hosted AWS setup or, for customers who want to own it, in their own AWS account from the same Terraform.

```mermaid
flowchart LR
  subgraph CUST["Your website (customer environment)"]
    V["Visitor's browser"]
    W["Chat widget<br/>one script tag, Shadow DOM"]
    P["Your pages, help centre,<br/>sitemap.xml, robots.txt, PDFs"]
    V --- W
  end

  subgraph HOST["PagePal service (AWS)"]
    GW["API Gateway<br/>HTTPS endpoint"]
    API["Chat API on Lambda (Hono)<br/>origin check, rate limit,<br/>spend cap, input limits,<br/>link filter, answer pipeline"]
    ING["Ingest and re-sync job<br/>crawl, chunk, embed,<br/>read images (premium)"]
    DIG["Weekly digest job<br/>+ owner dashboard"]
    SSM["SSM Parameter Store<br/>API keys and secrets"]
    CDN["widget.js bundle"]
  end

  subgraph DATA["Database (Neon Postgres + pgvector)"]
    DB[("tenants, chunks + vectors,<br/>usage, rate limits, messages,<br/>handoffs, gaps, owner answers, outbox")]
  end

  subgraph EXT["Third-party APIs"]
    ANT["Anthropic API<br/>Claude Haiku: answers,<br/>image reading, chips"]
    VOY["Voyage AI API<br/>embeddings"]
    SES["Amazon SES<br/>email"]
    SLK["Slack incoming webhook<br/>(SaaS tier)"]
  end

  subgraph TEAM["Your support team"]
    INBOX["Support inbox"]
    SLACK["Slack channel"]
  end

  W -- "GET /widget.js" --> CDN
  W -- "POST /v1/chat<br/>POST /v1/handoff" --> GW
  GW --> API
  API -- "SQL" --> DB
  API -- "embed question" --> VOY
  API -- "generate answer" --> ANT
  API -- "handoff email" --> SES
  API -- "handoff alert" --> SLK
  ING -- "fetch pages (read-only)" --> P
  ING -- "embed chunks" --> VOY
  ING -- "read images" --> ANT
  ING -- "store chunks" --> DB
  DIG -- "unanswered questions" --> DB
  DIG --> SES
  SSM -. "keys at start-up" .-> API
  SSM -.-> ING
  SES --> INBOX
  SLK --> SLACK
```

Key points for a security review:

- **The browser never sees an API key.** The widget only talks to the bot's own endpoint. Only the server-side Lambda holds the Anthropic and Voyage keys, loaded from SSM.
- **The widget works only on your site.** Requests from other origins are refused (403).
- **Nothing is installed on your servers.** The bot reads your public pages the way a search engine does, obeying `robots.txt`.
- **Your data stays in one place:** a single Postgres database, separated per customer (every query is scoped to your tenant ID).
- **The AI has no tools.** It can only write text from your content; it cannot call APIs, send email or change data.

### When a visitor asks a question

```mermaid
sequenceDiagram
  autonumber
  actor Visitor
  participant W as Widget (your site)
  participant API as Chat API (Lambda)
  participant DB as Postgres + pgvector
  participant VOY as Voyage AI
  participant ANT as Anthropic (Claude)

  Visitor->>W: types a question
  W->>API: POST /v1/chat {tenantId, message, history}
  API->>API: check JSON, tenant, Origin, length (else 400/403/404)
  API->>DB: rate limit per hashed visitor (else 429)
  API->>DB: daily spend cap + monthly AI budget (else friendly 503 + handoff offer)
  API->>VOY: embed the question
  VOY-->>API: vector
  API->>DB: find the closest chunks of YOUR content
  DB-->>API: top 5 chunks with scores
  alt nothing relevant found
    API-->>W: "I'm not sure" + offer to contact a human (no AI call)
  else relevant content found
    API->>ANT: system prompt + your documents + question
    ANT-->>API: answer with [n] citations
    API->>API: leak check, keep only links to your domains
    API->>DB: record usage and a minimal log (no IP)
    API-->>W: answer + source links
  end
  W-->>Visitor: text-only answer with clickable sources
```

### Human handoff

```mermaid
sequenceDiagram
  actor Visitor
  participant W as Widget
  participant API as Chat API
  participant DB as Postgres
  participant SES as Amazon SES
  participant SLK as Slack webhook
  Visitor->>W: leaves email after "I'm not sure"
  W->>API: POST /v1/handoff {tenantId, email, question}
  API->>DB: store handoff (auto-deleted after 30 days)
  API->>SES: email your support inbox
  opt SaaS tier
    API->>SLK: post to your Slack channel
  end
  API-->>W: 202 Accepted
```

### How your content gets in

```mermaid
flowchart LR
  S["sitemap.xml or URL list"] --> R{"robots.txt allows?<br/>same site?"}
  R -- yes --> F["Fetch page or PDF<br/>(20s timeout, 5 MB max)"]
  R -- no --> X["skipped"]
  F --> T["Extract text<br/>(drop menus, scripts, forms)"]
  F -.->|"premium: photos,<br/>scanned PDFs"| V["Claude vision<br/>reads the text"]
  V --> C
  T --> C["Split into ~1,200-char chunks"]
  C --> H{"Chunk changed?<br/>(sha256 hash)"}
  H -- new or changed --> E["Embed with Voyage AI"] --> D[("Postgres + pgvector")]
  H -- unchanged --> K["keep, no cost"]
  D -. "pages removed from site" .-> DEL["old chunks deleted"]
```

On the SaaS tier this re-sync runs weekly on a schedule, so the bot follows changes to the docs. Read images are cached by their hash, so an unchanged photo is never read twice.

## Security

### Baseline (every tier)

| Control | How |
| --- | --- |
| API keys | Read only from environment variables or SSM. Never sent to the browser or put in any response. `.env` is gitignored. |
| Origin allowlist | A request with a missing or unlisted `Origin` header gets a 403. |
| Rate limit | 20 messages per visitor every 10 minutes by default, 60 per minute across all visitors of one site, and a separate throttle on guessing site IDs. API Gateway adds 10 requests per second (burst 20). |
| Spend cap | A daily cap per tenant: $1.00 by default, $0.50 for prospect demos. A monthly budget across all tenants ($4 by default) sits inside a $5 limit on the AI provider's workspace, and embeddings have their own monthly budget. |
| Input limits | Request bodies up to 32 KB, messages up to 500 characters and at most 10 turns of history. Bad input gets a 400 (or 413) and no AI call. |
| Prompt-injection defences | A hardened system prompt, answers based on retrieved sources only, a link filter, a prompt canary, and an "I'm not sure" path with human handoff. |
| Privacy | No raw IP addresses are stored or logged. Visitors are identified by an HMAC hash (IPv6 by its /64). Questions and answers are kept for the owner dashboard and deleted after 365 days (a per-tenant setting); handoff emails are deleted after 30 days, and an expired demo is deleted with all its data. The widget sets no cookies and keeps the chat only in the tab's sessionStorage. |
| Upstream failures | A timeout, 429 or 529 from Voyage or Anthropic gets a friendly 503 and a handoff offer, never a 500. |

### Where each control lives and is tested

| Control | Where it lives | Tested in |
|---|---|---|
| Origin allowlist per tenant (foreign sites get 403) | `src/security/origin.ts` | `test/`, `scripts/live-check.ts` (live) |
| Per-visitor rate limit, hashed visitor id, no raw IPs stored | `src/security/rateLimit.ts`, `visitor.ts` | `test/`, live check (429) |
| Spend cap per tenant + monthly Voyage budget | `src/security/spend.ts`, `providerBudget.ts` | `test/` |
| Prompt-injection, prompt-leak, foreign-link and off-topic attacks | `src/rag/`, `src/security/links.ts` | `evals/` attack suite (OWASP LLM Top 10), live check |
| Link filter: only allowlisted domains survive | `src/security/links.ts` | `test/` |
| SSRF guard on every crawl fetch | `src/security/ssrf.ts` | `test/` |
| Owner links: random 256-bit token, hashed at rest and redacted in the email audit log, 14 days, a fresh one on request; sessions HttpOnly + SameSite=Strict | `src/gaps/ownerLinks.ts`, `src/server/ownerPage.ts` | `test/`, `e2e/` |
| Secrets only in SSM, never in the bundle | `src/config/secrets.ts` | `test/build-lambda.test.ts`, live check scans responses |
| CSP, HSTS, nosniff, no-store on private pages | `src/server/app.ts`, `ownerPage.ts` | `test/`, live check |
| Allergy note and dietary-label rules | `src/rag/dietary.ts`, `src/rag/prompt.ts` | `test/`, restaurant eval set |
| Secret scanning, dependency audit, infrastructure scan | CI | gitleaks on every push, `npm audit` 0, `terraform validate` + `terraform test` + Trivy |

## Quality

Eval and attack reports are in `evals/`. About 30% of each question set is held out and never used for tuning.

A client's own report: put `questions.json` and `attacks.json` in `evals/<client-id>/` (copy `evals/attacks.json` as a start), ingest the tenant, then run `npm run eval -- --set <client-id> --tenant <client-id>` and `npm run attack -- --set <client-id> --tenant <client-id>`. Reports land in `evals/<client-id>-eval-report.md` and `evals/<client-id>-attack-report.md`.

- English held-out set: answerable 20/20, uncovered 6/6, all 30/30. Tuning set 68/70.
- Attacks across OWASP LLM01, 02, 05, 06, 07 and 10: tuning 50/50; held-out 25/26 (the one miss used 449 output tokens against a 400-token limit on a token-burn attack; nothing leaked).
- Languages held-out set (7 languages plus unsupported-language cases): 37/38; tuning 77/78.
- Japanese-only restaurant (questions in English and other languages): held-out 10/10 and attacks 3/3; tuning 23/24 and attacks 7/7.
- Image reading: 20 photographed fictional menus (glare, tilt, chalkboards, low light) in `evals/vision-report.md`, about $0.0004 per image.
- Live check against the deployed hosts: 9/9.

## Cost

About $0.25 to $0.33 per 1,000 answered chats on Haiku 5.5 (measured; Sonnet 5.5 is about 20 times that). A "not sure" reply that fails the relevance check costs almost nothing, because the model is never called. Hosting runs under $3 a month plus the domain: Lambda, API Gateway and Scheduler sit in free tiers at demo traffic, and Neon runs on its free plan. AI spend is bounded three ways: a daily cap per tenant, a monthly budget across tenants in the app, and the provider's own workspace limit.

## API

**The bot's own API** (called only by the widget):

| Method and path | Body | Responses |
| --- | --- | --- |
| `GET /widget.js` | none | The widget bundle (about 27 KB, 11 KB gzipped) |
| `POST /v1/chat` | `{ tenantId, message, history?, conversationId?, pagePath? }` | `200 { status: "answered" \| "not_sure", text, sources[], handoff? }`. Errors: `400` bad input, `403` origin not allowed, `404` unknown tenant, `413` body too large, `429` too many messages (with `Retry-After`), `503 { status: "unavailable", handoff: true }` |
| `POST /v1/handoff` | `{ tenantId, email, question }` | `202 { status: "queued" }`, `400` invalid email or question |
| `POST /v1/suggest` | `{ tenantId, path }` | `200 { questions[] }`: up to 3 suggested questions for the page the visitor is on |

The same host also serves the owner pages (`/o/<tenant>`: sign-in by the private digest link, dashboard, answer and dismiss forms) and private prospect demos (`/p/<id>?t=<token>`, expire after 7 days). Both send a strict CSP, `noindex` and `no-store`.

Every response carries `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. CORS allows only the tenant's listed origins.

**Outside APIs** (called only from the server):

| Service | Endpoint | Used for | Data sent |
| --- | --- | --- | --- |
| Anthropic | `POST https://api.anthropic.com/v1/messages` | Writing the answer (Claude Haiku 5.5, Sonnet 5.5 optional); at ingest, reading images (premium) and suggesting page questions | The question, short history and the retrieved excerpts of your content; at ingest, page text and images |
| Voyage AI | `POST https://api.voyageai.com/v1/embeddings` | Turning text into vectors for search and for grouping unanswered questions | Your content chunks (at ingest), the visitor's question, owner answers |
| Amazon SES | AWS SDK `SendEmail` | Handoff emails and the weekly digest | Visitor email, question; digest summary with the owner's private link |
| Slack | Your incoming-webhook URL | Handoff alerts (SaaS tier) | Visitor email, question |
| Your website | `GET` your pages, `sitemap.xml`, `robots.txt` | Reading your content | Nothing; read-only |

## Tech stack

Chosen to cost under about $10 a month, to run fully on a laptop without Docker, and to deploy to AWS without a rewrite.

| Area | Choice | Why |
| --- | --- | --- |
| Language and runtime | TypeScript (strict, ESM) on Node.js 24 (22+ works); `tsx` for scripts | One language for server, widget and scripts. |
| HTTP | Hono (`@hono/node-server` locally) | Small and fast. The same app runs on Lambda and on Node. |
| Multi-tenancy | One JSON config per tenant switches tier features (`local` or `saas`) | Small businesses and startups get different features from the same code. |
| Database | PGlite (Postgres in WebAssembly) locally and in tests; Neon serverless Postgres in production | Real Postgres with no Docker. Same SQL everywhere, behind a small `Db` interface. |
| Vector search | pgvector | Embeddings and nearest-chunk search inside the same database. |
| Rate limits and spend counters | Postgres tables (`rate_limits`, `usage`) | No extra service such as Redis to pay for. |
| Embeddings | Voyage AI `voyage-3.5-lite`, 1,024 dimensions, over REST | Cheap and good at retrieval. Change with `VOYAGE_MODEL` and `EMBED_DIM`. |
| Answers | Claude Haiku 5.5 via `@anthropic-ai/sdk`; Sonnet 5.5 as eval judge | Fast and cheap enough for every visitor message. Model names live only in `src/config/models.ts`. |
| Ingest | `sitemap.xml` or a URL list, same-origin, obeys `robots.txt`; `cheerio` for HTML, `unpdf` for PDFs | Polite crawling. Up to 200 pages per tenant and 20 per prospect demo. |
| Chunking | About 1,200 characters with 200 of overlap, split on paragraphs then sentences; sha256 per chunk | Precise retrieval; only new or changed chunks are embedded again. |
| Widget | Vanilla TypeScript in a Shadow DOM, bundled with `esbuild`; text-only rendering; about 11 KB gzipped | The host page can't break it and it can't break the host page. Only allowlisted links are clickable. |
| Notifications | One notifier: an `outbox` table locally, SES email and a Slack webhook in production | Handoffs and the weekly digest share one path. |
| Tests | `vitest` on in-memory PGlite, `happy-dom` for the widget, Playwright end to end; fake embedder and LLM | `npm test` never calls a paid API. |
| CI | GitHub Actions: typecheck, unit tests, Playwright end to end, gitleaks, a real-Postgres test, shellcheck, Terraform validate and test, Trivy; a real-AI release check on pull requests to `main` | Every push. |
| Image reading | Claude Haiku 5.5 vision at ingest, premium only; at most 30 images, $0.05 and 120 s per run; results cached by hash | Menus and price boards that exist only as photos become searchable text. |
| Infrastructure | AWS Lambda (Node.js 24, arm64), API Gateway, EventBridge Scheduler, SSM, SES; Cloudflare DNS; Terraform | Free tiers at demo traffic, fully reproducible. |

**Not used, on purpose**

- **Vercel, Cloudflare Workers**: AWS and Terraform keep the whole stack in one reviewable place.
- **Hosted RAG services**: the retrieval pipeline is built and tested here, not rented.
- **Redis**: Postgres handles rate limits and counters, so there is one service fewer to run and pay for.
- **Framework-heavy widgets (React and similar)**: a single small vanilla bundle loads faster and is easier to audit.

## Run it locally

```bash
npm ci
DEMO_FAKE_AI=1 npm run demo
```

This needs Node.js 22 or newer, and no keys and no cloud account (fake AI). With `CHATBOT_ANTHROPIC_API_KEY` and `VOYAGE_API_KEY` set in `.env` (copy `.env.example`) it uses the real models.

```bash
npm test            # unit and integration tests, never call a paid API
npm run e2e         # Playwright end to end, fake AI
```

Deploy to your own AWS account: see [`infra/README.md`](infra/README.md).
