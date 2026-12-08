# Launch film (60 s)

Composition `Launch` in `src/launch/`. Style reference: the QuickSend launch video (light ground, blur-in headlines, real UI, camera push and pull).

## Make it

From the repo root:

1. `CHROME_PATH=... npx tsx video/capture-launch.ts`: records every take fresh from the current site and widget designs against a local dev server with the real AI (a few cents of Haiku). Each answer is checked against what the film says (one retry). It writes `video/public/footage/launch*.{mp4,png,json}`.
2. `npx tsx video/sfx.ts`: synthesizes the sound effects into `video/public/sfx/`.
3. From `video/`: `npx remotion render Launch out/launch-draft-half.mp4 --scale=0.5` for a draft, or drop `--scale` for full 1080p.

Music: put a licensed track at `video/public/music.mp3`. Set the `musicStartSec` prop so its first kick lands on "Introducing" at 9 s. Without the file, the film renders with sound effects only.

## Scenes

| Time | Scene | Footage |
|---|---|---|
| 0:00 | Cold open: one question, three languages | kirihama-en, bike-es, bike-ar (Arabic browser, so the window is right-to-left) |
| 0:09 | Introducing / "Answers only from your site" | code |
| 0:14 | Never makes things up | bike-answer (source cards outlined), bike-dog ("I'm not sure" + email handoff) |
| 0:22.5 | Refuses tricks | attack (red barrier, "26/26 attack prompts refused") |
| 0:29 | Your week, in one email | phone notification (real digest subject format), then the sample dashboard (fictional numbers, labelled) |
| 0:38 | Answer once. It learns. | owner-answer (real dashboard, real save), bike-dog-learned ("From Port Alder Bike Hire") |
| 0:49 | Costs almost nothing | code: $0.33 per 1,000 chats (REPORT.md, measured), limits from config/tenants.json |
| 0:54 | End card | code |

Scenes 5 and 6 run 10% longer than the brief (8.8 s and 11 s) so every line can be read.

## Brief changes

- The Kirihama question is "Is the agedashi tofu vegan?" rather than miso soup, because the menu has no miso soup.
- The owner answer ("Dogs are welcome...") is text the fictional owner typed into the real dashboard. The bot's later answer is the real reply.
