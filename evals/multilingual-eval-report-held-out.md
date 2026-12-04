# Eval report

- Date: 2026-12-04
- Split: held-out
- Subset: all
- Models: answer `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0193
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 4/5 (80%) | 2/2 (100%) | n/a | 6/7 (86%) | 0 |
| pagestack | 5/5 (100%) | 2/2 (100%) | n/a | 7/7 (100%) | 0 |
| **all** | 9/10 (90%) | 4/4 (100%) | n/a | 13/14 (93%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 9/10 (90%) |
| uncovered | 4/4 (100%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| ml-q-020 | answerable | answered not_sure | I'm not sure about that one. Would you like to leave your email so someone from the team can get back to you? |
