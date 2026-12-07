# Eval report

- Date: 2026-12-07
- Split: tuning
- Subset: all
- Models: answer kirihama `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.1648
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| kirihama | 18/19 (95%) | 2/2 (100%) | 3/3 (100%) | 23/24 (96%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| ambiguous | 3/3 (100%) |
| answerable | 18/19 (95%) |
| uncovered | 2/2 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure |
|---|---|---|
| en | 15/16 (94%) | 2/2 (100%) |
| es | 2/2 (100%) | not run |
| fr | 1/1 (100%) | not run |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| kh-q-006 | answerable | judge: judge gave no languageOk; States booking by email and at least 3 days before the visit; extra details are supported by the documents. | To book, email yoyaku@kirihama-tei.example with your preferred date and time, the number of guests, and your name. Reservations should be made at least 3 days before your visit. Lunch is also open to… |
