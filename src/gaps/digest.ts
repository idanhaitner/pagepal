import type { Db } from '../db/client.js';
import type { Embedder } from '../ai/embedder.js';
import type { Tenant } from '../tenants/types.js';
import { openGaps, type Gap } from './cluster.js';
import { createOwnerLink, OWNER_LINK_DAYS } from './ownerLinks.js';

// eslint-disable-next-line no-control-regex
const flat = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
/** Markdown output: backslash-escape every Markdown special (and @, and the colon of ://) in visitor-derived text so it renders as plain text, never a link, image or autolink. */
const md_ = (s: string) => s.replace(/[\\`*_{}[\]()#+\-.!|<>~@]/g, '\\$&').replace(/:\/\//g, '\\://');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Weekly digest of questions the bot could not answer. Creates an owner link only when the tenant has the gap fixer on and there are gaps. */
export async function buildGapDigest(
  db: Db,
  _embedder: Embedder,
  tenant: Tenant,
  opts: { since: Date; baseUrl: string; now?: Date },
): Promise<{ subject: string; text: string; markdown: string; link: string | null; gaps: Gap[] }> {
  const gaps = await openGaps(db, tenant.id);
  if (gaps.length === 0) {
    const msg = `Nothing came up that your bot could not answer since ${opts.since.toISOString().slice(0, 10)}.`;
    return { subject: 'Your bot answered everything this week', text: msg, markdown: msg, link: null, gaps };
  }
  const subject = `${plural(gaps.length, 'question')} your bot couldn't answer this week`;

  const text: string[] = [];
  const md: string[] = [];
  gaps.forEach((g, i) => {
    const label = flat(g.label);
    const head = `(asked ${plural(g.count, 'time')}, ${plural(g.wordings.length, 'wording')})`;
    const also = g.wordings.map(flat).filter((w) => w && w !== label).map((w) => `"${w}"`);
    text.push(`${i + 1}. ${label}  ${head}`);
    md.push(`${i + 1}. ${md_(label)}  ${head}`);
    if (also.length) {
      text.push(`   Also asked as: ${also.join(' · ')}`);
      md.push(`   Also asked as: ${also.map(md_).join(' · ')}`);
    }
    text.push('');
    md.push('');
  });

  let link: string | null = null;
  const tail: string[] = [];
  if (tenant.gapFixer === true) {
    const { token } = await createOwnerLink(db, tenant.id, opts.now ?? new Date());
    link = `${opts.baseUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(tenant.id)}?t=${token}`;
    tail.push(`Write the answers here (private link, valid ${OWNER_LINK_DAYS} days):`, link, '',
      `Your bot will use your answers right away and show them as "From ${tenant.name}".`);
  }
  return {
    subject,
    text: [`Subject: ${subject}`, '', ...text, ...tail].join('\n').trimEnd() + '\n',
    markdown: [`# ${subject}`, '', ...md, ...tail].join('\n').trimEnd() + '\n',
    link,
    gaps,
  };
}
