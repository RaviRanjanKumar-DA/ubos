import type { Tx } from '@ubos/database';
import { CHAT_EVENTS, formatMoney, slackEscape, teamsEscape, type ChatProvider } from '@ubos/shared';
import { webBase } from '../modules/connected/providers';

/** One alert, before it is shaped for Slack or Teams. Texts from people are escaped when shaped. */
export interface ChatMessage { title: string; facts: [string, string][]; detail?: string; link?: string }

const inr = (paise: unknown, currency?: unknown) => (typeof paise === 'number' ? formatMoney(paise, typeof currency === 'string' ? currency : 'INR') : '');

/**
 * Queues channel alerts for an event (6.7), in the same transaction as the change. Only alerts that listen to the
 * event and the business line are used; mobile, email and message text are left out unless the channel allows them.
 */
export async function queueChatAlerts(tx: Tx, tenantId: string, workspaceId: string | null, event: string, data: Record<string, unknown>) {
  if (!(event in CHAT_EVENTS)) return 0;
  const alerts = await tx.chatAlert.findMany({
    where: { isActive: true, events: { has: event }, app: { isActive: true, webhookUrlEnc: { not: null } }, OR: [{ workspaceId: null }, ...(workspaceId ? [{ workspaceId }] : [])] },
    select: { appId: true, app: { select: { provider: true, includeDetails: true } } },
  });
  if (!alerts.length) return 0;
  const apps = new Map(alerts.map((a) => [a.appId, a.app]));
  const base = await describe(tx, workspaceId, event, data);
  if (!base) return 0;
  const rows = [...apps.entries()].map(([appId, app]) => {
    const m: ChatMessage = { ...base.msg, facts: [...base.msg.facts, ...(app.includeDetails ? base.private : [])], detail: app.includeDetails ? base.msg.detail : undefined };
    return { tenantId, appId, event, summary: m.title.slice(0, 200), payload: shape(app.provider as ChatProvider, m) as object };
  });
  await tx.chatDelivery.createMany({ data: rows });
  return rows.length;
}

async function describe(tx: Tx, workspaceId: string | null, event: string, d: Record<string, unknown>): Promise<{ msg: ChatMessage; private: [string, string][] } | null> {
  const leadId = typeof d.leadId === 'string' ? d.leadId : null;
  const lead = leadId ? await tx.lead.findUnique({ where: { id: leadId }, select: { id: true, ownerId: true, stageId: true, source: true, lostReason: true, customer: { select: { name: true, code: true, mobile: true, email: true } } } }) : null;
  const customer = lead?.customer ?? (typeof d.customerId === 'string' ? await tx.customer.findUnique({ where: { id: d.customerId }, select: { name: true, code: true, mobile: true, email: true } }) : null);
  const [ws, owner, stage] = await Promise.all([
    workspaceId ? tx.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }) : null,
    lead?.ownerId ? tx.user.findUnique({ where: { id: lead.ownerId }, select: { name: true } }) : null,
    lead ? tx.leadStage.findUnique({ where: { id: lead.stageId }, select: { name: true } }) : null,
  ]);
  const name = customer?.name ?? (typeof d.name === 'string' ? d.name : 'A customer');
  const facts: [string, string][] = [];
  if (ws) facts.push(['Business line', ws.name]);
  if (customer?.code) facts.push(['Customer', customer.code]);
  const priv: [string, string][] = [];
  if (customer?.mobile) priv.push(['Mobile', customer.mobile]);
  if (customer?.email) priv.push(['Email', customer.email]);
  const link = leadId ? `${webBase()}/app/leads/${leadId}` : undefined;
  let title: string; let detail: string | undefined;
  switch (event) {
    case 'lead.created': title = `New lead: ${name}`; if (d.source ?? lead?.source) facts.push(['Source', String(d.source ?? lead?.source)]); break;
    case 'lead.updated': title = d.transfer ? `Lead moved to this business line: ${name}` : `Repeat enquiry: ${name}`; if (typeof d.remark === 'string') detail = d.remark; break;
    case 'lead.stage_changed': title = `${name} moved to ${String(d.stageName ?? stage?.name ?? 'a new stage')}`; break;
    case 'lead.won': title = `Won: ${name}`; break;
    case 'lead.lost': title = `Lost: ${name}`; if (d.lostReason) facts.push(['Reason', String(d.lostReason)]); break;
    case 'quote.accepted': title = `Quote ${d.number ? `#${d.number} ` : ''}accepted by ${name}`; facts.push(['Amount', inr(d.totalPaise, d.currency)]); break;
    case 'payment.received': title = `Payment of ${inr(d.amountPaise)} from ${name}`; if (d.mode) facts.push(['Mode', String(d.mode)]); break;
    case 'contract.signed': title = `Contract ${d.number ? `#${d.number} ` : ''}signed by ${name}`; break;
    case 'process.completed': title = `After-sale process completed for ${name}`; break;
    case 'whatsapp.received': title = `WhatsApp message from ${name}`; if (typeof d.text === 'string') detail = d.text.slice(0, 500); break;
    case 'call.logged': title = `Call with ${name}`; if (typeof d.talkSec === 'number') facts.push(['Talk time', `${Math.round(d.talkSec / 60)} min`]); break;
    case 'record.created': {
      title = `New ${String(d.objectKey ?? 'record')} #${String(d.number ?? '')}: ${String(d.title ?? '')}`.trim();
      return { msg: { title, facts, link: d.recordId && d.objectKey ? `${webBase()}/app/records/${String(d.objectKey)}/${String(d.recordId)}` : undefined }, private: [] };
    }
    default: return null;
  }
  if (owner) facts.push(['Owner', owner.name]);
  if (stage && event !== 'lead.stage_changed') facts.push(['Stage', stage.name]);
  return { msg: { title, facts: facts.filter(([, v]) => v), detail, link }, private: priv };
}

/** The body for the provider: Slack Block Kit, or a Teams Adaptive Card for a Workflows webhook. */
export function shape(provider: ChatProvider, m: ChatMessage) {
  if (provider === 'slack') {
    const e = slackEscape;
    const lines = m.facts.map(([k, v]) => `*${e(k)}:* ${e(v)}`).join('\n');
    return {
      text: e(m.title),
      blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: `*${e(m.title)}*${lines ? `\n${lines}` : ''}${m.detail ? `\n>${e(m.detail).replace(/\n/g, '\n>')}` : ''}` } },
        ...(m.link ? [{ type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open in UBOS' }, url: m.link }] }] : []),
      ],
      unfurl_links: false, unfurl_media: false,
    };
  }
  const e = teamsEscape;
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null,
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
        body: [
          { type: 'TextBlock', text: e(m.title), weight: 'Bolder', wrap: true },
          ...(m.facts.length ? [{ type: 'FactSet', facts: m.facts.map(([k, v]) => ({ title: e(k), value: e(v) })) }] : []),
          ...(m.detail ? [{ type: 'TextBlock', text: e(m.detail), wrap: true, isSubtle: true }] : []),
        ],
        ...(m.link ? { actions: [{ type: 'Action.OpenUrl', title: 'Open in UBOS', url: m.link }] } : {}),
      },
    }],
  };
}
