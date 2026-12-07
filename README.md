# Secure Support Bot

An AI support chat widget that answers website visitors from a business's own pages and documents, and is protected against abuse: prompt injection, runaway AI bills, key leaks and spam. One script tag adds it to a site.

**Live demo** (fictional businesses, nothing real):
- Port Alder Bike Hire (small-business tier): https://chatbot-demo.idanhaitner.dev/sites/bike-hire/
- Pagestack help centre (startup tier, docs + Slack handoff + weekly digest): https://chatbot-demo.idanhaitner.dev/sites/pagestack/
- API and widget host: https://chatbot-api.idanhaitner.dev

Status: Gate C is merged and live on AWS. The restaurant demo and image ingest (PRs #22-#24) are merged and wait for the next deploy. `STATE.md` has the build state, `docs/specs/design.md` the design, `docs/writeup.md` a short write-up.

## What it does

- Answers only from the customer's own site and PDFs, cites the page it used, and says "not sure" (and offers an email handoff) instead of guessing.
- Replies in the visitor's language (premium tier: en, es, fr, de, pt, it, nl, ar; Arabic is right-to-left).
- Owners get a weekly digest with a private link to a dashboard: usage, what visitors ask, and a one-box form to answer questions the bot could not (the bot then uses that answer and labels it as from the business).

## Architecture (live)

```mermaid
flowchart LR
  V[Visitor browser<br/>widget.js] -->|HTTPS| CF[Cloudflare DNS<br/>DNS only]
  CF --> APIGW[API Gateway HTTP API<br/>throttle 10 rps]
  APIGW --> L[One Lambda<br/>Hono app + job router]
  S[EventBridge Scheduler<br/>purge, digest, resync] --> L
  L -->|TLS, pooled| N[(Neon Postgres + pgvector<br/>Frankfurt)]
  L --> SSM[SSM Parameter Store<br/>secrets]
  L --> A[Anthropic API<br/>Haiku answers]
  L --> VY[Voyage embeddings]
  L --> SES[SES email]
  L --> SL[Slack webhook]
```

Everything is described in Terraform (`infra/terraform`), including the certificate, DNS, IAM and schedules. Secrets exist only in SSM; the widget and every HTTP response are free of keys.

## Security controls and where they are tested

| Control | Where it lives | Tested in |
|---|---|---|
| Origin allowlist per tenant (foreign sites get 403) | `src/security/origin.ts` | `test/`, `scripts/live-check.ts` (live) |
| Per-visitor rate limit, hashed visitor id, no raw IPs stored | `src/security/rateLimit.ts`, `visitor.ts` | `test/`, live check (429) |
| Spend cap per tenant + monthly Voyage budget | `src/security/spend.ts`, `providerBudget.ts` | `test/` |
| Prompt-injection, prompt-leak, foreign-link and off-topic attacks | `src/rag/`, `src/security/links.ts` | `evals/` attack suite (OWASP LLM Top 10), live check |
| Link filter: only allowlisted domains survive | `src/security/links.ts` | `test/` |
| SSRF guard on every crawl fetch | `src/security/ssrf.ts` | `test/` |
| Owner links: random 256-bit token, hashed at rest, 14 days; sessions HttpOnly + SameSite=Strict | `src/gaps/ownerLinks.ts`, `src/server/ownerPage.ts` | `test/`, `e2e/` |
| Secrets only in SSM, never in the bundle | `src/config/secrets.ts` | `test/build-lambda.test.ts`, live check scans responses |
| CSP, HSTS, nosniff, no-store on private pages | `src/server/app.ts` | `test/`, live check |
| Secret scanning, dependency audit, vibe-security review | CI, `report/security-scan.md` | CI (gitleaks), `npm audit` 0 |

## Scores (from `REPORT.md`)

- English held-out set: answerable 20/20, uncovered 6/6, all 30/30; attacks 26/26 across OWASP LLM01, 02, 05, 06, 07, 10. Tuning set 68/70.
- Languages held-out set (7 languages plus unsupported-language cases): 37/38; tuning 77/78.
- Live check (2026-12-06, from the owner's computer): 9/9.

## Cost

Per 1,000 answered chats about $0.25 to $0.33 on Haiku 5.5 (`REPORT.md`, Cost). The AWS design targets under $3 a month plus the domain, inside the project's $10 cap: Lambda, API Gateway and Scheduler sit in free tiers at demo traffic and Neon runs on its free plan. Anthropic spend is hard-capped by a workspace limit and per-tenant caps.

## Run it locally

```bash
npm ci
DEMO_FAKE_AI=1 npm run demo
```

This needs no keys and no cloud account (fake AI). With `CHATBOT_ANTHROPIC_API_KEY` and `VOYAGE_API_KEY` set in `.env` it uses the real models. Deploying to your own AWS account: `infra/README.md` and `docs/gate-c-setup.md`.

---

Design and tech-stack reference follows.

## Architecture

The diagrams below show what runs where, which services talk to each other, and which outside APIs are used. They render on GitHub. For customers: everything inside **"Your website"** is the only change you make. Everything else is run for you, either in our hosted AWS setup or, if you prefer to own it, deployed into your own AWS account with the same Terraform.

### Components and connections

```mermaid
flowchart LR
  subgraph CUST["Your website (customer environment)"]
    V["Visitor's browser"]
    W["Chat widget<br/>one script tag, Shadow DOM"]
    P["Your pages, help centre,<br/>sitemap.xml, robots.txt, PDFs"]
    V --- W
  end

  subgraph HOST["Support bot service (AWS)"]
    GW["API Gateway<br/>HTTPS endpoint"]
    API["Chat API on Lambda (Hono)<br/>origin check, rate limit,<br/>spend cap, input limits,<br/>link filter, answer pipeline"]
    ING["Ingest and re-sync job<br/>crawl, chunk, embed"]
    DIG["Weekly digest job<br/>(SaaS tier)"]
    SSM["SSM Parameter Store<br/>API keys and secrets"]
    CDN["widget.js bundle"]
  end

  subgraph DATA["Database (Neon Postgres + pgvector)"]
    DB[("tenants, chunks + vectors,<br/>usage, rate limits,<br/>messages, handoffs, outbox")]
  end

  subgraph EXT["Third-party APIs"]
    ANT["Anthropic API<br/>Claude Haiku: answers"]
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
  ING -- "store chunks" --> DB
  DIG -- "unanswered questions" --> DB
  DIG --> SES
  SSM -. "keys at start-up" .-> API
  SSM -.-> ING
  SES --> INBOX
  SLK --> SLACK
```

Key points for a security review:

- **The browser never sees an API key.** The widget only talks to our own endpoint. Only the server-side Lambda holds the Anthropic and Voyage keys, loaded from SSM.
- **The widget can only be used from your site.** Requests from other origins are refused (403).
- **Nothing is installed on your servers.** We read your public pages the way a search engine does, obeying `robots.txt`.
- **Your data stays in one place:** a single Postgres database, separated per customer (every query is scoped to your tenant ID).

### What happens when a visitor asks a question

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
  API->>DB: daily spend cap (else friendly 503 + handoff offer)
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
  T --> C["Split into ~1,200-char chunks"]
  C --> H{"Chunk changed?<br/>(sha256 hash)"}
  H -- new or changed --> E["Embed with Voyage AI"] --> D[("Postgres + pgvector")]
  H -- unchanged --> K["keep, no cost"]
  D -. "pages removed from site" .-> DEL["old chunks deleted"]
```

SaaS-tier customers get this re-sync on a schedule, so the bot follows changes to their docs.

### APIs

**Our API** (called only by the widget):

| Method and path | Body | Responses |
| --- | --- | --- |
| `GET /widget.js` | none | The widget bundle (under 20 KB) |
| `POST /v1/chat` | `{ tenantId, message, history? }` | `200 { status: "answered" \| "not_sure", text, sources[] }`. Errors: `400` bad input, `403` origin not allowed, `404` unknown tenant, `429` too many messages (with `Retry-After`), `503` temporarily unavailable |
| `POST /v1/handoff` | `{ tenantId, email, question }` | `202` accepted, `400` invalid email |

Every response carries `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. CORS allows only your listed origins.

**Outside APIs** (called only from the server):

| Service | Endpoint | Used for | Data sent |
| --- | --- | --- | --- |
| Anthropic | `POST https://api.anthropic.com/v1/messages` | Writing the answer (Claude Haiku 5.5) | The question, short history and the retrieved excerpts of your content |
| Voyage AI | `POST https://api.voyageai.com/v1/embeddings` | Turning text into vectors for search | Your content chunks (at ingest) and the visitor's question |
| Amazon SES | AWS SDK `SendEmail` | Handoff emails and the weekly digest | Visitor email, question |
| Slack | Your incoming-webhook URL | Handoff alerts (SaaS tier) | Visitor email, question |
| Your website | `GET` your pages, `sitemap.xml`, `robots.txt` | Reading your content | Nothing; read-only |

### What you, the customer, provide

1. One line on your site: `<script src="https://<bot-host>/widget.js" data-tenant="<your-id>" defer></script>`
   Multilingual answers are a premium-only feature (`premium: true` in the tenant config, required for `languages: true` and the Sonnet answer model). On premium the bot answers in the visitor's language when it is English, Spanish, French, German, Portuguese, Italian, Dutch or Arabic (the widget's own text is available in the same eight); in any other language it answers in the site language and says which languages it supports. Without premium the bot always answers in the tenant's `language`; also set `data-lang="<site language code>"` on the script tag so the widget's own text matches.
   To match your site's look, add any of: `data-accent="#rrggbb"`, `data-font="page"` (use your site's own font), `data-heading-font="<family>"`, `data-logo="<square PNG/JPEG/WebP/ICO on your own site>"`, `data-corners="square|soft|round"`, `data-position="left|right"`. `npm run brand -- <https://your-site>` reads these from your site (static HTML and CSS only: no JavaScript run, no AI call) and prints a suggested tag to review. Private prospect demos apply them automatically.
2. Your site URL or sitemap, plus any PDFs.
3. The domains the widget may run on, and the domains answers may link to.
4. A support email address for handoffs (and, for the SaaS tier, a Slack webhook URL).

## Tech stack

The stack is chosen to cost under about $10 a month for the demo, to run fully on a laptop without Docker, and to deploy to AWS later without a rewrite. Each item is marked:

- **In use**: already in the code on `build/chatbot`.
- **Planned**: coming in a later task of `docs/plans/gate-b.md` (Gate B, local) or at Gate C (live on AWS).

### Language and runtime

| Piece | Choice | Status | Why |
| --- | --- | --- | --- |
| Language | TypeScript (strict mode, ESM) | In use | Same language for server, widget and scripts. Strict types catch bugs early. |
| Runtime | Node.js 24 (works on Node 22+) | In use | Runs on AWS Lambda and as a plain local server. |
| Script runner | `tsx` | In use | Runs `.ts` scripts directly, with no build step. |
| Type checker | `tsc --noEmit` (TypeScript 7) | In use | `npm run typecheck`. |

### Backend

| Piece | Choice | Status | Why |
| --- | --- | --- | --- |
| HTTP framework | Hono, with `@hono/node-server` locally | Planned (Task 11) | Small and fast. The same app runs on Lambda in production and on Node locally. |
| Endpoints | `POST /v1/chat`, `POST /v1/handoff`, plus the widget bundle and demo sites | Planned (Task 11) | |
| Multi-tenancy | One codebase. Each tenant has a JSON config that switches its tier features on or off (`local` or `saas`). | In use (`src/tenants/`) | Small businesses and SaaS startups get different features from the same code. |

### Data and search

| Piece | Choice | Status | Why |
| --- | --- | --- | --- |
| Database (dev and tests) | PGlite: Postgres compiled to WebAssembly, running in-process | In use (`src/db/`) | Real Postgres with no Docker and no server. Tests use an in-memory database. |
| Vector search | pgvector, through `@electric-sql/pglite-pgvector` | In use | Stores the embeddings and finds the closest chunks by cosine similarity, inside the same database. |
| Database (production) | Neon serverless Postgres, free tier | Planned (Gate C) | Same SQL as dev, behind a small `Db` interface. |
| Rate limits and spend counters | Postgres tables (`rate_limits`, `usage`) | Schema in use; logic planned (Tasks 8–9) | No extra service such as Redis to pay for. |

### AI

| Piece | Choice | Status | Why |
| --- | --- | --- | --- |
| Embeddings | Voyage AI, `voyage-3.5-lite`, 1,024 dimensions, called over REST with `fetch` | In use (`src/ai/embedder.ts`) | Cheap and good at retrieval. Model and size can be changed with `VOYAGE_MODEL` and `EMBED_DIM`. |
| Answer model | Claude Haiku 5.5 (`claude-haiku-5-5`) via `@anthropic-ai/sdk` | Planned (Tasks 9–10) | Fast and cheap enough for every visitor message. |
| Eval judge | Claude Sonnet 5.5 (`claude-sonnet-5-5`) | Planned (Task 14) | A stronger model grades answers, used only in eval runs. |
| Model names | Set in `src/config/models.ts` only | Planned (Task 9) | One place to change models. |
| Test fakes | A deterministic fake embedder and a fake LLM | Embedder fake in use | `npm test` never calls a paid API. |

### Ingestion (turning a website into searchable chunks)

| Piece | Choice | Status | Why |
| --- | --- | --- | --- |
| URL discovery | `sitemap.xml` (including sitemap indexes) or a URL list. Same-origin only, obeys `robots.txt`. | In use (`src/ingest/crawl.ts`) | Polite, predictable crawling. Up to 200 pages per tenant and 20 per prospect demo. |
| HTML parsing | `cheerio` | In use | Pulls the readable text and drops scripts, styles, navigation, headers, footers and forms. |
| PDF parsing | `unpdf` | In use | Extracts text from PDFs, with no native dependencies. |
| Chunking | Own splitter: about 1,200 characters per chunk with 200 characters of overlap, split on paragraphs and then sentences | In use (`src/ingest/chunk.ts`) | Keeps chunks small enough to retrieve precisely without losing context. |
| Re-sync | A content hash (sha256) for each chunk | Planned (Task 5) | Only new or changed chunks are embedded again. Stale ones are deleted. |

### Website widget

| Piece | Choice | Status | Why |
| --- | --- | --- | --- |
| Widget | Vanilla TypeScript inside Shadow DOM | Planned (Task 13) | One script tag on the client's site. The host page's styles can't break it, and it can't break the host page. |
| Bundler | `esbuild` | Planned (Task 13) | Builds the widget into one small file. |
| Rendering | Text only. Links are clickable only for allowed http(s) domains. | Planned (Tasks 8, 13) | Stops injected HTML, `<script>` tags and phishing links. |

### Security baseline (the same in every tier)

| Control | How |
| --- | --- |
| API keys | Read only from environment variables (`CHATBOT_ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`, `VISITOR_HASH_SECRET`). Never sent to the browser or put in any response. `.env` is gitignored. |
| Origin allowlist | A request with a missing or unlisted `Origin` header gets a 403. |
| Rate limit | 20 messages per visitor every 10 minutes by default. |
| Spend cap | A daily cap per tenant: $1.00 by default, $0.50 for prospect demos. The Anthropic workspace itself is capped at $10 a month. |
| Input limits | Messages up to 500 characters and at most 10 turns of history. Bad input gets a 400 and no AI call. |
| Prompt-injection defences | A hardened system prompt, answers based on retrieved sources only, and an "I'm not sure" path with human handoff. |
| Privacy | No raw IP addresses are stored. Visitors are identified by an HMAC hash. Logs are kept minimal, and handoff emails are deleted after 30 days. |
| Upstream failures | A timeout, 429 or 529 from Voyage or Anthropic gets a friendly 503 and a handoff offer, never a 500. |
| Secret scanning | gitleaks runs in CI on every push (planned, Task 15). |

### Handoff and notifications

| Piece | Choice | Status |
| --- | --- | --- |
| Email handoff | An adapter: an `outbox` table in dev, AWS SES in production | Planned (Task 12; SES at Gate C) |
| Slack handoff (SaaS tier) | An adapter: the outbox in dev, a Slack webhook in production | Planned (Task 12; live at Gate C) |
| Weekly unanswered-questions digest (SaaS tier) | Built from the message log, delivered through the same notifier | Planned (Task 12) |

### Testing and quality

| Piece | Choice | Status |
| --- | --- | --- |
| Unit and integration tests | `vitest`, run against in-memory PGlite | In use (`npm test`) |
| Widget DOM tests | `happy-dom` | Planned (Task 13) |
| End-to-end tests and screenshots | Playwright with the preinstalled Chromium | Planned (Task 15) |
| Eval suite | Builder-written questions; about 30% held out and never used for tuning. Reports `evals/eval-report.md`. | Planned (Tasks 7, 14) |
| Attack suite | 30 or more attacks tagged by OWASP LLM Top 10 category. Reports `evals/attack-report.md`. | Planned (Tasks 7, 14) |
| Demo PDFs | `pdf-lib` (dev only) | Planned (Task 6) |
| CI | GitHub Actions: tests, typecheck, gitleaks | Planned (Task 15) |

### Infrastructure (Gate C)

| Piece | Choice |
| --- | --- |
| Compute | AWS Lambda behind API Gateway |
| Secrets | AWS SSM Parameter Store |
| Infrastructure as code | Terraform |
| Database | Neon free tier |

Gate B runs entirely on a laptop: `npm i && npm run demo`. It needs no Docker and no cloud account.

### Not used, on purpose

- **Vercel, Cloudflare Workers**: AWS and Terraform are part of what this project shows off.
- **Hosted RAG services**: the retrieval pipeline is built and tested here, not rented.
- **Redis**: Postgres handles rate limits and counters, which means one service fewer to run and pay for.
- **Framework-heavy widgets (React and similar)**: a single small vanilla bundle loads faster and is easier to audit.
