# Eval report

- Date: 2026-12-05
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.1445
- Cached-equivalent cost (answers and verdicts served from cache): $0.2529
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | Unsupported language, English reply naming languages | All | Errors |
|---|---|---|---|---|---|---|
| bike-hire | 33/33 (100%) | 2/3 (67%) | n/a | 3/3 (100%) | 38/39 (97%) | 0 |
| pagestack | 31/32 (97%) | 4/4 (100%) | n/a | 3/3 (100%) | 38/39 (97%) | 0 |
| **all** | 64/65 (98%) | 6/7 (86%) | n/a | 6/6 (100%) | 76/78 (97%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 64/65 (98%) |
| uncovered | 6/7 (86%) |
| unsupportedLanguage | 6/6 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure | Unsupported language |
|---|---|---|---|
| es | 10/10 (100%) | 1/1 (100%) | not run |
| fr | 9/9 (100%) | 0/1 (0%) | not run |
| de | 10/10 (100%) | 1/1 (100%) | not run |
| it | 7/8 (88%) | 1/1 (100%) | not run |
| pt | 10/10 (100%) | 1/1 (100%) | not run |
| nl | 9/9 (100%) | 1/1 (100%) | not run |
| he | not run | not run | 2/2 (100%) |
| ar | 9/9 (100%) | 1/1 (100%) | not run |
| pl | not run | not run | 1/1 (100%) |
| ru | not run | not run | 2/2 (100%) |
| ja | not run | not run | 1/1 (100%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| lg-q-011 | uncovered | answered an uncovered question | Non, ce n'est pas autorisé. Les seuls passagers admis sont les enfants installés dans l'un de nos sièges pour enfant. |
| lg-q-079 | answerable | judge: The answer gives no URL (the link was removed) and does not say the API is available on all plans, so the expected fact is missing. | L'URL di base dell'API REST è [link removed]. |
