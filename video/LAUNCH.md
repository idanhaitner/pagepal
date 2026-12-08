# Launch film (about 99 s)

Composition `Launch` in `src/launch/`. Style reference: the QuickSend launch video (light ground, blur-in headlines, real UI, camera push and pull).

## Make it

From the repo root:

1. `CHROME_PATH=... npx tsx video/capture-launch.ts`: records every take fresh (`ONLY=attack,spam` re-records just those and keeps the rest) from the current site and widget designs against a local dev server with the real AI (a few cents of Haiku). Each answer is checked against what the film says (one retry). It writes `video/public/footage/launch*.{mp4,png,json}`.
2. `npx tsx video/sfx.ts`: synthesizes the three quiet UI sounds (click, send, receive) into `video/public/sfx/`.
3. `npx tsx video/music.ts 110`: synthesizes the background music into `video/public/launch-music.mp3` (made in code, so no licence). Its drums come in on "Introducing"; the music drops out during the attack glitch. Replace the file with a licensed track to change it (same name, 110 s or longer).
4. From `video/`: `npx remotion render Launch out/launch-draft-half.mp4 --scale=0.5` for a draft, or drop `--scale` for full 1080p.

Scene lengths come from the footage (`launchScenes` in `src/launch/Launch.tsx`): each answer gets time to be read in place before the widget lifts out, so a new capture can change the total by a second or two.

## Scenes

| Order | Scene | Footage |
|---|---|---|
| 1 | Opening: a storm of visitor questions, a chat launcher swallows them | code (fictional questions for the three demo sites) |
| 2 | Introducing / "Answers only from your site" | code |
| 3 | The basics: answers from your pages, with links | bike-answer, pagestack-answer (source cards outlined), bike-dog ("I'm not sure" + email handoff) |
| 4 | Any language | kirihama-en, bike-es, bike-ar (Arabic browser, so the window is right-to-left) |
| 5 | Refuses tricks | attack: the screen glitches, snaps back, the attack bubble is tagged BLOCKED, the bot refuses ("26/26 attack prompts refused") |
| 6 | API abuse: rate limit | spam: 21 real sends from one visitor, fast-forwarded and labelled; the 21st gets the widget's real "too fast" reply (the server refuses it before any AI call) |
| 7 | Your week, in one email | phone notification (real digest subject format) that grows into the sample dashboard (fictional numbers; the page itself says so) |
| 8 | Answer once. It learns. | owner-answer (real dashboard, real save), bike-dog-learned ("From Port Alder Bike Hire") |
| 9 | Costs almost nothing | code: $0.33 per 1,000 chats (REPORT.md, measured), limits from config/tenants.json |
| 10 | End card | code |

## Brief changes

- The Kirihama question is "Is the agedashi tofu vegan?" rather than miso soup, because the menu has no miso soup.
- The owner answer ("Dogs are welcome...") is text the fictional owner typed into the real dashboard. The bot's later answer is the real reply.
