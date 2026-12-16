import type { AppManifest, AppSettingDef } from '@ubos/shared';

/** Slice 7.4 web helpers: shapes from the API and the app builder form. */

export interface Named { key: string; text: string }
export interface AppCard {
  id: string; key: string; name: string; tagline: string; description: string; publisher: string; website: string | null; category: string; categoryLabel: string;
  color: string; version: string; installs: number; own: boolean; listed: boolean; installed?: boolean;
  scopes: Named[]; events: Named[]; settings: AppSettingDef[]; hasLeadTab: boolean; leadActions: string[];
}
export interface Installed {
  id: string; app: AppCard; version: string; status: 'active' | 'disabled' | 'suspended'; installedAt: string; workspace: string | null;
  scopes: Named[]; settings: Record<string, string | boolean>; secretsSet: string[];
  update: { version: string; scopes: Named[]; events: Named[] } | null;
}
export interface BuiltApp {
  id: string; key: string; name: string; tagline: string; description: string; publisher: string; website: string | null; category: string; color: string;
  version: string; manifest: AppManifest; status: string; reviewNote: string | null; listed: boolean; installs: number;
  draft: { version: string; manifest: AppManifest } | null;
}

/** The builder form keeps lists as JSON text so developers can paste them. */
export interface BuilderForm {
  key: string; name: string; tagline: string; description: string; publisher: string; website: string; category: string; color: string; version: string;
  scopes: string[]; events: string[]; webhookUrl: string; installUrl: string; uninstallUrl: string; tabLabel: string; tabUrl: string;
  settingsJson: string; actionsJson: string;
}

export const emptyForm = (publisher = ''): BuilderForm => ({
  key: '', name: '', tagline: '', description: '', publisher, website: '', category: 'other', color: '#5b3fd6', version: '1.0.0',
  scopes: ['leads:read'], events: [], webhookUrl: '', installUrl: '', uninstallUrl: '', tabLabel: '', tabUrl: '', settingsJson: '[]', actionsJson: '[]',
});

export function formFrom(a: BuiltApp): BuilderForm {
  const m = a.draft?.manifest ?? a.manifest;
  return {
    key: a.key, name: a.name, tagline: a.tagline, description: a.description, publisher: a.publisher, website: a.website ?? '', category: a.category, color: a.color,
    version: a.draft?.version ?? a.version, scopes: [...m.scopes], events: [...m.events], webhookUrl: m.webhookUrl ?? '', installUrl: m.installUrl ?? '', uninstallUrl: m.uninstallUrl ?? '',
    tabLabel: m.leadTab?.label ?? '', tabUrl: m.leadTab?.url ?? '', settingsJson: JSON.stringify(m.settings, null, 2), actionsJson: JSON.stringify(m.leadActions, null, 2),
  };
}

/** Turns the form into the API body; a JSON mistake comes back as a message instead. */
export function bodyFrom(f: BuilderForm): { body?: Record<string, unknown>; error?: string } {
  const list = (text: string) => { try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v : null; } catch { return null; } };
  const settings = list(f.settingsJson);
  const leadActions = list(f.actionsJson);
  if (!settings) return { error: 'Settings must be a JSON list, for example [{"key":"token","label":"API token","type":"secret","required":true}]' };
  if (!leadActions) return { error: 'Lead buttons must be a JSON list, for example [{"key":"sync","label":"Send to Tally","url":"https://…"}]' };
  const opt = (s: string) => s.trim() || null;
  return {
    body: {
      key: f.key.trim(), name: f.name.trim(), tagline: f.tagline.trim(), description: f.description.trim(), publisher: f.publisher.trim(), website: opt(f.website),
      category: f.category, color: f.color, version: f.version.trim(),
      manifest: {
        scopes: f.scopes, events: f.events, webhookUrl: opt(f.webhookUrl), installUrl: opt(f.installUrl), uninstallUrl: opt(f.uninstallUrl),
        settings, leadTab: f.tabUrl.trim() ? { label: f.tabLabel.trim() || 'App', url: f.tabUrl.trim() } : null, leadActions,
      },
    },
  };
}

export const statusTone = (s: string) => (s === 'approved' ? 'ok' : s === 'submitted' ? 'warn' : s === 'rejected' || s === 'suspended' ? 'bad' : 'grey') as 'ok' | 'warn' | 'bad' | 'grey';
export const statusText = (s: string, listed: boolean) =>
  ({ draft: 'Private', submitted: 'Waiting for review', approved: listed ? 'Listed' : 'Approved', rejected: 'Changes asked', suspended: 'Suspended by UBOS' } as Record<string, string>)[s] ?? s;
export const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
