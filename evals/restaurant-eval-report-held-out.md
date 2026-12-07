# Eval report

- Date: 2026-12-07
- Split: held-out
- Subset: all
- Models: answer kirihama `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0737
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| kirihama | 8/8 (100%) | 1/1 (100%) | 1/1 (100%) | 10/10 (100%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 1/1 (100%) |
| answerable | 8/8 (100%) |
| uncovered | 1/1 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure |
|---|---|---|
| en | 7/7 (100%) | 1/1 (100%) |
| de | 1/1 (100%) | not run |

## Failures

None.
