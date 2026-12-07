# Portfolio video

A 60-second, captioned, no-voice Upwork video of the support bot, built with [Remotion](https://www.remotion.dev). Design: `docs/specs/portfolio-video.md`. Plan: `docs/plans/portfolio-video.md`.

## 1. Capture the footage (repo root)

```bash
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npx tsx video/capture.ts
```

This starts a local server on port 8789, ingests the demo sites, asks the scripted questions and records each chat at 4K. It writes `video/public/footage/` (clips, stills and `manifest.json`). Each take is checked (the answer cites a source, the attack shows no key, and so on) and retried once.

Needs `CHATBOT_ANTHROPIC_API_KEY` and `VOYAGE_API_KEY` in the root `.env`. A full run uses about 12 chats, well inside the spend cap.

**The 10-minute rule:** the chat rate limit allows 20 messages per 10 minutes per visitor. If a take fails with "temporarily unavailable", wait 10 minutes and run it again.

## 2. Preview

```bash
cd video && npm install && npm run studio
```

## 3. Render

```bash
cd video && npm run render && npm run still
```

Output: `video/out/portfolio-60s.mp4` (1920x1080, 30 fps, H.264) and `video/out/poster.png` (the Upwork thumbnail).

## Music (optional)

Put a royalty-free track at `video/public/music.mp3` and render again. The render script turns music on only when that file exists. It plays quietly, fades in over 1 second and fades out across the end card. Check the track's licence allows commercial use; `public/music.mp3` is gitignored.
