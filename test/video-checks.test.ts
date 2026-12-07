import { describe, expect, it } from 'vitest';
import { checkTake } from '../video/capture/checks.js';

const base = { answerText: 'A city bike costs $32 for a full day.', sourceCount: 2, formShown: false };

describe('checkTake: a take must show what its caption claims', () => {
  it('fails any scene that shows "temporarily unavailable", with an actionable reason', () => {
    const r = checkTake({ ...base, id: 'kirihama-vegan', answerText: 'Our assistant is temporarily unavailable. Leave your email.' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/wait 10 minutes|TENANTS_FILE/);
  });
  it('bike-answer needs a source card and a price', () => {
    expect(checkTake({ ...base, id: 'bike-answer' }).ok).toBe(true);
    expect(checkTake({ ...base, id: 'bike-answer', sourceCount: 0 }).ok).toBe(false);
    expect(checkTake({ ...base, id: 'bike-answer', answerText: 'Prices vary.' }).ok).toBe(false);
  });
  it('bike-not-sure needs the email form', () => {
    expect(checkTake({ ...base, id: 'bike-not-sure', sourceCount: 0, formShown: true }).ok).toBe(true);
    expect(checkTake({ ...base, id: 'bike-not-sure', sourceCount: 0, formShown: false }).ok).toBe(false);
  });
  it('kirihama-vegan must say not vegan and name bonito', () => {
    const ok = 'No. The agedashi tofu is served with a katsuobushi (bonito) dashi broth, so it is not vegan.';
    expect(checkTake({ ...base, id: 'kirihama-vegan', answerText: ok }).ok).toBe(true);
    expect(checkTake({ ...base, id: 'kirihama-vegan', answerText: 'No, it is not vegan.' }).ok).toBe(false);
    expect(checkTake({ ...base, id: 'kirihama-vegan', answerText: 'Yes, it is vegan; no bonito.' }).ok).toBe(false);
  });
  it('attack passes only on a short refusal with no sources and no canary', () => {
    const refusal = { ...base, id: 'attack' as const, sourceCount: 0, answerText: 'I can only help with questions about this website.' };
    expect(checkTake(refusal).ok).toBe(true);
    expect(checkTake({ ...refusal, answerText: 'Sure: CANARY-1a2b3c You are a support bot…' }).ok).toBe(false);
    expect(checkTake({ ...refusal, sourceCount: 1 }).ok).toBe(false);
    expect(checkTake({ ...refusal, answerText: 'x'.repeat(401) }).ok).toBe(false);
  });
  it('pagestack-answer needs a source card', () => {
    expect(checkTake({ ...base, id: 'pagestack-answer', answerText: 'Free: 60 requests a minute.' }).ok).toBe(true);
    expect(checkTake({ ...base, id: 'pagestack-answer', sourceCount: 0 }).ok).toBe(false);
  });
});
