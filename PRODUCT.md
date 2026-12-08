# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Upwork prospects** (small-business owners, startup founders) evaluating Idan's "secure AI support chatbot" package. They meet the product through the portfolio, a 60-second video and live demo sites, and decide within seconds whether it looks premium and trustworthy.
- **Visitors of a client's site** who open the one-script-tag chat widget and ask questions in their own language.

## Product Purpose

A one-script-tag website widget that answers visitors from a business's own pages and documents, with abuse protection, spend caps and evals built in. Success: a prospect sees it answer correctly on a believable site, sees it refuse to invent facts, and buys.

## Positioning

Sold on security and honesty: answers only from the business's own content, says "not sure" instead of guessing, defends against jailbreaks, and proves it with published eval and attack reports.

## Operating Context

The product is demonstrated on three fictional demo sites in `demo-sites/` (bike-hire, pagestack, kirihama). They are backdrops the widget is shown on in the portfolio, the launch video and live demos, so they must look like real, desirable businesses.

**Kirihama (霧浜亭 Kirihama-tei)**: a fictional small Japanese restaurant by the Kirihama harbour, founded 2009, site in Japanese only. It shows the widget answering English visitors from Japanese pages, a Japanese PDF menu and a photographed printed specials card. Audience for its design: Upwork prospects first (confirmed 2026-12-08); it must still read as a believable neighbourhood restaurant site.

## Capabilities and Constraints

- Demo-site text is the bot's knowledge base and the eval sets depend on it: every sentence, price, page, `menu.pdf` and `seasonal-board.png` stay exactly as they are. Redesigns change look, layout and decoration only; decorative additions are `aria-hidden` and carry no facts (confirmed 2026-12-08).
- No new facts or claims on demo sites without re-running evals.
- Demo sites are static HTML + CSS served by the dev server at `/sites/<name>/`, shared assets in `demo-sites/shared/`. Fonts are self-hosted (no external hosts).
- Imagery for Kirihama: photoreal AI-generated photos (Canva), stored in `demo-sites/shared/`; every pictured dish must be on the menu (confirmed 2026-12-08).
- `test/brand.test.ts` reads the site's accent colour and font generic from its CSS; the widget tag's `data-accent` should match the site.

## Brand Commitments

- Demos use clearly fictional businesses, never real brands; each site's footer says so.
- No militaristic or loaded symbols (e.g. Rising Sun rays) in Japanese-themed decoration.
- Kirihama look (Idan, 2026-12-08): the upscale-restaurant category standard, executed at full craft. Reference: a light, warm photo-led landing page with a large plated-dish hero photo, an elegant serif display headline with one coloured accent, a calm top nav and a dark pill "reserve" button. No fake ratings or review counts.

## Evidence on Hand

Eval and attack reports in `evals/` and `REPORT.md`. No real customers or testimonials exist: never fabricate them.

## Product Principles

1. Truth over polish: nothing on a demo site may contradict the knowledge base.
2. Security is the selling point; every surface models good practice.
3. Demo sites must look like businesses a prospect would want to own.
