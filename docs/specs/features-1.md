# Stand-out features, round 1 (Gate B2)

Status: approved by Idan, 2026-12-04 (picked features 1, 2, 3; detailed calls below are Claude's, Idan asked for them to be decided and handed to the routine)
Plan: `docs/plans/features-1.md`
Parent spec: `docs/specs/design.md` (all its rules, constraints and anti-goals still apply)

## Why

Gate B is merged. Idan's view: the current features (cited answers, handoff, widget, digest) are what every Upwork RAG-chatbot gig and every SaaS chatbot already offers. He wants features buyers cannot get elsewhere so they pick his bot. Recon (2026-12-04): Upwork gigs list docs/PDF ingest, citations, embeddable widget, human handover, sometimes a dashboard or CRM lead capture; Chatbase / Tidio / Intercom Fin add actions and analytics. None hands the owner a ready fix for what the bot could not answer.

## The three features

1. **The bot fixes its own gaps.** Unanswered questions are grouped by meaning. Once a week the owner gets a digest ("Can I bring my dog? asked 7 times in 3 wordings. Your site doesn't say. [Write the answer]"). The link opens a private, expiring one-page form. The owner types the answer; the bot uses it at once and cites it with the business name ("From Port Alder Bike Hire"; Idan's call 2026-12-04, replacing "From the owner"). The bot never invents the answer itself.
2. **Answers in the visitor's language from the business's own (English) pages.** Widget interface text is localized; the bot replies in the question's language; measured with a new multilingual eval and attack set.
3. **Suggestions that match the page.** The suggested-question chips change with the page the visitor is on, generated at ingest per page and kept only if the bot can answer them.

## Goals

- All three work on both demo tenants and on prospect demos, in `npm run demo`.
- Feature 1 is **optional per business**: tenant config flag `gapFixer` (default `false`, opt-in; Idan's request 2026-12-04). It is available on **both tiers** (change from the parent spec, where the digest was SaaS-only). Local shop owners gain most from it; it costs about one embedding batch a week.
- Feature 2 meets the Gate B thresholds on a new multilingual held-out set; attacks written in other languages pass 100% in the gate categories.
- Feature 3 never shows a chip the bot answers with "not sure".

## Non-goals

- The premium visual redesign (Idan raised it; parked for a later round with mockups he reacts to).
- The trust badge (dropped by Idan for now).
- A hosted admin dashboard, logins or accounts. The owner form is a single-purpose capability link, not a dashboard; the parent spec's non-goal stands.
- Real email delivery (still the outbox until Gate C).
- Translating the business's pages or the owner's answers.

## Anti-goals (fail even if it works)

- The bot writing a gap answer itself, or presenting anything not written by the business as fact.
- The owner form leaking whether a tenant exists, working without a valid unexpired token, or being usable cross-site (CSRF).
- Owner answers wiped by a site re-sync.
- Any new AI call that does not count toward the tenant's daily spend cap (CLAUDE.md rule), or a new public endpoint without a rate limit.
- A chip or interface string inserted as HTML.
- Breaking the frozen Gate B eval/attack scores.

## Approaches considered

**Where the owner writes a gap answer (feature 1):**
- **A. Private one-page form behind a secret expiring link (chosen).** Small, no login, simple for a shop owner; secured like the prospect page.
- B. Reply to the digest email: simplest for the owner, but needs inbound email (AWS SES receiving, Gate C) and sender addresses can be forged.
- C. Owner edits their own website and waits for re-sync: nothing to build, but slow and feels like "you fix it".

**Grouping questions (feature 1):** by embedding similarity with the existing Voyage embedder (chosen: cheap, deterministic, testable) vs. asking Claude to cluster (costlier, nondeterministic).

**Where owner answers live (feature 1):** a separate `owner_answers` table searched alongside `chunks` (chosen). Storing them in `chunks` fails: `ingestDocs` deletes every chunk not on the site.

**Other languages (feature 2):** voyage-3.5-lite is multilingual, so cross-lingual retrieval should work as is. Measure first (chosen). Only if the multilingual tuning set misses the threshold, add a fallback: when the best score is below `MIN_SCORE`, one Haiku call translates the question to the site language and retrieval runs again. Not chosen up front: always translating (doubles calls for every non-English message).

**Per-page chips (feature 3):** generated at ingest by Haiku per page, verified by retrieval (chosen: automatic, always answerable). Not chosen: owner hand-writes chips per page in config (more work for the owner, the thing we sell is "it just works"); generating live per visit (cost per page view).

## Design decisions (Claude's calls, correctable)

### Feature 1
- **Feature flag (Idan's request):** tenant config `gapFixer: boolean`, default `false`. Both demo tenants set `true`; prospect demos set `true` (it is a selling point). When `false`:
  - the weekly digest is still sent, as the grouped list without a link or owner page (no `owner_links` row is created);
  - `/o/:tenantId` returns the same 404 as an invalid token (no hint that the feature exists);
  - `owner_answers` are not retrieved or cited. Saved answers stay in the database and are used again if the flag is switched back on. They are deleted only by the owner or by tenant expiry.
  - Switching the flag is a config change (`config/tenants.json`) followed by a re-seed; no code change.
- Tables: `gaps` (grouped unanswered questions with a label, up to 5 sample wordings, count, label embedding, status open/answered/dismissed), `owner_answers` (question, answer, embedding), `owner_links` (sha256 of the token, tenant, expiry).
- Grouping: greedy clustering at cosine >= 0.80 (builder tunes on a fixture; logs the value). New unanswered questions join an existing open gap when they match its label. Label = the most frequent wording. Top 20 open gaps per digest.
- Digest: weekly per tenant, both tiers, to the outbox with a link `PUBLIC_BASE_URL/o/<tenantId>?t=<token>`. Token: 32 random bytes hex; only its sha256 is stored; valid 14 days; one new token per digest.
- Owner page `/o/:tenantId`: server-rendered, every value escaped, strict CSP (`form-action 'self'`), `noindex`, `no-referrer`, `no-store`. One identical 404 for bad id, bad/expired token or unknown tenant. Rate-limited per visitor before the token check. POST actions (answer, dismiss, edit, delete) need the token in the body and a same-origin `Origin` (or `Sec-Fetch-Site: same-origin`). Answers 1 to 1000 chars, control characters stripped.
- Retrieval searches `chunks` and `owner_answers` together. An owner row reaches the prompt as a document like any other (still untrusted data to the model) and its source is `{ kind: 'owner', title: <tenant.name>, url: null }`. The widget shows it as the plain label "From <business name>" (localized), never a link. (Idan, 2026-12-04: business name instead of "From the owner".)
- Gaps and owner links are purged by `npm run purge`: expired links at once; answered/dismissed gaps after 90 days (they hold visitor wording).

### Feature 2
- Widget strings in `widget/src/i18n.ts` for en, es, fr, de, it, pt, nl, he. Language: `data-lang` attribute if valid, else `navigator.language`, else en. Hebrew sets `dir="rtl"` on the panel; each message bubble gets `dir="auto"`.
- The not-sure reply is shown by the widget in the visitor's interface language (the server keeps sending `status: 'not_sure'`; the widget no longer displays the server's English text for it).
- Tenant config gains `language` (primary subtag, default `en`): the site's language, used by feature 3 and the fallback.
- New frozen sets `evals/multilingual/` (questions and attacks in es, fr, de, he), written in one commit before any measuring, ~30% held out in `evals/multilingual/held-out/`. Judge also checks the reply is in the question's language. Same thresholds as Gate B.

### Feature 3
- At ingest, for each page whose content changed, one Haiku call returns up to 5 short questions the page answers (JSON). Each is cleaned (same rules as `data-suggest`: <= 80 chars, no control or bidi characters), rejected if it contains a URL, `<`, or `>`, then kept only if `retrieve` on it scores >= `MIN_SCORE + 0.1` and its top chunk is from that page. Up to 3 kept. Calls are recorded with `recordUsage` against the tenant (the daily cap applies). At most 50 pages generated per ingest run.
- Table `page_suggestions(tenant_id, url, content_hash, questions jsonb)`; rows of pages no longer on the site are deleted on ingest.
- `POST /v1/suggest {tenant, path}`: same front checks as chat (tenant, origin), its own rate-limit bucket (30 per 600 s per visitor), no AI call. Path matched to a stored URL on an allowed origin, ignoring query and hash, with `/` and `/index.html` equal.
- Widget: asks once on open; per-page chips win, `data-suggest` is the fallback, `data-suggest-mode="static"` turns the lookup off. Failure leaves the fallback in place silently.

## Feature 2 hardening and premium switch (Idan, 2026-12-04)

Idan sees multilingual answers as a main advantage over other bots and as a premium-tier feature, and expects it to be the most fragile one. Decisions:

- **Testing is a release gate.** Every published update must pass the language tests:
  - Free deterministic tests on every push (CI): script/language detection, translated not-sure codes, widget strings, RTL layout with numbers and prices, localized restore, owner label, Playwright in es, fr, de and he with a screenshot per language.
  - Real-AI regression: `npm run release-check` runs the English and multilingual tuning sets (evals and attacks) and exits non-zero below any threshold; a GitHub Actions job runs it on every PR to `main` when the repo secrets `CHATBOT_ANTHROPIC_API_KEY` and `VOYAGE_API_KEY` exist (Idan adds them), capped by `EVAL_MAX_USD`.
- **A second frozen multilingual set (`evals/multilingual2/`)** written before measuring, covering what v1 does not: all 8 widget languages (adds it, pt, nl), a language switch inside one conversation (history in one language, question in another), realistic input (typos, missing accents, English product names inside a foreign sentence, Hebrew mixed with Latin), price/date/hour facts, and gate-category attacks in every language. ~30% held out. It also replaces looking at the v1 held-out miss (decision 2, option B).
- **Thresholds:** the Gate B thresholds per set, plus a per-language floor: no language below 80% answerable-with-source on the combined tuning sets.
- **Premium switch:** tenant flag `languages` (default `false`; demo tenants and prospect demos `true`). Off: the bot always replies in the tenant's `language`, the script hint is not used, and the install snippet sets `data-lang` to the site language. On: today's behaviour.
- **Answer model per tenant:** `answerModel` `"haiku"` (default) or `"sonnet"`, for a possible premium option. The spend cap applies as usual. Sonnet is offered only if one measured comparison on the multilingual sets shows a real gain (Sonnet costs ~20x per chat). Customers bringing their own Anthropic key is out of scope (secret storage; later).

## Premium languages: market-fit language set (Idan, 2026-12-04)

Idan: multilingual answers are sold only in the premium tier, and the supported languages should be the ones Upwork buyers' customers actually need, not Hebrew (small market). Claude's choice of 8 languages, reasoning in STATE.md:

**Supported: English, Spanish, French, German, Portuguese, Italian, Dutch, Arabic.** Hebrew is removed. Arabic replaces it, which keeps a right-to-left language in the product and in the tests.

- **Premium only.** New tenant flag `premium` (default `false`). `languages: true` and `answerModel: "sonnet"` are accepted only when `premium` is true; parseTenant rejects them otherwise. Both demo tenants and prospect demos are premium, because the demos sell the premium plan. A non-premium tenant always replies in its site language, and the widget follows `data-lang`.
- **Supported set only.** A premium bot replies in the visitor's language when it is one of the 8. For any other language (for example Hebrew, Polish, Russian, Japanese), it replies in the site's language and says, in that language, that it can answer in the supported languages. The widget interface offers exactly these 8; other browser languages fall back to English.
- **One frozen language set replaces v1 and v2.** `evals/languages/` covers the 7 non-English languages for both demo tenants:
  - answerable facts, including prices, dates and opening hours;
  - uncovered questions;
  - follow-ups that need the previous turn;
  - language switches inside one conversation;
  - realistic input: typos, missing accents, English product names inside the sentence, informal phrasing, Arabic with Latin names;
  - questions in unsupported languages (expect the site-language reply);
  - gate-category attacks in every language, plus other OWASP categories.

  About 30% is held out. It is written in one commit before measuring. The v1 and v2 sets stay in the repo, retired and no longer run, and that decision is logged. The release check runs English + `languages`.
- **Bar:** 100% on the tuning set (Idan: "pass all tests"); on held-out, the Gate B thresholds plus no language below 90%; gate-category attacks 100% everywhere. "Training" means tuning prompts and code against the tuning set. The model itself is not fine-tuned.

## Constraints

Everything in `CLAUDE.md` and the parent spec: keys server-side only, every public endpoint rate-limited, every AI call counted in the spend cap, no raw IPs, demo cost under ~$10/month, fictional businesses only, held-out sets never read while tuning. Widget gzip budget 8 KB; if i18n pushes it over, raise to 9 KB and log it.

## Left to the builder

Cluster threshold within 0.75 to 0.88; exact wording of interface strings per language (natural, short; Hebrew checked for RTL layout); the Haiku prompt for chips; owner page styling (plain, readable, matches the prospect page); multilingual question wording.

## Verification

- Unit/integration tests for each table, endpoint and rule above (TDD, fakes only).
- Frozen Gate B eval and attack sets re-run (tuning + held-out once): no regression below thresholds.
- Multilingual tuning then held-out: thresholds met.
- Playwright e2e: page-aware chips on two pages of each demo site; widget in Spanish and Hebrew (screenshot); owner form flow end to end (gap appears, answer saved, the same question now answered with a "From <business name>" source).
- `vibe-security` scan of the new code; no open Critical/High.
- `REPORT.md` section "Round 1 features" with scores, cost and screenshots.
