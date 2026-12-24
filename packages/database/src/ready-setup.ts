import { STAGE_COLORS, inLanguage, missingOf, packHidden, stageKinds, fieldKey, type BusinessPack, type PackLanguage, type PackPart } from '@ubos/shared';
import type { Tx } from './tenant-context';

/** Stage names of a business line made without a ready setup. */
export const DEFAULT_STAGES = ['New', 'Contacted', 'Interested', 'Follow-up', 'Demo', 'Negotiation', 'Won', 'Lost'];

/** What a ready setup would add to a business line. Nothing that is already there is changed or removed. */
export interface SetupPlan {
  /** replace: the starting stages, never used, become the new ones. add: a new pipeline next to the old one. skip: it is there already. */
  stages: { mode: 'replace' | 'add' | 'skip'; pipeline: string; names: string[] };
  fields: string[];
  lists: { sources: string[]; lostReasons: string[]; labels: string[] };
  messages: { script: string | null; replies: string[]; email: string | null };
  /** auto: starts by itself on a win. manual: another process does that already, so this one is started by hand. */
  process: { name: string; steps: string[]; mode: 'auto' | 'manual' | 'skip' };
  menu: string[];
}
interface Line { tenantId: string; workspaceId: string }

/** The first pipeline when it is exactly as made and nothing refers to its stages yet. */
async function untouchedPipeline(tx: Tx, { workspaceId }: Line) {
  const pipelines = await tx.pipeline.findMany({ where: { workspaceId }, include: { stages: { orderBy: { position: 'asc' } } } });
  if (pipelines.length !== 1) return null;
  const s = pipelines[0].stages;
  if (s.map((x) => x.name).join('|') !== DEFAULT_STAGES.join('|') || s.some((x) => x.slaDays || x.setStatus || x.followUpDays !== null || x.winProbability !== null || x.requiredFieldKeys.length)) return null;
  const used = await Promise.all([
    tx.lead.count({ where: { workspaceId } }), tx.callScript.count({ where: { workspaceId, stageId: { not: null } } }), tx.automationRule.count({ where: { workspaceId } }),
    tx.automationFlow.count({ where: { workspaceId } }), tx.aiAgent.count({ where: { workspaceId } }), tx.sequence.count({ where: { workspaceId } }),
  ]);
  return used.some((n) => n > 0) ? null : pipelines[0];
}

export async function planSetup(tx: Tx, line: Line, p: BusinessPack, lang: PackLanguage): Promise<SetupPlan> {
  const { tenantId, workspaceId } = line, where = { workspaceId };
  const [fresh, pipeline, fields, options, labels, scripts, replies, email, processes, ws] = await Promise.all([
    untouchedPipeline(tx, line), tx.pipeline.findFirst({ where: { workspaceId, name: { equals: p.pipeline, mode: 'insensitive' } } }),
    tx.leadField.findMany({ where, select: { label: true } }), tx.workspaceOption.findMany({ where: { workspaceId, kind: { in: ['lead_source', 'lost_reason'] } }, select: { kind: true, label: true } }),
    tx.label.findMany({ where: { tenantId, OR: [{ workspaceId }, { workspaceId: null }] }, select: { name: true } }), tx.callScript.findMany({ where, select: { title: true } }), tx.quickReply.findMany({ where, select: { title: true } }),
    tx.messageTemplate.findFirst({ where: { tenantId, channel: 'email', name: p.email.name, language: lang } }), tx.processTemplate.findMany({ where: { workspaceId, isArchived: false }, select: { name: true, trigger: true } }),
    tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { menuHidden: true } }),
  ]);
  const of = (kind: string) => options.filter((o) => o.kind === kind).map((o) => o.label);
  const script = inLanguage(p.script.title, lang);
  return {
    stages: { mode: fresh ? 'replace' : pipeline ? 'skip' : 'add', pipeline: p.pipeline, names: p.stages.map((s) => s.name) },
    fields: missingOf(p.fields.map((f) => f.label), fields.map((f) => f.label)),
    lists: { sources: missingOf(p.sources, of('lead_source')), lostReasons: missingOf(p.lostReasons, of('lost_reason')), labels: missingOf(p.labels, labels.map((l) => l.name)) },
    messages: { script: missingOf([script], scripts.map((s) => s.title))[0] ?? null, replies: missingOf(p.replies.map((r) => inLanguage(r.title, lang)), replies.map((r) => r.title)), email: email ? null : p.email.name },
    process: { name: p.process.name, steps: p.process.steps.map((s) => s.name), mode: missingOf([p.process.name], processes.map((x) => x.name)).length ? (processes.some((x) => x.trigger === 'won') ? 'manual' : 'auto') : 'skip' },
    menu: missingOf(packHidden(p), ws.menuHidden),
  };
}

/** Copies the chosen parts of a ready setup into a business line and says what was added. */
export async function applySetup(tx: Tx, line: Line & { userId: string }, p: BusinessPack, lang: PackLanguage, parts: readonly PackPart[]): Promise<SetupPlan> {
  const { tenantId, workspaceId, userId } = line, plan = await planSetup(tx, line, p, lang), on = new Set(parts);
  if (on.has('stages') && plan.stages.mode !== 'skip') {
    const stages = stageKinds(p).map((s, position) => ({
      tenantId, name: s.name, position, isWon: s.isWon, isLost: s.isLost, slaDays: s.sla ?? null, followUpDays: s.followUp ?? null, winProbability: s.isWon || s.isLost ? null : s.win ?? null,
      color: s.isWon ? '#cdeed8' : s.isLost ? '#f6d0cb' : STAGE_COLORS[position % STAGE_COLORS.length],
    }));
    const old = plan.stages.mode === 'replace' ? await untouchedPipeline(tx, line) : null;
    if (old) {
      await tx.leadStage.deleteMany({ where: { pipelineId: old.id } });
      await tx.pipeline.update({ where: { id: old.id }, data: { name: p.pipeline, stages: { create: stages } } });
    } else await tx.pipeline.create({ data: { tenantId, workspaceId, name: p.pipeline, position: await tx.pipeline.count({ where: { workspaceId } }), stages: { create: stages } } });
  }
  if (on.has('fields') && plan.fields.length) {
    const keys = (await tx.leadField.findMany({ where: { workspaceId }, select: { key: true } })).map((f) => f.key), start = keys.length;
    const ws = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { valueFieldKey: true } });
    for (const [i, f] of p.fields.filter((x) => plan.fields.includes(x.label)).entries()) {
      const key = fieldKey(f.label, keys);
      keys.push(key);
      await tx.leadField.create({ data: { tenantId, workspaceId, key, label: f.label, type: f.type, options: f.options ?? [], position: start + i } });
      if (f.dealValue && !ws.valueFieldKey) await tx.workspace.update({ where: { id: workspaceId }, data: { valueFieldKey: key } });
    }
  }
  if (on.has('lists')) {
    const have = await tx.workspaceOption.findMany({ where: { workspaceId, kind: { in: ['lead_source', 'lost_reason'] } }, select: { kind: true, value: true } });
    const add = async (kind: string, names: string[], value: (label: string, taken: string[]) => string) => {
      const taken = have.filter((o) => o.kind === kind).map((o) => o.value);
      for (const label of names) { const v = value(label, taken); taken.push(v); await tx.workspaceOption.create({ data: { tenantId, workspaceId, kind, value: v, label, position: taken.length } }); }
    };
    await add('lead_source', plan.lists.sources, fieldKey);
    await add('lost_reason', plan.lists.lostReasons, (l) => l);
    await tx.label.createMany({ data: plan.lists.labels.map((name) => ({ tenantId, workspaceId, name })) });
  }
  if (on.has('messages')) {
    if (plan.messages.script) await tx.callScript.create({ data: { tenantId, workspaceId, title: plan.messages.script, body: inLanguage(p.script.body, lang) } });
    await tx.quickReply.createMany({ data: p.replies.filter((r) => plan.messages.replies.includes(inLanguage(r.title, lang))).map((r) => ({ tenantId, workspaceId, title: inLanguage(r.title, lang), body: inLanguage(r.body, lang), createdById: userId })) });
    if (plan.messages.email) await tx.messageTemplate.create({ data: { tenantId, channel: 'email', name: p.email.name, language: lang, category: 'utility', subject: inLanguage(p.email.subject, lang), body: inLanguage(p.email.body, lang), variables: ['name'], createdById: userId } });
  }
  if (on.has('process') && plan.process.mode !== 'skip') {
    await tx.processTemplate.create({
      data: {
        tenantId, workspaceId, name: p.process.name, trigger: plan.process.mode === 'auto' ? 'won' : 'manual', createdById: userId,
        steps: { create: p.process.steps.map((s, position) => ({ tenantId, position, name: s.name, instructions: s.how ?? null, dueDays: s.days })) },
      },
    });
  }
  const ws = on.has('menu') && plan.menu.length ? await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { menuHidden: true } }) : null;
  await tx.workspace.update({ where: { id: workspaceId }, data: { template: p.key, ...(ws ? { menuHidden: [...ws.menuHidden, ...plan.menu] } : {}) } });
  return plan;
}
