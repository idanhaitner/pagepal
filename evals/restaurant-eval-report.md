# Eval report

- Date: 2026-12-06
- Split: tuning
- Subset: all
- Models: answer kirihama `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0000
- Cached-equivalent cost (answers and verdicts served from cache): $0.1729
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| kirihama | 17/17 (100%) | 2/2 (100%) | 3/3 (100%) | 22/22 (100%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 3/3 (100%) |
| answerable | 17/17 (100%) |
| uncovered | 2/2 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure |
|---|---|---|
| en | 15/15 (100%) | 2/2 (100%) |
| es | 1/1 (100%) | not run |
| fr | 1/1 (100%) | not run |

## Failures

None.
