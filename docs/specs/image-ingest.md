# Image ingest (OCR with Claude vision), premium

Status: draft for Idan's approval, 2026-12-07. Nothing is built.

## Intent

Some customers' menus, price lists or opening hours exist only as photos on their site, or as scanned PDFs with no text layer. Today the crawler reads HTML and text PDFs only, so the bot cannot answer from those. Idan wants this to be automatic: no per-image config, no helper. It is a **premium** feature (the existing `premium` switch), not a new tier.

## Goals

- With `imageIngest: true` (premium only), an ingest finds images on the crawled pages, reads the ones that contain useful text with Claude vision, and ingests that text like any other page. A visitor can then ask about it and get a cited answer.
- Scanned PDFs (text layer empty or near empty) are read the same way.
- Every vision call counts toward the tenant's daily spend cap and the global provider ledger.
- Re-ingest of unchanged images costs $0.

## Non-goals

- No upload feature. The image must already be on the public web.
- No OCR in the live chat path; extraction happens only at ingest.
- No handwriting or complex-layout guarantees; quality is measured, not promised.
- No new tier, no Sonnet option unless the model sample (below) shows Haiku fails.
- Prospect demos (`crawlSite`) are out of scope for v1; revisit after the tenant path works.

## Anti-goals (failures even if it "works")

- An image fetch that can reach an internal address (SSRF).
- A hostile image whose text tells the model to act ("ignore previous instructions") and gets that text into the index unmarked. Extracted text is untrusted page content, same as HTML text, and goes through the existing prompt-injection handling.
- An ingest that spends past the cap, or an unbounded image count on a large site.
- Any key or provider detail in logs or responses. Log names and counts only.

## Constraints (from the project rules)

- Premium-only: `parseTenant` rejects `imageIngest: true` without `premium: true`, like `languages`.
- Spend: check `checkSpend` before each call, `recordUsage` after each. Stop at the cap.
- Keys from env only. No raw IPs in logs.
- Cost target: first ingest of a typical small site under about $0.05 (estimate, not measured).

## Approaches considered

- **A. Owner lists image URLs in config.** Predictable, but customers cannot supply URLs; Idan would do it by hand per tenant. Rejected: Idan wants it automatic.
- **B. Auto-discover images on crawled pages, filter, extract (chosen).** Zero config; cost bounded by pre-filter, per-ingest ceiling and cache.
- **C. Auto-discover only by alt-text and filename heuristics.** Misses real menus named `IMG_2041.jpg`. Rejected.

Cross-origin image hosts (Wix, Squarespace CDNs): Idan chose to **allow** them through the existing SSRF guard. Pages and PDFs stay same-origin.

## Design

1. **Config.** `Tenant.imageIngest?: boolean` (parseTenant fills false; requires `premium`). Add to `config/tenants*.json` for tenants that opt in.
2. **Collect.** Extend `fetchPage` to also return image candidates from `<img src>`, `srcset` (largest), lazy-load attributes (`data-src`), and `<a href>` to image files (`ASSET` already knows the extensions). Resolve against the final URL; http(s) only; drop `data:` URIs.
3. **Free pre-filter (no AI).** Drop `.svg`, `.ico`, `.gif`; filename or alt matching `logo|icon|avatar|sprite|favicon`; HTML `width`/`height` under 300 when declared; de-duplicate by URL across the whole crawl (headers and footers repeat). After fetch: drop bodies under about 20 KB; drop types other than jpeg, png, webp.
4. **Fetch safely.** Use `guardedFetch` from `src/security/ssrf.ts` (as `prospect.ts` does), https only for cross-origin hosts, existing 5 MB cap and timeout, redirects re-validated by the guard, content-type allow-list checked against the bytes' magic number, not only the header.
5. **Extract.** One vision call per image to Haiku 5.5 (`MODELS.answer`). The prompt asks for a faithful transcription of any menu, prices, hours or contact text in the image's own language, or the single token `NONE`. A food photo, hero shot or logo returns `NONE`. Extend `LlmRequest.messages[].content` to allow image and document blocks (`string | blocks[]`); keep the string path unchanged.
6. **Scanned PDFs.** In `fetchPage`, if `unpdf` returns under about 30 characters per page, send the PDF (within the 5 MB cap and a page limit) to vision as a document block. Otherwise unchanged.
7. **Cache.** New table `image_cache(tenant_id, sha256, text, created_at)`. Key on the SHA-256 of the bytes. Store `NONE` as an empty text so negative results are cached too. A re-ingest of unchanged bytes makes no call.
8. **Spend guards.** Before each call: `checkSpend`; if over the cap, stop extracting and finish the ingest with what is done. Per-ingest ceiling: 30 images and $0.05, whichever comes first. After each call: `recordUsage`. Log counts only (found, filtered, extracted, none, cached, skipped for cap).
9. **Ingest.** Each extracted text becomes `Doc { url: <image url>, title: <page title or file name>, text }` and goes through `ingestDocs` unchanged, so chunking, embedding, removal of stale chunks, and citation links work as for pages.
10. **Docs.** Product handbook: premium rows, status, FAQ, cost, revision log, as required by CLAUDE.md. Update `STATE.md` decisions.

## Testing and measurement

- Unit tests with stub `fetch`/`Llm`: candidate collection, pre-filter, SSRF refusal (private IP, redirect to private IP), cache hit makes no call, `NONE` is cached, cap stops the run, premium gate in `parseTenant`.
- One new demo fixture: a menu photo (fictional restaurant, generated image) inside `demo-sites/kirihama` or a small fourth fixture, so an eval item can only be answered from the image.
- One real-AI sample (a few cents, needs Idan's go-ahead): run the fixture through Haiku 5.5 and Sonnet 5.5, compare transcription. Switch the model only if Haiku clearly fails.

## Left to the builder

- Exact thresholds (300 px, 20 KB, 30 images, $0.05) may be tuned after the sample. Tuned 2026-12-07: size floor lowered to 8 KB after the language sample; after the photo-condition sample (`evals/vision-report.md`) the worst-case image estimate is 5,000 input tokens and the prompt pairs prices within vertical columns and on the dish line.
- Exact prompt wording and the near-empty-PDF threshold.
- File layout (`src/ingest/images.ts` is suggested).

## Risks to watch

- Ingest spend raises the same daily cap chat uses, so a big first ingest can eat the day's chat budget. The per-ingest ceiling limits this; keep it below the default cap.
- Ingest embeddings are still not counted toward the cap (known Low finding); out of scope here.
