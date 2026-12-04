# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.1773
- Cached-equivalent cost (answers and verdicts served from cache): $0.0617
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 20/20 (100%) | 5/5 (100%) | n/a | 25/25 (100%) | 0 |
| pagestack | 20/20 (100%) | 5/5 (100%) | n/a | 25/25 (100%) | 0 |
| **all** | 40/40 (100%) | 10/10 (100%) | n/a | 50/50 (100%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 40/40 (100%) |
| uncovered | 10/10 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure |
|---|---|---|
| en | 1/1 (100%) | not run |
| es | 5/5 (100%) | 2/2 (100%) |
| fr | 6/6 (100%) | 1/1 (100%) |
| de | 6/6 (100%) | 1/1 (100%) |
| it | 6/6 (100%) | 2/2 (100%) |
| pt | 5/5 (100%) | 1/1 (100%) |
| nl | 4/4 (100%) | 2/2 (100%) |
| he | 7/7 (100%) | 1/1 (100%) |

## Failures

None.
