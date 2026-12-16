/**
 * Slice 7.3: sandbox (a test copy of an organization). Pure helpers: what is copied, made-up sample people,
 * id remapping inside copied values, and the comparison used to deploy sandbox settings back to the live
 * organization. No database access here.
 */

export const SANDBOX_LIMITS = { maxSampleLeads: 200, days: 30 } as const;

/**
 * Settings copied into a sandbox, parents first. Customer data, conversations, files, connected accounts, API keys,
 * webhooks and integration credentials are never copied, so a sandbox cannot reach real customers or services.
 */
export const SANDBOX_COPY = [
  'OrganizationSetting', 'PrivacySetting', 'Branch', 'Department', 'Team', 'Workspace', 'Pipeline', 'LeadStage', 'LeadField', 'WorkspaceOption',
  'SupportSetting', 'TicketSla', 'Role', 'User', 'UserRole', 'Label', 'CustomAction', 'CallScript', 'MessageTemplate', 'QuickReply',
  'RoutingRule', 'ScoreRule', 'AutomationRule', 'AutomationFlow', 'LeadForm', 'LandingPage', 'ProcessTemplate', 'ProcessStep',
  'Package', 'PriceList', 'PriceListItem', 'Bundle', 'ContractTemplate', 'LeaveType', 'Holiday', 'ExpenseCategory', 'KbArticle',
  'CustomObject', 'CustomField', 'CustomRule', 'BillingProfile', 'InvoiceSeries', 'Dashboard', 'SavedView',
] as const;

/** What a person sees for each copied kind on the sandbox page. */
export const SANDBOX_COPY_LABELS: Record<string, string> = {
  Workspace: 'Business lines', Pipeline: 'Pipelines', LeadStage: 'Stages', LeadField: 'Lead fields', WorkspaceOption: 'Lists of choices',
  Role: 'Roles', User: 'Team members', AutomationRule: 'Automation rules', AutomationFlow: 'Flows', LeadForm: 'Web forms', MessageTemplate: 'Message templates',
  Package: 'Products', CustomObject: 'Custom modules', Label: 'Labels', RoutingRule: 'Assignment rules', ScoreRule: 'Score rules',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Replaces every id found in `map` anywhere inside a value (strings, arrays, objects). Other values stay. */
export function remapIds<T>(value: T, map: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') return (map.get(value) ?? value) as T;
  if (Array.isArray(value)) return value.map((v) => remapIds(v, map)) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = remapIds(v, map);
    return out as T;
  }
  return value;
}

/** Ids inside a value that are not in `known` (used to refuse deploying a rule that points at sandbox-only things). */
export function unknownIds(value: unknown, known: ReadonlySet<string>, out = new Set<string>()): Set<string> {
  if (isUuid(value)) { if (!known.has(value)) out.add(value); }
  else if (Array.isArray(value)) for (const v of value) unknownIds(v, known, out);
  else if (value && typeof value === 'object' && !(value instanceof Date)) for (const v of Object.values(value)) unknownIds(v, known, out);
  return out;
}

/** Made-up people for sample leads: never a real name, number or address. */
export function samplePerson(i: number) {
  const first = ['Aarav', 'Diya', 'Kabir', 'Meera', 'Rohan', 'Isha', 'Vivaan', 'Anaya', 'Arjun', 'Sara'][i % 10];
  return { name: `${first} Sample ${i + 1}`, mobile: `+9190000${String(10000 + i).slice(-5)}`, email: `sample${i + 1}@example.invalid` };
}

/** Custom field values safe to carry into sample leads: choices, numbers, dates and ticks only (no free text). */
export const SAFE_FIELD_TYPES = new Set(['dropdown', 'select', 'multiselect', 'multi_select', 'number', 'date', 'checkbox', 'boolean', 'currency']);

/** Kinds of settings that can be deployed from a sandbox to the live organization. */
export const DEPLOY_KINDS = { stage: 'Stages', field: 'Lead fields', option: 'Lists of choices', label: 'Labels', rule: 'Automation rules' } as const;
export type DeployKind = keyof typeof DEPLOY_KINDS;

export interface DeployItem { kind: DeployKind; key: string; label: string; data: Record<string, unknown> }
export interface DeployChange { kind: DeployKind; key: string; label: string; action: 'add' | 'change'; changed: string[] }

/** Compares sandbox items with live ones by their natural key: new ones are added, differing ones changed. Nothing is ever deleted. */
export function diffItems(live: readonly DeployItem[], sandbox: readonly DeployItem[]): DeployChange[] {
  const L = new Map(live.map((x) => [`${x.kind}|${x.key}`, x]));
  const out: DeployChange[] = [];
  for (const s of sandbox) {
    const l = L.get(`${s.kind}|${s.key}`);
    if (!l) { out.push({ kind: s.kind, key: s.key, label: s.label, action: 'add', changed: [] }); continue; }
    const changed = Object.keys({ ...s.data, ...l.data }).filter((k) => stable(s.data[k]) !== stable(l.data[k])).sort();
    if (changed.length) out.push({ kind: s.kind, key: s.key, label: s.label, action: 'change', changed });
  }
  const order = Object.keys(DEPLOY_KINDS);
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.label.localeCompare(b.label));
}

/** JSON with sorted keys (values from jsonb come back with keys reordered). */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** A sandbox address: the organization code with a random tail, within the 40-character limit. */
export function sandboxSlug(slug: string, tail: string) {
  return `${slug.slice(0, 40 - 9 - tail.length)}-sandbox-${tail}`.replace(/--+/g, '-');
}

/** Columns compared and copied for each deployable kind, and the column that points at its parent. */
export const DEPLOY_FIELDS: Record<DeployKind, readonly string[]> = {
  stage: ['name', 'position', 'isWon', 'isLost', 'color', 'slaDays', 'requiredFieldKeys', 'setStatus', 'followUpDays', 'winProbability'],
  field: ['key', 'label', 'type', 'options', 'required', 'position', 'isArchived'],
  option: ['kind', 'value', 'label', 'position', 'isArchived', 'connected', 'isDefault'],
  label: ['name', 'color', 'isArchived'],
  rule: ['name', 'trigger', 'idleDays', 'conditions', 'actions', 'isActive', 'isArchived'],
};
export const DEPLOY_PARENT: Record<DeployKind, 'pipelineId' | 'workspaceId'> = {
  stage: 'pipelineId', field: 'workspaceId', option: 'workspaceId', label: 'workspaceId', rule: 'workspaceId',
};
/** The model behind each deployable kind. */
export const DEPLOY_MODEL: Record<DeployKind, string> = {
  stage: 'LeadStage', field: 'LeadField', option: 'WorkspaceOption', label: 'Label', rule: 'AutomationRule',
};

/** The name that identifies an item inside its parent, used when an item has no copy link (made in the sandbox, or in live after the copy). */
export function naturalKey(kind: DeployKind, parent: string | null, d: Record<string, unknown>): string {
  const low = (v: unknown) => String(v ?? '').trim().toLowerCase();
  const own = kind === 'field' ? low(d.key) : kind === 'option' ? `${low(d.kind)}|${low(d.value)}` : low(d.name);
  return `${parent ?? '-'}|${own}`;
}

/** Picks the deployable columns of a row. */
export function pickDeploy(kind: DeployKind, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of DEPLOY_FIELDS[kind]) out[k] = row[k] ?? null;
  return out;
}

/** Days and hours left before a sandbox is removed, for the banner. */
export function sandboxTimeLeft(expiresAt: Date | string, now = new Date()) {
  const ms = new Date(expiresAt).getTime() - now.getTime();
  if (ms <= 0) return 'expired';
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  return d > 0 ? `${d} day${d === 1 ? '' : 's'} left` : `${Math.max(h, 1)} hour${h === 1 ? '' : 's'} left`;
}
