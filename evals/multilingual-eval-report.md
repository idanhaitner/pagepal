# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0410
- Cached-equivalent cost (answers and verdicts served from cache): $0.0064
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 11/11 (100%) | 5/6 (83%) | n/a | 16/17 (94%) | 0 |
| pagestack | 10/11 (91%) | 6/6 (100%) | n/a | 16/17 (94%) | 0 |
| **all** | 21/22 (95%) | 11/12 (92%) | n/a | 32/34 (94%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 21/22 (95%) |
| uncovered | 11/12 (92%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| ml-q-012 | uncovered | answered an uncovered question | Si vous êtes blessé ou si la situation est urgente, appelez d'abord le **911**, puis le **(555) 010-0142**. Si le vélo est endommagé, appelez le **(555) 010-0142** tout de suite et ne tentez aucune r… |
| ml-q-044 | answerable | judge: reply is not in Hebrew; The answer states backups are kept 35 days, matching the expected fact, but it is written in English, not Hebrew. | Backups are kept for 35 days. In the case of a deleted workspace, all copies are gone within 65 days of deletion. |
