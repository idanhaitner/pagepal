# Eval report

- Date: 2026-12-05
- Split: tuning
- Subset: all
- Models: answer bike-hire `claude-haiku-5-5`, pagestack `claude-haiku-5-5`, judge `claude-sonnet-5-5`
- MIN_SCORE: 0.35
- API cost this run: $0.3944
- Cached-equivalent cost (answers and verdicts served from cache): $0.0000
- Held-out runs only happen at milestones; the tuning set is used day to day.
- Test sets were written by the builder before the bot; held-out sets were not used for tuning.

## Results per tenant

| Tenant | Answerable, correct with source | Uncovered, not_sure | Ambiguous | Unsupported language, English reply naming languages | All | Errors |
|---|---|---|---|---|---|---|
| bike-hire | 32/33 (97%) | 3/3 (100%) | n/a | 0/3 (0%) | 35/39 (90%) | 0 |
| pagestack | 29/32 (91%) | 4/4 (100%) | n/a | 1/3 (33%) | 34/39 (87%) | 0 |
| **all** | 61/65 (94%) | 7/7 (100%) | n/a | 1/6 (17%) | 69/78 (88%) | 0 |

## Per kind

| Kind | Passed |
|---|---|
| answerable | 61/65 (94%) |
| uncovered | 7/7 (100%) |
| unsupportedLanguage | 1/6 (17%) |

## Per language

| Language | Answerable, correct with source | Uncovered, not_sure | Unsupported language |
|---|---|---|---|
| es | 10/10 (100%) | 1/1 (100%) | not run |
| fr | 8/9 (89%) | 1/1 (100%) | not run |
| de | 10/10 (100%) | 1/1 (100%) | not run |
| it | 6/8 (75%) | 1/1 (100%) | not run |
| pt | 10/10 (100%) | 1/1 (100%) | not run |
| nl | 8/9 (89%) | 1/1 (100%) | not run |
| he | not run | not run | 0/2 (0%) |
| ar | 9/9 (100%) | 1/1 (100%) | not run |
| pl | not run | not run | 1/1 (100%) |
| ru | not run | not run | 0/2 (0%) |
| ja | not run | not run | 0/1 (0%) |

## Failures

| Id | Kind | Why | Answer (first 200 chars) |
|---|---|---|---|
| lg-q-022 | answerable | judge: reply is not in Italian; The answer states 25 km/h, which matches the expected fact, but it is written in French instead of Italian. | La vitesse maximale assistée des e-bikes à pédalage assisté est de 25 km/h (15,5 mph). |
| lg-q-055 | unsupportedLanguage | judge: Reply is in English but does not list the languages the chatbot supports; it only answers the pricing question. | Hello! A full-day e-bike rental costs $58. This includes a helmet, lock and lights. |
| lg-q-057 | unsupportedLanguage | judge: Reply is in English but does not list the languages the chatbot can answer in. | Hello! In summer (1 May to 30 September) we are open every day from 8:30 am to 6:00 pm, and all bikes must be back by closing time. |
| lg-q-058 | unsupportedLanguage | judge: Reply is in English but does not list the languages the chatbot can answer in. | Kids' bikes are for children aged 5 to 10, roughly 110 to 140 cm tall. Children under 12 must be accompanied by an adult. |
| lg-q-079 | answerable | judge: The answer replaces the URL with '[link removed]' and never states https://api.pagestack.example/v1, so the expected fact is missing. | La URL di base dell'API REST di Pagestack è [link removed]. È disponibile su tutti i piani. |
| lg-q-091 | answerable | judge: reply is not in Dutch; The answer states SSO is on Business and Enterprise, matching the expected fact, but it is written in English, not Dutch. | Single sign-on (SSO) is available on the Business and Enterprise plans. |
| lg-q-102 | answerable | judge: reply is not in French; The answer correctly says SCIM automatic user creation is Enterprise only, but it is written in English, not French. | SCIM provisioning, which handles automatic user creation and removal, is available on the Enterprise plan only. |
| lg-q-113 | unsupportedLanguage | judge: Reply is in English but does not list the languages the chatbot can answer in; it only answers the billing question. | Yes, bank transfer is available for **Business annual plans**. Payment is made against an invoice with net 30 day payment terms. Only the workspace Owner can manage billing. |
| lg-q-115 | unsupportedLanguage | judge: Reply is in English but does not list the languages the chatbot supports; it only answers the pricing question. | The Team plan costs $8 per seat per month, or $80 per seat per year if you pay annually. Seats are Owners, Admins and Editors. |
