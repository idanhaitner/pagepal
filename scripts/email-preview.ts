// Writes sample HTML emails to report/email-preview/ (made-up data) so the design can be reviewed in a browser.
import { mkdirSync, writeFileSync } from 'node:fs';
import { renderEmailHtml } from '../src/notify/emailTemplate.js';

mkdirSync('report/email-preview', { recursive: true });
writeFileSync(
  'report/email-preview/digest.html',
  renderEmailHtml({
    brand: 'Pagestack',
    preheader: '3 questions your bot could not answer this week.',
    heading: "3 questions your bot couldn't answer",
    intro: 'These are the questions visitors asked that your site does not answer yet. Write the answer once and your bot uses it straight away.',
    cards: [
      { title: 'Can Pagestack publish to my intranet?', meta: 'Asked 4 times', note: 'Also asked as: "Does it work on an intranet?"' },
      { title: 'Do you offer a student discount?', meta: 'Asked 2 times' },
      { title: 'Is there a Python SDK?', meta: 'Asked 1 time' },
    ],
    button: { label: 'Answer these questions', href: 'https://chatbot-api.idanhaitner.dev/o/pagestack?t=0000' },
    fallbackLink: 'https://chatbot-api.idanhaitner.dev/o/pagestack?t=0000',
    note: 'Your answers are shown to visitors as "From Pagestack". The link is private and valid for 14 days.',
  }),
);
writeFileSync(
  'report/email-preview/handoff.html',
  renderEmailHtml({
    brand: 'Port Alder Bike Hire',
    preheader: 'A visitor asked: Can I hire a tandem on Sunday?',
    heading: 'A visitor needs a human',
    intro: 'Your bot could not answer this one, so it passed it on to you.',
    quote: { label: 'Their question', text: 'Can I hire a tandem on Sunday for four hours?' },
    rows: [{ label: 'Reply to', value: 'visitor@example.com', href: 'mailto:visitor@example.com' }],
    button: { label: 'Reply to the visitor', href: 'mailto:visitor@example.com' },
    note: 'Reply by email: the bot never writes to visitors itself.',
  }),
);
