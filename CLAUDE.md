# CLAUDE.md

Context for Claude Code sessions in this repo.

## What this repo is

A secure AI support chatbot: a one-script-tag website widget that answers visitors from a business's own pages and documents, with abuse protection built in. Two tiers share one codebase: **local** (small businesses) and **saas** (startups: docs ingest, Slack handoff, digest, eval and attack reports). It is a portfolio piece that sells on security, so it must model good practice.

Start every session by reading `STATE.md`, then `docs/specs/design.md` and the plan it links.

## Layout

- `STATE.md`: build state and resume file (status, next task, blockers, decisions)
- `ROUTINE.md`: the prompt a cloud build session runs (started on request, no schedule)
- `docs/specs/`: design; `docs/plans/`: implementation plans

## Rules

- Never commit secrets. Keys come from env vars only; `.env` is gitignored.
- API keys never go into widget or browser code, or any HTTP response.
- Every public endpoint gets rate limiting; every AI call counts toward a spend cap.
- Demos use clearly fictional businesses, never real brands. Prospect demos stay private and expire.
- No raw IPs in storage or logs.
- Keep running costs low: free tiers where possible, under ~$10/month for the demo.
- Unattended runs: never take Idan's Claude **weekly** usage past 95%; the last 5% is his. If any usage notice or limit message shows weekly usage at or above 95% (or a weekly limit is hit), stop starting new work: finish or revert the current step, commit, push, set `status: PAUSED_USAGE` in `STATE.md`, and end the run. Never start a task if the last run recorded weekly usage at or above 95%.
- Unattended runs: never push to `main`, deploy, touch AWS, create accounts, buy anything, or change repo visibility.
- Product handbook (Idan's rule, 2026-12-04): after every large feature or gate (any gate reaching AT_GATE, a merged gate PR, or a task that adds or changes a customer-visible feature, a price, a limit or a cost), update `docs/guide/product-handbook.html`: status labels, features, scores, costs, FAQ, roadmap, and a new row in its revision log. Then run `npm run docs:handbook` (needs Chrome: set `CHROME_PATH` if Playwright's bundled browser is missing) and commit the HTML and `docs/product-handbook.pdf` together. Every number must trace to `STATE.md`, `REPORT.md`, the eval reports or `src/`.
