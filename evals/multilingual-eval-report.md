# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.1067
- Cached-equivalent cost (answers and verdicts served from cache): $0.0271
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 11/11 (100%) | 6/6 (100%) | n/a | 17/17 (100%) | 0 |
| pagestack | 11/11 (100%) | 6/6 (100%) | n/a | 17/17 (100%) | 0 |
| **all** | 22/22 (100%) | 12/12 (100%) | n/a | 34/34 (100%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 22/22 (100%) |
| uncovered | 12/12 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure |
|---|---|---|
| es | 5/5 (100%) | 3/3 (100%) |
| fr | 6/6 (100%) | 3/3 (100%) |
| de | 5/5 (100%) | 3/3 (100%) |
| he | 6/6 (100%) | 3/3 (100%) |

## Failures

None.
