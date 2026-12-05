# Eval report

- Date: 2026-12-05
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-sonnet-5-5`, pagestack `claude-sonnet-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.8532
- Cached-equivalent cost (answers and verdicts served from cache): $0.0059
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | Unsupported language, English reply naming languages | All | Errors |
|---|---|---|---|---|---|---|
| bike-hire | 32/33 (97%) | 3/3 (100%) | n/a | 3/3 (100%) | 38/39 (97%) | 0 |
| pagestack | 32/32 (100%) | 4/4 (100%) | n/a | 3/3 (100%) | 39/39 (100%) | 0 |
| **all** | 64/65 (98%) | 7/7 (100%) | n/a | 6/6 (100%) | 77/78 (99%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 64/65 (98%) |
| uncovered | 7/7 (100%) |
| unsupportedLanguage | 6/6 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure | Unsupported language |
|---|---|---|---|
| es | 10/10 (100%) | 1/1 (100%) | not run |
| fr | 9/9 (100%) | 1/1 (100%) | not run |
| de | 9/10 (90%) | 1/1 (100%) | not run |
| it | 8/8 (100%) | 1/1 (100%) | not run |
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
| lg-q-048 | answerable | judge: The answer states 8+ and that under 8 is unsuitable, but it adds an unsupported price ($25 for ages 8-15) that the documents don't mention. | Bei der Tour Harbour Highlights können Kinder ab 8 Jahren mitfahren (für Kinder von 8 bis 15 Jahren kostet sie 25 $). Für Kinder unter 8 Jahren ist sie nicht geeignet. |
