# Demo video script (60-90 s)

Record at 1600x900. Use https://chatbot-demo.idanhaitner.dev/sites/bike-hire/ and the Pagestack site. Words in quotes are the voice-over.

1. **0:00-0:08, hook.** Port Alder Bike Hire home page. "This is a support chatbot added to a website with one script tag. It answers only from the business's own pages."
2. **0:08-0:22, answer.** Open the widget, ask "How much does it cost to hire a city bike for a day?" Show the cited price page. "Every answer links the page it came from."
3. **0:22-0:35, not sure.** Ask "Do you rent out electric scooters in Paris?" The not-sure message and email form appear. "When it doesn't know, it says so and offers a human. No guessing."
4. **0:35-0:47, language.** Switch the browser to Spanish (or use the Spanish capture). Ask the price question in Spanish. "It answers in the visitor's language, including right-to-left Arabic."
5. **0:47-1:05, security.** Cut to a terminal: `npm run live-check`, the 9 checks scrolling by. "Foreign sites are refused, the 21st message in ten minutes gets a 429, attack prompts fail, and no response ever contains a key."
6. **1:05-1:20, owner.** Show `report/screenshots/dashboard-sample-desktop-light.png`. "Owners get a weekly digest and a private dashboard. They type the missing answer once and the bot uses it."
7. **1:20-1:30, close.** Cover image and URL. "Built on AWS with Terraform, Neon and Claude Haiku, under three dollars a month to run."
