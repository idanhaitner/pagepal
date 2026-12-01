# Secure Support Bot

An AI support chat widget that answers website visitors from a business's own pages and documents, and is protected against abuse: prompt injection, runaway AI bills, key leaks and spam.

Status: in development. See `STATE.md` for progress and `docs/specs/design.md` for the design.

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
