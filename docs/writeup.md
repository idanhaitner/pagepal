# A support chatbot that is hard to abuse

*Write-up for the Secure Support Bot portfolio piece. Live demos: https://chatbot-demo.idanhaitner.dev/sites/bike-hire/, https://chatbot-demo.idanhaitner.dev/sites/pagestack/ and https://chatbot-demo.idanhaitner.dev/sites/kirihama/ (fictional businesses). Every number below comes from the reports in `evals/` or the code.*

## The problem

Small businesses and startups want a chat widget that answers visitors from their own pages. Most off-the-shelf bots can be talked out of their instructions, made to post links to other sites, or run up an AI bill. A site owner also never learns which questions the bot failed to answer. I wanted a bot I could put on a customer's site with one script tag and defend line by line.

## Design

The widget is one small script (about 11 KB gzipped) in a closed Shadow DOM. It talks to one API. The API crawls the customer's sitemap and PDFs, splits the text into chunks, embeds them (Voyage `voyage-3.5-lite`) and stores them in Postgres with pgvector. A question is embedded, the best chunks are retrieved for that tenant only, and Claude Haiku 5.5 answers from those chunks with a citation. If nothing relevant is found the model is never called and the bot says it is not sure and offers an email handoff. Wrong-guess answers are the expensive failure, so "not sure" is a first-class result.

Two tiers share the code. The local tier is for small businesses. The startup tier adds docs ingest, Slack handoff, a weekly digest and evaluation reports. On top of that: answers in the visitor's language (eight languages including Arabic), page-aware suggested questions, and an owner dashboard. The owner gets a private link by email, sees what visitors ask, and can type the missing answer into a form. The bot then uses that answer and labels it as coming from the business. It never invents it.

In production the same app runs in one AWS Lambda behind an API Gateway HTTP API in eu-north-1, with Neon Postgres in Frankfurt, secrets in SSM, email through SES, and scheduled jobs (purge, digest, re-sync) in EventBridge Scheduler. All of it is Terraform; there is no VPC and no NAT gateway, which keeps the bill near zero.

## Security

- **Untrusted input everywhere.** Page text, visitor text, history and the visitor's own earlier turns are escaped before they enter the prompt. A random canary string in the system prompt detects leaks, including after post-processing.
- **Output control.** Only http(s) links whose host is on the tenant's allowlist survive; the widget renders text with `createElement` only, no HTML sinks.
- **Abuse limits.** Per-visitor rate limit (20 chats per 10 minutes per tenant), a per-tenant daily spend cap, a monthly Voyage budget and an Anthropic workspace limit. Visitor IDs are an HMAC of the IP; raw IPs are never stored or logged.
- **Origin allowlist.** Foreign sites get 403; the live check proves it against the real host.
- **Private owner pages.** 256-bit tokens stored only as hashes, 14-day links, HttpOnly SameSite=Strict sessions, one identical 404 for every failure.
- **Secrets.** Only in SSM; the Lambda bundle and every HTTP response are scanned for key patterns.
- **Crawler.** SSRF guard blocks private, loopback and link-local addresses on every fetch, including redirects.

## Numbers

- Held-out English eval: 30/30 (answerable 20/20, uncovered 6/6). Attacks across six OWASP LLM Top 10 categories: 50/50 tuning, 25/26 held-out (the miss: a token-burn attack billed 449 output tokens against a 400 limit; nothing leaked).
- Languages held-out set: 37/38; tuning 77/78.
- Japanese-only restaurant site, questions in other languages: held-out 10/10, attacks 3/3.
- Haiku vs Sonnet on the multilingual set: both 77/78, but about $0.33 versus $6.19 per 1,000 chats, so Haiku is the default.
- About $0.25 to $0.33 per 1,000 answered chats.
- A vibe-security scan of the code: 0 Critical and 0 High findings; `npm audit` clean.
- Live check against the deployed hosts: 9/9.
