import { describe, expect, it } from 'vitest';
import { askBreaksRules, readReviewReply, readReviewUrl, replyTooLong, reviewAskText, starNumber } from './google-reviews';

describe('Google reviews', () => {
  it('takes Google’s own links and a Place ID, nothing else', () => {
    expect(readReviewUrl(' https://g.page/r/Cabc123/review ')).toBe('https://g.page/r/Cabc123/review');
    expect(readReviewUrl('https://maps.app.goo.gl/abc')).toBeTruthy();
    expect(readReviewUrl('ChIJN1t_tDeuEmsRUsoyG83frY4')).toBe('https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4');
    for (const bad of ['http://g.page/r/x', 'https://g.page.evil.com/r', 'https://evil.com/?g.page', 'https://user@g.page/r', 'javascript:alert(1)', 'g.page/r/x', '', 'https://sites.google.com/x']) expect(readReviewUrl(bad)).toBeNull();
  });
  it('reads stars, words for asking and limits', () => {
    expect([starNumber('ONE'), starNumber('FIVE'), starNumber('STAR_RATING_UNSPECIFIED')]).toEqual([1, 5, null]);
    expect(reviewAskText('Batraa Vastu', '  ')).toContain('Batraa Vastu');
    expect(reviewAskText('X', 'Please write')).toBe('Please write');
    expect(replyTooLong('अ'.repeat(1_365))).toBe(false);
    expect(replyTooLong('अ'.repeat(1_366))).toBe(true);
  });
  it('notices what Google forbids', () => {
    for (const s of ['Get 10% discount for a review', 'Give us 5 stars', 'five-star please', 'Review करें और इनाम पाएँ']) expect(askBreaksRules(s)).toBe(true);
    for (const s of ['Please tell others about us', 'Your freedom to write what you think']) expect(askBreaksRules(s)).toBe(false);
  });
  it('reads the AI draft safely', () => {
    expect(readReviewReply({ reply: ' Thank you ' })).toBe('Thank you');
    expect(readReviewReply({ reply: 3 })).toBe('');
    expect(readReviewReply(null)).toBe('');
  });
});
