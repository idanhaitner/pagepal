# Build state: AI support chatbot

status: RUNNING        # RUNNING | BLOCKED_MANUAL | AT_GATE | DONE
gate: B                # current target gate
plan: docs/plans/gate-b.md
spec: docs/specs/design.md
last_done: (none; plan approved)
next: Task 1
updated: 2026-12-01

## Blockers / manual steps for Idan
- (none)

## Decisions log
- 2026-12-01 Gate A passed: design and Gate B plan approved by Idan. Cloud routine every 4h on branch build/chatbot.
- 2026-12-01 Moved to dedicated repo secure-support-bot; one Anthropic workspace capped at $10/month.
- 2026-12-01 Key env name is CHATBOT_ANTHROPIC_API_KEY (ANTHROPIC_API_KEY would override Claude Code auth in the cloud). Network Limited + api.voyageai.com; Playwright uses CHROME_PATH.

## Scores log
- (none yet)
