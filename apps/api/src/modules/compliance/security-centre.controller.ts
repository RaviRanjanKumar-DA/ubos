import bcrypt from 'bcryptjs';
import { ADMIN_ROLE, incidentClocks, postureScore, riskLevel, riskScore, type PostureCheck } from '@ubos/shared';
import { computeAuditHash } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { activePeople, holdersOf } from './holders';
import { controller } from '../../http/router';

const DAY = 86_400_000;
/** The published development password (docs/DEV_LOGINS.md); an account still using it is open to anyone. */
const KNOWN_PASSWORDS = ['Ubos@2026dev'];
const AUDIT_WINDOW = 5000;
/** bcrypt is slow on purpose: a result per stored hash is remembered (a new password means a new hash). */
const weakCache = new Map<string, boolean>();
async function isKnown(hash: string) {
  let r = weakCache.get(hash);
  if (r === undefined) {
    r = false;
    for (const pw of KNOWN_PASSWORDS) if (await bcrypt.compare(pw, hash)) { r = true; break; }
    if (weakCache.size > 5000) weakCache.clear();
    weakCache.set(hash, r);
  }
  return r;
}

/** Security centre (6.9): live checks of this organization's set-up, each with what to fix. Organization admins. */
export class SecurityCentreController {
  constructor(private db: DbService) {}

  centre() {
    return this.db.tenant(async (tx) => {
      const now = Date.now();
      const [settings, people, sessions, apiKeys, hooks, incidents, risks, drill, infosec, logs] = await Promise.all([
        tx.organizationSetting.findFirst(),
        activePeople(tx),
        tx.session.groupBy({ by: ['userId'], where: { userId: { not: null } }, _max: { lastUsedAt: true } }),
        tx.apiKey.findMany({ where: { revokedAt: null }, select: { name: true, lastUsedAt: true, createdAt: true } }),
        tx.webhookSubscription.findMany({ where: { isActive: true }, select: { url: true } }),
        tx.securityIncident.findMany({ where: { status: { not: 'closed' } }, select: { detectedAt: true, certInReportable: true, certInReportedAt: true, personalData: true, dpbNotifiedAt: true } }),
        tx.complianceRisk.findMany({ where: { status: { not: 'closed' } }, select: { likelihood: true, impact: true, ownerId: true, reviewAt: true } }),
        tx.restoreDrill.findFirst({ where: { success: true }, orderBy: { performedAt: 'desc' }, select: { performedAt: true } }),
        tx.compliancePolicy.findFirst({ where: { key: 'infosec', archivedAt: null, version: { gt: 0 } }, select: { id: true, version: true } }),
        tx.auditLog.findMany({ orderBy: { id: 'desc' }, take: AUDIT_WINDOW }),
      ]);
      const admins = holdersOf(people, ['org.security.manage', 'org.user.manage', 'org.role.manage']);
      const adminNo2fa = admins.filter((p) => !p.totpEnabled);
      const with2fa = people.filter((p) => p.totpEnabled).length;
      const lastSeen = new Map(sessions.map((s) => [s.userId!, s._max.lastUsedAt]));
      const dormant = people.filter((p) => now - p.createdAt.getTime() > 90 * DAY && (!lastSeen.get(p.id) || now - lastSeen.get(p.id)!.getTime() > 90 * DAY));
      // Known passwords: only accounts that never changed their first password are tried (bounded work).
      const candidates = people.filter((p) => !p.passwordChangedAt).slice(0, 12);
      const hashes = candidates.length ? await tx.user.findMany({ where: { id: { in: candidates.map((p) => p.id) } }, select: { id: true, passwordHash: true } }) : [];
      const weak: string[] = [];
      for (const h of hashes) if (await isKnown(h.passwordHash)) weak.push(h.id);
      const staleKeys = apiKeys.filter((k) => now - (k.lastUsedAt ?? k.createdAt).getTime() > 90 * DAY);
      const plainHooks = hooks.filter((h) => !h.url.startsWith('https://'));
      const overdue = incidents.filter((i) => { const c = incidentClocks(i); return (c.certIn && !c.certIn.done && c.certIn.late) || (c.dpb && !c.dpb.done && c.dpb.late); });
      const riskGaps = risks.filter((r) => riskLevel(riskScore(r.likelihood, r.impact)) !== 'low' && (!r.ownerId || (r.reviewAt && r.reviewAt.getTime() < now)));
      const ackDone = infosec ? await tx.policyAck.count({ where: { policyId: infosec.id, version: infosec.version } }) : 0;
      // Audit chain over the latest entries (the full check is on the Audit log page).
      const chain = [...logs].reverse();
      let chainOk = true;
      for (let i = 0; i < chain.length; i++) {
        const l = chain[i];
        if (i > 0 && l.prevHash !== chain[i - 1].hash) { chainOk = false; break; }
        if (computeAuditHash({ ...l, prevHash: l.prevHash }) !== l.hash) { chainOk = false; break; }
      }
      const list = (ps: { name: string }[], max = 5) => ps.slice(0, max).map((p) => p.name).join(', ') + (ps.length > max ? ` and ${ps.length - max} more` : '');
      const s = settings ?? { require2faRoles: [] as string[], sessionIdleMinutes: 480, maxFailedLogins: 5, lockMinutes: 15, ipAllowlist: [] as string[], mcpEnabled: false, mcpAllowWrite: true };

      const checks: PostureCheck[] = [
        { key: 'known_password', title: 'No account uses a published password', weight: 4, ok: weak.length === 0, detail: weak.length ? `${weak.length} account(s) still sign in with the demo password: ${list(people.filter((p) => weak.includes(p.id)))}` : 'No account uses the demo password.', fix: '/app/users' },
        { key: 'admin_2fa', title: 'Every admin uses two-factor sign-in', weight: 4, ok: adminNo2fa.length === 0, detail: adminNo2fa.length ? `Without 2FA: ${list(adminNo2fa)}` : `${admins.length} admin(s), all with 2FA.`, fix: '/app/settings/security' },
        { key: 'require_2fa', title: '2FA is required for the admin role', weight: 2, ok: s.require2faRoles.includes(ADMIN_ROLE), detail: s.require2faRoles.length ? `Required for: ${s.require2faRoles.join(', ')}` : 'Not required for any role.', fix: '/app/settings/security' },
        { key: 'staff_2fa', title: 'Most staff use 2FA', weight: 1, ok: people.length ? with2fa / people.length >= 0.8 : null, detail: `${with2fa} of ${people.length} people (${people.length ? Math.round((with2fa / people.length) * 100) : 0}%).`, fix: '/app/settings/security' },
        { key: 'admin_count', title: 'Few people hold admin rights', weight: 1, ok: admins.length <= Math.max(3, Math.ceil(people.length * 0.1)), detail: `${admins.length} of ${people.length} people can manage users, roles or security.`, fix: '/app/roles' },
        { key: 'dormant', title: 'No unused accounts', weight: 2, ok: dormant.length === 0, detail: dormant.length ? `Not signed in for 90 days: ${list(dormant)}` : 'Everyone signed in within 90 days.', fix: '/app/users' },
        { key: 'lockout', title: 'Accounts lock after wrong passwords', weight: 1, ok: s.maxFailedLogins <= 10 && s.lockMinutes >= 5, detail: `${s.maxFailedLogins} tries, then ${s.lockMinutes} minutes locked.`, fix: '/app/settings/security' },
        { key: 'session_timeout', title: 'Idle sessions end within 4 hours', weight: 1, ok: s.sessionIdleMinutes <= 240, detail: `Idle sessions end after ${s.sessionIdleMinutes} minutes.`, fix: '/app/settings/security' },
        { key: 'ip_allowlist', title: 'Sign-in limited to office networks (optional)', weight: 1, ok: s.ipAllowlist.length ? true : null, detail: s.ipAllowlist.length ? `${s.ipAllowlist.length} allowed address range(s).` : 'Anyone can sign in from any network (fine for field teams).', fix: '/app/settings/security' },
        { key: 'api_keys', title: 'No forgotten API keys', weight: 1, ok: staleKeys.length === 0, detail: staleKeys.length ? `Unused for 90 days: ${staleKeys.slice(0, 5).map((k) => k.name).join(', ')}` : `${apiKeys.length} active key(s), all in use.`, fix: '/app/developer' },
        { key: 'webhooks', title: 'Webhooks use https', weight: 1, ok: plainHooks.length === 0, detail: plainHooks.length ? `${plainHooks.length} webhook(s) send data without encryption.` : `${hooks.length} active webhook(s).`, fix: '/app/developer' },
        { key: 'ai', title: 'AI assistants', weight: 1, ok: null, detail: s.mcpEnabled ? `Switched on${s.mcpAllowWrite ? ', and they may change data' : ', read only'}.` : 'Switched off.', fix: '/app/ai-connections' },
        { key: 'audit_chain', title: 'Audit log is untouched', weight: 3, ok: chainOk, detail: chainOk ? `The latest ${chain.length} entries are intact.` : 'The audit log chain is broken: someone changed or removed entries. Treat it as an incident.', fix: '/app/audit' },
        { key: 'policy', title: 'Information security policy published and read', weight: 2, ok: !!infosec && people.length > 0 && ackDone / people.length >= 0.8, detail: infosec ? `${ackDone} of ${people.length} people confirmed version ${infosec.version}.` : 'Not published yet.', fix: '/app/compliance?tab=policies' },
        { key: 'restore_drill', title: 'A backup restore was tested in the last 100 days', weight: 2, ok: !!drill && now - drill.performedAt.getTime() <= 100 * DAY, detail: drill ? `Last successful drill: ${drill.performedAt.toISOString().slice(0, 10)}.` : 'No restore drill recorded.', fix: '/app/compliance?tab=drills' },
        { key: 'incident_clocks', title: 'No overdue incident reports', weight: 3, ok: overdue.length === 0, detail: overdue.length ? `${overdue.length} incident(s) past the CERT-In (6 h) or DPDP deadline.` : `${incidents.length} open incident(s), none overdue.`, fix: '/app/compliance?tab=incidents' },
        { key: 'risks', title: 'Risks have owners and current reviews', weight: 1, ok: riskGaps.length === 0, detail: riskGaps.length ? `${riskGaps.length} medium-or-higher risk(s) without an owner or past review.` : `${risks.length} open risk(s).`, fix: '/app/compliance?tab=risks' },
      ];
      return {
        score: postureScore(checks), checks,
        data: { region: process.env.DATA_REGION || null, encryption: 'AES-256-GCM for secrets and stored files; TLS in transit; passwords hashed with bcrypt.' },
      };
    });
  }
}

/** Routes of SecurityCentreController (Express). */
export const SecurityCentreRoutes = controller({ prefix: 'api/v1/security-centre', create: (get) => new SecurityCentreController(get(DbService)) }, (r, c) => {
  r.get('', { perm: 'org.security.manage', minScope: 'ORGANIZATION' }, () => c.centre());
});
