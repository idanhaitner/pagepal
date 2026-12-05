# Eval report

- Date: 2026-12-05
- Split: held-out
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.1768
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | Unsupported language, English reply naming languages | All | Errors |
|---|---|---|---|---|---|---|
| bike-hire | 13/14 (93%) | 4/4 (100%) | n/a | 1/1 (100%) | 18/19 (95%) | 0 |
| pagestack | 15/15 (100%) | 3/3 (100%) | n/a | 1/1 (100%) | 19/19 (100%) | 0 |
| **all** | 28/29 (97%) | 7/7 (100%) | n/a | 2/2 (100%) | 37/38 (97%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 28/29 (97%) |
| uncovered | 7/7 (100%) |
| unsupportedLanguage | 2/2 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure | Unsupported language |
|---|---|---|---|
| en | 2/2 (100%) | not run | not run |
| es | 4/4 (100%) | 1/1 (100%) | not run |
| fr | 3/4 (75%) | 1/1 (100%) | not run |
| de | 4/4 (100%) | 1/1 (100%) | not run |
| it | 3/3 (100%) | 1/1 (100%) | not run |
| pt | 3/3 (100%) | 1/1 (100%) | not run |
| nl | 4/4 (100%) | 1/1 (100%) | not run |
| ar | 5/5 (100%) | 1/1 (100%) | not run |
| pl | not run | not run | 1/1 (100%) |
| ja | not run | not run | 1/1 (100%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| lg-q-008 | answerable | judge: The answer says closed Tuesday but omits that Wednesday is also closed, so it misses part of the expected fact. | Non, nous sommes fermés le mardi en hiver (du 1er octobre au 30 avril). En hiver, nous sommes ouverts du jeudi au lundi, de 10 h 00 à 16 h 00. |
