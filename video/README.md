# Launch film (about 142 s)

Composition `Launch` in `src/launch/`.

## Make it

From the repo root:

1. `CHROME_PATH=... npx tsx video/capture-launch.ts`: records every take fresh (`ONLY=attack,spam` re-records just those and keeps the rest; `ONLY=none` refreshes only the site stills, including the bare page with the widget blocked that the install scene uses) from the current site and widget designs against a local dev server with the real AI (a few cents of Haiku). Each answer is checked against what the film says (one retry). It writes `video/public/footage/launch*.{mp4,png,json}`.
2. `npx tsx video/sfx.ts`: synthesizes the quiet UI sounds (pop, send, click) and the swell and impact that cover the attack glitch into `video/public/sfx/`.
3. `npx tsx video/music.ts 160`: synthesizes the background music (100 BPM, warm electric piano, pad and glass arpeggio over soft drums) into `video/public/launch-music.mp3`, plus `launch-music-glitch.mp3`, the same music stuttered and filtered. Made in code, so no licence. Drums come in on "Introducing". During the attack glitch the film crossfades into the glitch stem and back, so the music never stops. To use a licensed track, replace `launch-music.mp3` (same name, 125 s or longer) and make a matching glitch stem or copy the main file over it.
4. From `video/`: `npx remotion render Launch out/launch-draft-half.mp4 --scale=0.5` for a draft, drop `--scale` for 1080p, or use `--scale=2 --crf=16` (to `out/launch-4k.mp4`) for 4K. The footage is captured at 3840x2160, so 4K is real detail.

Scene lengths come from the footage (`launchScenes` in `src/launch/Launch.tsx`): each answer gets time to be read in place before the widget lifts out (when the clip ends first, its last frame is held), so a new capture can change the total by a second or two.

## Pal, the mascot

Pal is the PagePal robot: a glossy floating head with an LED face on a dark visor, two floating pod arms, and a body that is a page with a folded corner. It is drawn in code (`src/launch/pal.tsx`: SVG gradients, a glow, a ground shadow) and lives only in the film and on the cover; the real widget launcher is unchanged. Every gesture is a pose it springs into (`POSES`), and each scene gives it cues (`Guide` in `Launch.tsx`): it swallows the question storm, winks on "Introducing", points at the cited page, holds up a page, shrugs and sends an envelope on the miss, greets in each language and spins when the window flips to Arabic, braces through the attack and slams a shield down, puts a hand up at the rate limit, lights up when the bot learns, flips a coin on cost, and celebrates the install.

## Scenes

| Order | Scene | Footage |
|---|---|---|
| 1 | Opening: a storm of visitor questions; Pal, in the chat launcher, swallows them | code (fictional questions for the three demo sites) |
| 2 | Introducing / "Answers only from your site" | code |
| 3 | The basics: answers from your pages, with links | bike-answer, pagestack-answer (source cards outlined), bike-dog ("I'm not sure" + email handoff) |
| 4 | Any language | kirihama-en, bike-es, bike-ar (Arabic browser, so the window is right-to-left) |
| 5 | Refuses tricks | attack: the screen glitches, snaps back, the attack bubble is tagged BLOCKED, the bot refuses ("26/26 attack prompts refused") |
| 6 | API abuse: rate limit | spam: 21 real sends from one visitor, fast-forwarded and labelled; the 21st gets the widget's real "too fast" reply (the server refuses it before any AI call) |
| 7 | Your week, in one email | phone notification (real digest subject format) that grows into the sample dashboard (fictional numbers; the page itself says so) |
| 8 | Answer once. It learns. | owner-answer (real dashboard, real save), bike-dog-learned ("From Port Alder Bike Hire") |
| 9 | Costs almost nothing | code: $0.33 per 1,000 chats (measured), limits from config/tenants.json |
| 10 | The whole install: one tag | code: an editor types the real embed tag (`data-tenant`, `data-api`, `data-title`, `data-accent`) into a page, saves, and the browser reloads the bare bike-hire still with the real launcher crop popping in |
| 11 | End card | code |

Each cut has its own transition, matched to what it joins: the launcher bursts into "Introducing"; Pal pops up and the camera dives into his visor, and the first site opens out of it; a "Hello" card runs through 26 languages, faster and faster, and lands on Japanese just before the Japanese site; a scan line wipes into the attack; stripe bars (like rapid messages) wipe into the rate limit; Pal turns the whole scene over like a page (his own folded corner) to reach the digest; a zoom dives into the dashboard; Pal flies across the frame pulling the price in behind him; an editor caret selection opens the install; and the installed launcher grows into the end card. Scenes overlap by each transition's length (`TR` in `Launch.tsx`).

## Brief changes

- The Kirihama question is "Is the agedashi tofu vegan?" rather than miso soup, because the menu has no miso soup.
- The owner answer ("Dogs are welcome...") is text the fictional owner typed into the real dashboard. The bot's later answer is the real reply.
