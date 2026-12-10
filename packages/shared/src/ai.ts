// AI assistant: the organization's own Claude key writes call summaries and messages; win chance and the next best
// action are worked out here from the lead's own facts (no AI call, no cost).

export const AI_MODELS = { 'claude-opus-5-5': 'Claude Opus 5.5 (best)', 'claude-sonnet-5-5': 'Claude Sonnet 5.5 (faster)', 'claude-haiku-5-5': 'Claude Haiku 5.5 (cheapest)' } as const;
export type AiModel = keyof typeof AI_MODELS;
export const AI_CHANNELS = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' } as const;
export const AI_TONES = { friendly: 'Friendly', formal: 'Formal', short: 'Short and direct' } as const;
export const AI_LANGUAGES = { english: 'English', hindi: 'Hindi', hinglish: 'Hinglish (Hindi in English letters)' } as const;
export const SENTIMENTS = { positive: 'Positive', neutral: 'Neutral', negative: 'Negative' } as const;

export interface WinFacts {
  stageProb: number;            // the stage's win chance, 0–100
  isWon: boolean; isLost: boolean;
  sourceWinRate: number | null; // won ÷ closed for leads from the same source in this business line (null: too few)
  daysOpen: number;
  daysSinceActivity: number | null;
  openFollowUp: boolean; overdueFollowUp: boolean;
  answeredCalls: number;        // conversations on the phone
  customerReplied: boolean;     // a message from the customer in the last 14 days
  expectedClosePassed: boolean;
  hasMobile: boolean;
}
export interface WinFactor { text: string; effect: 'up' | 'down' }

const logit = (p: number) => Math.log(p / (1 - p));
const clampP = (p: number) => Math.min(0.97, Math.max(0.03, p));

/** Win chance (0–100) with the reasons behind it, and the one thing to do next. */
export function winChance(f: WinFacts): { percent: number; label: 'High' | 'Medium' | 'Low'; factors: WinFactor[]; nextAction: string } {
  if (f.isWon) return { percent: 100, label: 'High', factors: [{ text: 'Won', effect: 'up' }], nextAction: 'Ask for a review or a referral' };
  if (f.isLost) return { percent: 0, label: 'Low', factors: [{ text: 'Lost', effect: 'down' }], nextAction: 'Try again later with a new offer' };
  const factors: WinFactor[] = [];
  let z = logit(clampP(f.stageProb / 100));
  if (f.sourceWinRate !== null) {
    z = 0.7 * z + 0.3 * logit(clampP(f.sourceWinRate));
    factors.push({ text: `Leads from this source win ${Math.round(f.sourceWinRate * 100)}% of the time`, effect: f.sourceWinRate * 100 >= f.stageProb ? 'up' : 'down' });
  }
  const add = (delta: number, text: string) => { z += delta; factors.push({ text, effect: delta > 0 ? 'up' : 'down' }); };
  if (f.daysSinceActivity !== null && f.daysSinceActivity <= 3) add(0.4, 'Worked on in the last 3 days');
  else if (f.daysSinceActivity === null || f.daysSinceActivity > 30) add(-1.4, f.daysSinceActivity === null ? 'Never worked on' : `No activity for ${f.daysSinceActivity} days`);
  else if (f.daysSinceActivity > 14) add(-0.8, `No activity for ${f.daysSinceActivity} days`);
  if (f.overdueFollowUp) add(-0.5, 'Follow-up is overdue');
  else if (!f.openFollowUp) add(-0.3, 'No follow-up planned');
  if (f.answeredCalls > 0) add(0.3, `${f.answeredCalls} phone conversation${f.answeredCalls > 1 ? 's' : ''}`);
  if (f.customerReplied) add(0.4, 'Customer wrote back recently');
  if (f.daysOpen > 90) add(-0.5, `Open for ${f.daysOpen} days`);
  if (f.expectedClosePassed) add(-0.4, 'Expected close date has passed');
  const percent = Math.round(100 / (1 + Math.exp(-z)));
  const nextAction = f.overdueFollowUp ? 'Follow-up is overdue: call today'
    : f.customerReplied && (f.daysSinceActivity ?? 99) > 0 ? 'Reply to the customer now'
    : f.answeredCalls === 0 && f.hasMobile ? 'Call: no conversation yet'
    : f.expectedClosePassed ? 'Update the expected close date'
    : !f.openFollowUp ? 'Plan the next follow-up'
    : 'Send something useful to keep in touch';
  return { percent, label: percent >= 60 ? 'High' : percent >= 30 ? 'Medium' : 'Low', factors, nextAction };
}

/** The structured reply we ask Claude for when summarizing a call. */
export const CALL_SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Three to five short sentences: what the customer wants, what was agreed, open questions.' },
    sentiment: { type: 'string', enum: Object.keys(SENTIMENTS) },
    customerIntent: { type: 'string', description: 'What the customer is trying to buy or solve, in a few words.' },
    nextSteps: { type: 'array', items: { type: 'string' }, description: 'Concrete actions for the salesperson, most important first (at most 4).' },
    followUpInDays: { type: ['integer', 'null'], description: 'When to follow up, in days from today, if the call says so.' },
  },
  required: ['summary', 'sentiment', 'customerIntent', 'nextSteps', 'followUpInDays'],
  additionalProperties: false,
} as const;

export const MESSAGE_SCHEMA = {
  type: 'object',
  properties: { subject: { type: ['string', 'null'], description: 'Email subject; null for WhatsApp and SMS.' }, body: { type: 'string' } },
  required: ['subject', 'body'],
  additionalProperties: false,
} as const;

/** Safe length per channel for a written message. */
export const CHANNEL_LIMIT: Record<keyof typeof AI_CHANNELS, number> = { whatsapp: 900, sms: 300, email: 2500 };
