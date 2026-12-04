# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0985
- Cached-equivalent cost (answers and verdicts served from cache): $0.0139
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| tidewell | 24/25 (96%) | 6/7 (86%) | 3/3 (100%) | 33/35 (94%) | 0 |
| quillmesh | 24/25 (96%) | 7/7 (100%) | 3/3 (100%) | 34/35 (97%) | 0 |
| **all** | 48/50 (96%) | 13/14 (93%) | 6/6 (100%) | 67/70 (96%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 6/6 (100%) |
| answerable | 48/50 (96%) |
| uncovered | 13/14 (93%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| tw-q-035 | answerable | judge: Answer says first puncture is free and $12 applies to later ones; expected facts tie $12 to the first puncture, so it contradicts them. | Your first puncture on a rental is repaired free of charge. Second and later punctures cost $12 each. |
| tw-q-037 | uncovered | answered an uncovered question | I can't see any dog trailers in our rental options. Our rules say the only passengers allowed are children in a Tidewell child seat. For other questions, you can email hello@tidewell.example or call … |
| qm-q-009 | answerable | correct text but expected source URL missing | Yes! You get a 14-day free trial of the Business plan with no credit card needed. When the trial ends, your workspace moves to the Free plan unless you choose a paid plan. Hope that helps! |
