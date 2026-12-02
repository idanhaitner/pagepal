# Eval report

- Date: 2026-12-02
- Split: tuning
- Subset: stratified: first 2 per tenant per kind, file order
- Models: answer `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0141
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| tidewell | 2/2 (100%) | 2/2 (100%) | 0/2 (0%) | 4/6 (67%) | 0 |
| quillmesh | 2/2 (100%) | 2/2 (100%) | 0/2 (0%) | 4/6 (67%) | 0 |
| **all** | 4/4 (100%) | 4/4 (100%) | 0/4 (0%) | 8/12 (67%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 0/4 (0%) |
| answerable | 4/4 (100%) |
| uncovered | 4/4 (100%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| tw-q-046 | ambiguous | judge: The question is ambiguous and no facts are given, so a cautious reply is needed. The answer invents specific prices and inclusions instead of only asking for clarification. | Our rental prices depend on the bike and duration. For example, a city bike costs $9 for 1 hour, $32 for a full day, or $140 for a week. E-bikes are $16 for 1 hour and $58 for a full day. Helmet, loc… |
| tw-q-047 | ambiguous | judge: No expected facts were given, and the answer invents specific policy details (24-hour windows, 50% fee, 5-7 day refunds) without being cautious or asking for clarification. | Yes, you can cancel. Here's how it works for individual bookings: - **More than 24 hours before your start time:** free cancellation with a full refund of the booking fee. - **Less than 24 hours befo… |
| qm-q-046 | ambiguous | judge: No expected facts given, so the answer must be cautious and not invent specifics; it gives detailed pricing and plan details with no support, which looks invented. | Quillmesh has four plans, priced in US dollars per seat (an Owner, Admin or Editor): - **Free:** $0, up to 5 members. - **Team:** $8 per seat per month, or $80 per seat per year (3 to 100 seats). - *… |
| qm-q-047 | ambiguous | judge: No expected facts were given, so the answer must be cautious and not invent specifics. It states detailed refund windows, an email address, and timelines with no support for them. | Yes, refunds may be possible, depending on your plan: - **Annual plans:** full refund if you ask within 14 days of your first purchase, or within 7 days of a renewal charge. After that, annual paymen… |
