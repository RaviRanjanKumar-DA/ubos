import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { z } from 'zod';
import { AI_CHANNELS, AI_LANGUAGES, AI_MODELS, AI_TONES, CALL_SUMMARY_SCHEMA, CHANNEL_LIMIT, MESSAGE_SCHEMA, SENTIMENTS, defaultWinProbability, winChance } from '@ubos/shared';
import type { Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { scopeFilter } from '../../common/scope';
import { activity } from '../../common/lead-ops';
import { decrypt, encrypt } from '../../auth/crypto';
import { AiService, istMonthStart } from './ai.service';
import { controller, param } from '../../http/router';

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const Settings = z.object({
  apiKey: z.string().trim().min(20).max(300).optional(), removeKey: z.boolean().optional(),
  model: z.enum(keys(AI_MODELS)), isEnabled: z.boolean(), monthlyLimit: z.number().int().min(10).max(100_000),
});
const Write = z.object({
  leadId: z.string().uuid(), channel: z.enum(keys(AI_CHANNELS)), purpose: z.string().trim().min(3).max(300),
  tone: z.enum(keys(AI_TONES)).default('friendly'), language: z.enum(keys(AI_LANGUAGES)).default('english'), notes: z.string().trim().max(1000).optional(),
});
const Summary = z.object({ transcript: z.string().trim().min(40).max(60_000).optional() });
const DAY = 86_400_000;

/** AI assistant: settings (org admins), call summaries, message writing, and the win chance of a lead. */
export class AiController {
  constructor(private db: DbService, private ai: AiService) {}

  /** Whether the assistant can be used (anyone signed in; drives the buttons). */
  status() {
    return this.db.tenant(async (tx) => { const s = await tx.aiSetting.findFirst(); return { enabled: !!(s?.isEnabled && s.apiKeyEnc) }; });
  }

  settings() {
    return this.db.tenant(async (tx) => {
      const s = await tx.aiSetting.findFirst();
      const rows = await tx.aiRequest.findMany({ where: { at: { gte: istMonthStart() }, feature: { not: 'test' } }, select: { feature: true, status: true, inputTokens: true, outputTokens: true } });
      const by = (f: string) => rows.filter((r) => r.feature === f && r.status === 'ok').length;
      return {
        isEnabled: s?.isEnabled ?? false, model: s?.model ?? 'claude-opus-5-5', monthlyLimit: s?.monthlyLimit ?? 500, hasKey: !!s?.apiKeyEnc, keyHint: s?.keyHint ?? null,
        models: Object.entries(AI_MODELS).map(([value, label]) => ({ value, label })),
        usage: { requests: rows.length, callSummaries: by('call_summary'), messages: by('write_message'), failed: rows.filter((r) => r.status !== 'ok').length, inputTokens: rows.reduce((n, r) => n + r.inputTokens, 0), outputTokens: rows.reduce((n, r) => n + r.outputTokens, 0) },
      };
    });
  }

  /** The key is stored encrypted and never shown again (only its last 4 characters); it is not written to the audit log. */
  save(body: unknown) {
    const input = parse(Settings, body);
    return this.db.tenant(async (tx) => {
      const old = await tx.aiSetting.findFirst();
      const key = input.removeKey ? { apiKeyEnc: null, keyHint: null } : input.apiKey ? { apiKeyEnc: encrypt(input.apiKey), keyHint: input.apiKey.slice(-4) } : {};
      const hasKey = input.removeKey ? false : !!(input.apiKey || old?.apiKeyEnc);
      if (input.isEnabled && !hasKey) throw new BadRequestException({ code: 'AI_NO_KEY', message: 'Add the Claude key before switching the assistant on' });
      const data = { model: input.model, isEnabled: input.isEnabled, monthlyLimit: input.monthlyLimit, updatedById: auth().userId, ...key };
      const s = old ? await tx.aiSetting.update({ where: { id: old.id }, data }) : await tx.aiSetting.create({ data: { tenantId: tenantId(), ...data } });
      await this.db.audit(tx, { entity: 'ai', entityId: s.id, action: 'ai.settings_saved', newValue: { model: s.model, isEnabled: s.isEnabled, monthlyLimit: s.monthlyLimit, key: input.removeKey ? 'removed' : input.apiKey ? 'changed' : 'unchanged' } });
      return { ok: true, hasKey: !!s.apiKeyEnc, keyHint: s.keyHint };
    });
  }

  /** Checks a key (the one typed, or the saved one) with a tiny request. */
  async test(body: unknown) {
    const input = parse(z.object({ apiKey: z.string().trim().min(20).max(300).optional(), model: z.enum(keys(AI_MODELS)).optional() }), body);
    const saved = await this.db.tenant((tx) => tx.aiSetting.findFirst());
    const apiKey = input.apiKey ?? (saved?.apiKeyEnc ? decrypt(saved.apiKeyEnc) : null);
    if (!apiKey) throw new BadRequestException({ code: 'AI_NO_KEY', message: 'Type the Claude key to test it' });
    const r = await this.ai.json<{ ok: boolean }>('test', { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }, 'Reply with {"ok": true}.', 'Connection check.', {}, { apiKey, model: input.model ?? saved?.model ?? 'claude-opus-5-5' });
    return { ok: r.ok === true };
  }

  /** Summary, sentiment and next steps from the call's text (from the provider, or pasted now and kept on the call). */
  async summarize(id: string, body: unknown) {
    const input = parse(Summary, body ?? {});
    const { call, lead } = await this.db.tenant(async (tx) => {
      const call = await tx.call.findUnique({ where: { id } });
      const lead = call?.leadId ? await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id: call.leadId }] }, include: { customer: { select: { name: true } }, workspace: { select: { name: true } } } }) : null;
      if (!call || !lead) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found' });
      if (input.transcript) await tx.call.update({ where: { id }, data: { transcript: input.transcript } });
      return { call: { ...call, transcript: input.transcript ?? call.transcript }, lead };
    });
    if (!call.transcript) throw new BadRequestException({ code: 'NO_TRANSCRIPT', message: 'This call has no text yet. Paste the conversation or your call notes to summarize it.' });
    const r = await this.ai.json<{ summary: string; sentiment: keyof typeof SENTIMENTS; customerIntent: string; nextSteps: string[]; followUpInDays: number | null }>(
      'call_summary', CALL_SUMMARY_SCHEMA,
      `You summarize sales calls for ${ctx().tenant!.name}, an Indian business, for the salesperson's CRM notes. Be factual: use only what the conversation says. The conversation may be in English, Hindi or a mix; write the summary in simple English. Leave out pleasantries.`,
      `Business line: ${lead.workspace.name}\nCustomer: ${lead.customer.name}\nCall: ${call.direction === 'outbound' ? 'we called the customer' : 'the customer called us'}, ${Math.round(call.talkSec / 60)} min\n\nConversation:\n<transcript>\n${call.transcript}\n</transcript>`,
      { leadId: lead.id, callId: id },
    );
    const sentiment = r.sentiment in SENTIMENTS ? r.sentiment : 'neutral';
    const nextSteps = (r.nextSteps ?? []).slice(0, 4).map((s) => String(s).slice(0, 200));
    return this.db.tenant(async (tx) => {
      await tx.call.update({ where: { id }, data: { aiSummary: String(r.summary).slice(0, 2000), aiSentiment: sentiment, aiIntent: String(r.customerIntent ?? '').slice(0, 200) || null, aiNextSteps: nextSteps, summarizedAt: new Date() } });
      await tx.leadActivity.create({ data: activity(lead, auth().userId, { type: 'remark', remark: `AI call summary (${SENTIMENTS[sentiment].toLowerCase()}): ${String(r.summary).slice(0, 1500)}`, data: { callId: id, ai: true, nextSteps } }) });
      return { summary: r.summary, sentiment, customerIntent: r.customerIntent, nextSteps, followUpInDays: typeof r.followUpInDays === 'number' && r.followUpInDays >= 0 && r.followUpInDays <= 365 ? r.followUpInDays : null };
    });
  }

  /** A draft WhatsApp / SMS / email for a lead, from its stage, recent notes and the last call summary. Never sent here. */
  async write(body: unknown) {
    const input = parse(Write, body);
    const ctxText = await this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.update'), { id: input.leadId }] }, include: { customer: { select: { name: true } }, workspace: { select: { name: true } } } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const [stage, notes, lastCall, me] = await Promise.all([
        tx.leadStage.findUnique({ where: { id: lead.stageId }, select: { name: true } }),
        tx.leadActivity.findMany({ where: { leadId: lead.id, remark: { not: null }, type: { in: ['remark', 'call', 'follow_up'] } }, orderBy: { createdAt: 'desc' }, take: 5, select: { remark: true, createdAt: true } }),
        tx.call.findFirst({ where: { leadId: lead.id, aiSummary: { not: null } }, orderBy: { startedAt: 'desc' }, select: { aiSummary: true } }),
        tx.user.findUnique({ where: { id: auth().userId }, select: { name: true } }),
      ]);
      return { lead, text: [`Customer: ${lead.customer.name}`, `Business line: ${lead.workspace.name}`, `Stage: ${stage?.name ?? '—'}`, `Salesperson: ${me?.name ?? ''}`,
        lastCall?.aiSummary ? `Last call summary: ${lastCall.aiSummary}` : null,
        notes.length ? `Recent notes (newest first):\n${notes.map((n) => `- ${n.remark}`).join('\n')}` : null].filter(Boolean).join('\n') };
    });
    const limit = CHANNEL_LIMIT[input.channel];
    const r = await this.ai.json<{ subject: string | null; body: string }>(
      'write_message', MESSAGE_SCHEMA,
      `You write ${AI_CHANNELS[input.channel]} messages that a salesperson at ${ctx().tenant!.name} (India) sends to a customer. Write in ${AI_LANGUAGES[input.language]}, tone: ${AI_TONES[input.tone].toLowerCase()}. Keep it under ${limit} characters. Use only facts from the context; never invent prices, discounts, dates or promises. No placeholders in square brackets. ${input.channel === 'email' ? 'Give a short subject line.' : 'Subject must be null. No markdown.'} Sign off with the salesperson's first name.`,
      `${ctxText.text}\n\nWhat the message should do: ${input.purpose}${input.notes ? `\nExtra points from the salesperson: ${input.notes}` : ''}`,
      { leadId: input.leadId },
    );
    return { subject: input.channel === 'email' ? (r.subject ?? '').slice(0, 150) || null : null, body: String(r.body ?? '').slice(0, limit + 200) };
  }

  /** Win chance (0–100), the reasons, and the next best action — worked out from the lead's own facts, no AI call. */
  winChance(id: string) {
    return this.db.tenant(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await scopeFilter(tx, 'crm.lead.view'), { id }] }, include: { customer: { select: { mobile: true } } } });
      if (!lead) throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Lead not found' });
      const now = Date.now();
      const [prob, sourceRate, answeredCalls, replied] = await Promise.all([
        this.stageProb(tx, lead.stageId),
        this.sourceWinRate(tx, lead.workspaceId, lead.source),
        tx.call.count({ where: { leadId: id, answered: true } }),
        tx.conversation.findMany({ where: { leadId: id }, select: { id: true } }).then((cs) => cs.length ? tx.message.count({ where: { direction: 'in', createdAt: { gte: new Date(now - 14 * DAY) }, conversationId: { in: cs.map((c) => c.id) } } }) : 0),
      ]);
      return winChance({
        stageProb: prob.prob, isWon: prob.isWon, isLost: prob.isLost, sourceWinRate: sourceRate,
        daysOpen: Math.floor((now - lead.createdAt.getTime()) / DAY),
        daysSinceActivity: lead.lastActivityAt ? Math.floor((now - lead.lastActivityAt.getTime()) / DAY) : null,
        openFollowUp: !!lead.nextFollowUpAt, overdueFollowUp: !!lead.nextFollowUpAt && lead.nextFollowUpAt.getTime() < now,
        answeredCalls, customerReplied: replied > 0, expectedClosePassed: !!lead.expectedCloseAt && lead.expectedCloseAt.getTime() < now - DAY,
        hasMobile: !!lead.customer.mobile,
      });
    });
  }

  private async stageProb(tx: Tx, stageId: string) {
    const st = await tx.leadStage.findUnique({ where: { id: stageId } });
    if (!st) return { prob: 0, isWon: false, isLost: false };
    if (st.isWon || st.isLost) return { prob: st.isWon ? 100 : 0, isWon: st.isWon, isLost: st.isLost };
    if (st.winProbability !== null) return { prob: st.winProbability, isWon: false, isLost: false };
    const open = await tx.leadStage.findMany({ where: { pipelineId: st.pipelineId, isWon: false, isLost: false }, orderBy: { position: 'asc' }, select: { id: true } });
    return { prob: defaultWinProbability(Math.max(0, open.findIndex((s) => s.id === stageId)), open.length || 1), isWon: false, isLost: false };
  }

  /** Won ÷ closed for this business line and source; null when fewer than 5 have closed. */
  private async sourceWinRate(tx: Tx, workspaceId: string, source: string) {
    const closed = await tx.leadStage.findMany({ where: { OR: [{ isWon: true }, { isLost: true }] }, select: { id: true, isWon: true } });
    const [won, lost] = await Promise.all([
      tx.lead.count({ where: { workspaceId, source, deletedAt: null, stageId: { in: closed.filter((s) => s.isWon).map((s) => s.id) } } }),
      tx.lead.count({ where: { workspaceId, source, deletedAt: null, stageId: { in: closed.filter((s) => !s.isWon).map((s) => s.id) } } }),
    ]);
    return won + lost >= 5 ? won / (won + lost) : null;
  }
}

/** Routes of AiController (Express). */
export const AiRoutes = controller({ prefix: 'api/v1', feature: 'module.crm', create: (get) => new AiController(get(DbService), get(AiService)) }, (r, c) => {
  r.get('ai/status', {}, () => c.status());
  r.get('ai/settings', { perm: 'ai.manage' }, () => c.settings());
  r.put('ai/settings', { perm: 'ai.manage' }, (req) => c.save(req.body));
  r.post('ai/settings/test', { perm: 'ai.manage', status: 200 }, (req) => c.test(req.body));
  r.post('calls/:id/summary', { perm: 'crm.lead.update', status: 200 }, (req) => c.summarize(param(req, 'id'), req.body));
  r.post('ai/write', { perm: 'crm.lead.update', status: 200 }, (req) => c.write(req.body));
  r.get('leads/:id/win-chance', { perm: 'crm.lead.view' }, (req) => c.winChance(param(req, 'id')));
});

