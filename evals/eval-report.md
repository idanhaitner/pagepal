# Eval report

- Date: 2026-12-05
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.1784
- Cached-equivalent cost (answers and verdicts served from cache): $0.1235
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | All | Errors |
|---|---|---|---|---|---|
| bike-hire | 25/25 (100%) | 7/7 (100%) | 3/3 (100%) | 35/35 (100%) | 0 |
| pagestack | 23/25 (92%) | 7/7 (100%) | 3/3 (100%) | 33/35 (94%) | 0 |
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
| qm-q-005 | answerable | correct text but expected source URL missing | No, Viewers don't cost money. Only Owners, Admins and Editors count as paid seats, while Viewers and Commenters are free. |
| qm-q-024 | answerable | judge: The answer names Business and Enterprise but never mentions SAML 2.0, which is an expected fact. | Single sign-on is included on the Business and Enterprise plans. Enterprise also adds SCIM provisioning. |
