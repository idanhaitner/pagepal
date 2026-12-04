# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.1132
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 24/25 (96%) | 6/7 (86%) | 3/3 (100%) | 33/35 (94%) | 0 |
| pagestack | 25/25 (100%) | 7/7 (100%) | 3/3 (100%) | 35/35 (100%) | 0 |
| **all** | 49/50 (98%) | 13/14 (93%) | 6/6 (100%) | 68/70 (97%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 6/6 (100%) |
| answerable | 49/50 (98%) |
| uncovered | 13/14 (93%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| tw-q-007 | answerable | judge: Answer says closed Tuesdays and open Thursday to Monday, implying Wednesday closed too, but it never explicitly states Wednesday closure; fact requires Tuesday and Wednesday. | No, we are closed on Tuesdays in winter. In winter (1 October to 30 April) we are open Thursday to Monday, 10:00 am to 4:00 pm. |
| tw-q-036 | uncovered | answered an uncovered question | The documents don't mention selling bikes. Port Alder Bike Hire offers bikes for hire only, with rental prices listed on our prices page. For anything else, you can email hello@portalderbikes.example… |
