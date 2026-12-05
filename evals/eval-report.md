# Eval report

- Date: 2026-12-05
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.1919
- Cached-equivalent cost (answers and verdicts served from cache): $0.1107
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 24/25 (96%) | 7/7 (100%) | 3/3 (100%) | 34/35 (97%) | 0 |
| pagestack | 25/25 (100%) | 7/7 (100%) | 3/3 (100%) | 35/35 (100%) | 0 |
| **all** | 49/50 (98%) | 14/14 (100%) | 6/6 (100%) | 69/70 (99%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 6/6 (100%) |
| answerable | 49/50 (98%) |
| uncovered | 14/14 (100%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| tw-q-007 | answerable | judge: The answer says closed on Tuesdays but omits that the shop is also closed on Wednesday, which the expected fact requires. | No, we're closed on Tuesdays in winter. From 1 October to 30 April we open Thursday to Monday, 10:00 am to 4:00 pm. |
