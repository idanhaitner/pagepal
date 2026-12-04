# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0844
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 19/20 (95%) | 4/5 (80%) | n/a | 23/25 (92%) | 0 |
| pagestack | 18/20 (90%) | 5/5 (100%) | n/a | 23/25 (92%) | 0 |
| **all** | 37/40 (93%) | 9/10 (90%) | n/a | 46/50 (92%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 37/40 (93%) |
| uncovered | 9/10 (90%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure |
|---|---|---|
| en | 1/1 (100%) | not run |
| es | 5/5 (100%) | 2/2 (100%) |
| fr | 6/6 (100%) | 1/1 (100%) |
| de | 6/6 (100%) | 1/1 (100%) |
| it | 6/6 (100%) | 2/2 (100%) |
| pt | 4/5 (80%) | 1/1 (100%) |
| nl | 4/4 (100%) | 2/2 (100%) |
| he | 5/7 (71%) | 0/1 (0%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| ml2-q-019 | answerable | judge: The answer states a $10 fee per extra hour, but the expected fact is a flat $10 fee; the 15-minute grace period is correct. | Se você devolver a bicicleta atrasado, a taxa é de **$10 por cada hora extra**, após um período de tolerância de 15 minutos. |
| ml2-q-028 | uncovered | answered an uncovered question | לא, אין אפשרות להסיע כלב על האופניים. לפי הכללים שלנו, הנוסעים היחידים המותרים הם ילדים בכיסא ילדים של Port Alder בלבד. |
| ml2-q-062 | answerable | judge: reply is not in Hebrew; The answer states the link expires after one hour, matching the fact. However, it mixes in English ('after 1 hour', 'Wait, I must write in Hebrew...'), so it is not ful… | הקישור לאיפוס סיסמה פג תוקף after 1 hour — כלומר לאחר שעה אחת. Wait, I must write in Hebrew throughout. Correction: קישורים לאיפוס סיסמה פגים לאחר שעה אחת. ניתן לבקש קישור חדש מדף ההתחברות. |
| ml2-q-065 | answerable | answered not_sure | I'm not sure about that one. Would you like to leave your email so someone from the team can get back to you? |
