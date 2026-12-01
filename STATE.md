# Build state: AI support chatbot

status: RUNNING        # RUNNING | BLOCKED_MANUAL | AT_GATE | DONE
gate: B                # current target gate
plan: docs/plans/gate-b.md
spec: docs/specs/design.md
last_done: Task 2
next: Task 3
updated: 2026-12-01

## Blockers / manual steps for Idan
- (none)

## Decisions log
- 2026-12-01 Gate A passed: design and Gate B plan approved by Idan. Cloud routine every 4h on branch build/chatbot.
- 2026-12-01 Moved to dedicated repo secure-support-bot; one Anthropic workspace capped at $10/month.
- 2026-12-01 Task 1: sandbox has Node 22, so engines ">=22". pgvector for PGlite 0.6 is the separate package @electric-sql/pglite-pgvector; in-memory db uses "memory://". TODO at Task 11: move pglite packages to dependencies.
- 2026-12-01 Key env name is CHATBOT_ANTHROPIC_API_KEY (ANTHROPIC_API_KEY would override Claude Code auth in the cloud). Network Limited + api.voyageai.com; Playwright uses CHROME_PATH.
- 2026-12-01 Task 2: placeholder tenants `bike` (local) / `saas` (saas) until Task 6. Run ended after 2 tasks per the 5h/2-task routine cap. Parked review minors: validate allowedOrigins/allowedLinkDomains format (consider in Task 8).

## Scores log
- (none yet)
