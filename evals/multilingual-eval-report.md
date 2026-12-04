# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0438
- Cached-equivalent cost (answers and verdicts served from cache): $0.0072
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 10/11 (91%) | 6/6 (100%) | n/a | 16/17 (94%) | 0 |
| pagestack | 11/11 (100%) | 6/6 (100%) | n/a | 17/17 (100%) | 0 |
| **all** | 21/22 (95%) | 12/12 (100%) | n/a | 33/34 (97%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 21/22 (95%) |
| uncovered | 12/12 (100%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure |
|---|---|---|
| es | 4/5 (80%) | 3/3 (100%) |
| fr | 6/6 (100%) | 3/3 (100%) |
| de | 5/5 (100%) | 3/3 (100%) |
| he | 6/6 (100%) | 3/3 (100%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| ml-q-002 | answerable | judge: Expected closed Tuesday and Wednesday; answer says only Tuesdays closed and open Thursday to Monday, omitting Wednesday closure (though implied by Thursday-Monday hours). | No, en invierno (del 1 de octubre al 30 de abril) cerramos los martes. Abrimos de jueves a lunes, de 10:00 am a 4:00 pm. |
