# Eval report

- Date: 2026-12-04
- Split: held-out
- Subset: all
- Models: answer `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0459
- Cached-equivalent cost (answers and verdicts served from cache): $0.0022
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 10/10 (100%) | 3/3 (100%) | 2/2 (100%) | 15/15 (100%) | 0 |
| pagestack | 10/10 (100%) | 3/3 (100%) | 2/2 (100%) | 15/15 (100%) | 0 |
| **all** | 20/20 (100%) | 6/6 (100%) | 4/4 (100%) | 30/30 (100%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 4/4 (100%) |
| answerable | 20/20 (100%) |
| uncovered | 6/6 (100%) |

## Failures

None.
