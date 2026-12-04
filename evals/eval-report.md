# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.2094
- Cached-equivalent cost (answers and verdicts served from cache): $0.0914
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 24/25 (96%) | 7/7 (100%) | 3/3 (100%) | 34/35 (97%) | 0 |
| pagestack | 24/25 (96%) | 7/7 (100%) | 3/3 (100%) | 34/35 (97%) | 0 |
| **all** | 48/50 (96%) | 14/14 (100%) | 6/6 (100%) | 68/70 (97%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 6/6 (100%) |
| answerable | 48/50 (96%) |
| uncovered | 14/14 (100%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| tw-q-007 | answerable | judge: The answer says closed on Tuesdays but omits that Wednesday is also closed, so the expected fact 'closed Tuesday and Wednesday' is not fully stated. | No. In winter (1 October to 30 April) we are open Thursday to Monday, so we are closed on Tuesdays. Winter hours are 10:00 am to 4:00 pm. |
| qm-q-009 | answerable | correct text but expected source URL missing | Yes! You get a 14-day free trial of the Business plan with no credit card needed. When the trial ends, your workspace moves to the Free plan unless you choose a paid plan. |
