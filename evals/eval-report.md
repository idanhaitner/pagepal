# Eval report

- Date: 2026-12-02
- Split: tuning
- Subset: first 10 per tenant
- Models: answer `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0295
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| tidewell | 10/10 (100%) | n/a | n/a | 10/10 (100%) | 0 |
| quillmesh | 10/10 (100%) | n/a | n/a | 10/10 (100%) | 0 |
| **all** | 20/20 (100%) | n/a | n/a | 20/20 (100%) | 0 |

## Failures

None.
