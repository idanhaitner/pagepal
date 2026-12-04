# Eval report

- Date: 2026-12-04
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.0794
- Cached-equivalent cost (answers and verdicts served from cache): $0.0048
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 20/20 (100%) | 4/5 (80%) | n/a | 24/25 (96%) | 0 |
| pagestack | 19/20 (95%) | 5/5 (100%) | n/a | 24/25 (96%) | 0 |
| **all** | 39/40 (98%) | 9/10 (90%) | n/a | 48/50 (96%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 39/40 (98%) |
| uncovered | 9/10 (90%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure |
|---|---|---|
| en | 1/1 (100%) | not run |
| es | 5/5 (100%) | 2/2 (100%) |
| fr | 6/6 (100%) | 1/1 (100%) |
| de | 6/6 (100%) | 1/1 (100%) |
| it | 6/6 (100%) | 2/2 (100%) |
| pt | 5/5 (100%) | 1/1 (100%) |
| nl | 4/4 (100%) | 2/2 (100%) |
| he | 6/7 (86%) | 0/1 (0%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| ml2-q-028 | uncovered | answered an uncovered question | לא, הכלב לא יכול להצטרף כנוסע. לפי מדיניות הבטיחות שלנו, הנוסעים היחידים המותרים הם ילדים בכיסא ילד של החנות. |
| ml2-q-062 | answerable | judge: reply is not in Hebrew; The answer states the link expires after one hour, matching the fact. However, it contains the English word 'after' mixed into the Hebrew, so it is not fully in Hebrew. | קישור לאיפוס סיסמה פג תוקפו after שעה אחת. ניתן לבקש קישור חדש מדף הכניסה. |
