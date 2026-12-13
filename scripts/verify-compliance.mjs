// End-to-end checks for slice 6.9: security and compliance pack. ISO 27001 controls (Statement of Applicability),
// policies with versions and acknowledgements, evidence files (type checks, encrypted, audited), incidents with
// CERT-In / DPDP clocks, risks, restore drills, the Security centre, and who may see or change what.
// Usage: npm run verify:compliance   (API running, seeded). Key rotation is checked by verify:keys.
const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, method = 'GET', body, headers = {}, raw, workspace } = {}) {
  const h = { ...(raw ? {} : { 'Content-Type': 'application/json' }), ...headers };
  if (workspace) h['X-Workspace'] = workspace;
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const S = String(Date.now()).slice(-6);

const admin = await login('admin@mycompany.local');
const manager = await login('manager@mycompany.local');
const rm = await login('arjun');
const abc = await login('admin@abc.local', 'abc');
const A = { token: admin };
const ARJUN = (await call('/api/v1/auth/me', { token: rm })).body.user.id;
const meA = (await call('/api/v1/auth/me', A)).body;
const ADMIN_ID = meA.user.id;
const VASTU = meA.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;

try {
  // ── Who may see it ──
  check('without signing in nothing answers', (await call('/api/v1/me/policies')).status === 401 && (await call('/api/v1/me/security-concerns', { method: 'POST', body: {} })).status === 401 && (await call('/api/v1/compliance/overview')).status === 401);
  check('a salesperson cannot open the compliance register', (await call('/api/v1/compliance/controls', { token: rm })).status === 403);
  check('…nor the Security centre', (await call('/api/v1/security-centre', { token: rm })).status === 403);
  check('…nor change a control', (await call('/api/v1/compliance/controls/A.5.1', { token: rm, method: 'PUT', body: { status: 'implemented' } })).status === 403);
  check('a manager (business line) cannot either', (await call('/api/v1/compliance/controls', { token: manager })).status === 403);

  // ── Controls ──
  const controls = (await call('/api/v1/compliance/controls', A)).body;
  check('all 93 Annex A controls are listed', Array.isArray(controls) && controls.length === 93 && controls.every((c) => c.status === 'not_started' || c.status), controls.length);
  check('UBOS shows where it already helps (A.8.15 logging)', !!controls.find((c) => c.id === 'A.8.15')?.ubos);
  check('not applicable needs a reason', (await call('/api/v1/compliance/controls/A.7.1', { ...A, method: 'PUT', body: { status: 'not_applicable' } })).body.code === 'JUSTIFICATION_REQUIRED');
  check('…with a reason it is saved', (await call('/api/v1/compliance/controls/A.7.1', { ...A, method: 'PUT', body: { status: 'not_applicable', justification: '=HYPERLINK("http://x") cloud only, no office' } })).status === 200);
  check('a control gets an owner and a review date', (await call('/api/v1/compliance/controls/A.8.13', { ...A, method: 'PUT', body: { status: 'in_progress', ownerId: ARJUN, reviewOn: '2027-03-31' } })).status === 200);
  check('an owner from another organization is refused', (await call('/api/v1/compliance/controls/A.8.13', { ...A, method: 'PUT', body: { status: 'in_progress', ownerId: (await call('/api/v1/auth/me', { token: abc, tenant: 'abc' })).body.user.id } })).body.code === 'INVALID_OWNER');
  check('an unknown control is 404', (await call('/api/v1/compliance/controls/A.9.99', { ...A, method: 'PUT', body: { status: 'implemented' } })).status === 404);
  check('unknown fields are refused', (await call('/api/v1/compliance/controls/A.5.1', { ...A, method: 'PUT', body: { status: 'implemented', tenantId: 'x' } })).status === 400);
  const soa = await call('/api/v1/compliance/controls/export', A);
  const soaText = soa.body.toString();
  check('Statement of Applicability downloads as CSV', soa.status === 200 && soa.headers.get('content-type').includes('text/csv') && soaText.split('\r\n').length === 94, soa.status);
  check('…with spreadsheet formulas made harmless', soaText.includes(`"'=HYPERLINK(""http://x"") cloud only, no office"`), soaText.split('\r\n').find((l) => l.startsWith('A.7.1,')));
  check('another organization does not see these answers', (await call('/api/v1/compliance/controls', { token: abc, tenant: 'abc' })).body.find((c) => c.id === 'A.7.1')?.status === 'not_started');

  // ── Policies ──
  // A second run on the same data: archive the earlier copy first (archiving frees the template).
  for (const old of (await call('/api/v1/compliance/policies', A)).body.policies.filter((x) => x.key === 'infosec')) await call(`/api/v1/compliance/policies/${old.id}/archive`, { ...A, method: 'POST' });
  const pl0 = (await call('/api/v1/compliance/policies', A)).body;
  check('policy templates are offered', pl0.templates.some((t) => t.key === 'infosec') && pl0.templates.length >= 9, pl0.templates?.length);
  const pol = (await call('/api/v1/compliance/policies', { ...A, method: 'POST', body: { template: 'infosec' } })).body;
  check('a policy is started from a template', !!pol.id, pol);
  check('the same template cannot be added twice', (await call('/api/v1/compliance/policies', { ...A, method: 'POST', body: { template: 'infosec' } })).body.code === 'POLICY_EXISTS');
  check('staff see nothing before it is published', !(await call('/api/v1/me/policies', { token: rm })).body.some((p) => p.id === pol.id));
  await call(`/api/v1/compliance/policies/${pol.id}`, { ...A, method: 'PATCH', body: { body: `# Purpose\nWe protect data ${S}.\n<script>alert(1)</script>` } });
  const pub = await call(`/api/v1/compliance/policies/${pol.id}/publish`, { ...A, method: 'POST' });
  check('publishing makes version 1', pub.body.version === 1, pub.body);
  check('publishing again without changes is refused', (await call(`/api/v1/compliance/policies/${pol.id}/publish`, { ...A, method: 'POST' })).body.code === 'NOTHING_TO_PUBLISH');
  const mine = (await call('/api/v1/me/policies', { token: rm })).body.find((p) => p.id === pol.id);
  check('a salesperson sees it to read, not yet confirmed', mine?.version === 1 && mine.acknowledgedAt === null && mine.body.includes(S), mine);
  const notes = (await call('/api/v1/notifications', { token: rm, workspace: VASTU })).body;
  check('…and is told about it', JSON.stringify(notes).includes('Please read: Information security policy'), JSON.stringify(notes).slice(0, 200));
  check('confirming an old version is refused', (await call(`/api/v1/me/policies/${pol.id}/acknowledge`, { token: rm, method: 'POST', body: { version: 2 } })).body.code === 'POLICY_CHANGED');
  check('the salesperson confirms version 1', (await call(`/api/v1/me/policies/${pol.id}/acknowledge`, { token: rm, method: 'POST', body: { version: 1 } })).status === 200);
  check('confirming twice is harmless', (await call(`/api/v1/me/policies/${pol.id}/acknowledge`, { token: rm, method: 'POST', body: { version: 1 } })).status === 200);
  check('another organization cannot confirm it', (await call(`/api/v1/me/policies/${pol.id}/acknowledge`, { token: abc, tenant: 'abc', method: 'POST', body: { version: 1 } })).status === 404);
  let detail = (await call(`/api/v1/compliance/policies/${pol.id}`, A)).body;
  check('the admin sees who confirmed and who has not', detail.acknowledged.some((u) => u.id === ARJUN) && detail.pending.some((u) => u.id === ADMIN_ID), { a: detail.acknowledged?.length, p: detail.pending?.length });
  await call(`/api/v1/compliance/policies/${pol.id}`, { ...A, method: 'PATCH', body: { body: `# Purpose\nVersion two ${S}.` } });
  check('a draft does not change what staff read', (await call('/api/v1/me/policies', { token: rm })).body.find((p) => p.id === pol.id).body.includes(`data ${S}`));
  await call(`/api/v1/compliance/policies/${pol.id}/publish`, { ...A, method: 'POST' });
  const v2 = (await call('/api/v1/me/policies', { token: rm })).body.find((p) => p.id === pol.id);
  check('a new version asks everyone to confirm again', v2.version === 2 && v2.acknowledgedAt === null, v2);
  check('a salesperson cannot publish', (await call(`/api/v1/compliance/policies/${pol.id}/publish`, { token: rm, method: 'POST' })).status === 403);
  check('a custom policy can be written', !!(await call('/api/v1/compliance/policies', { ...A, method: 'POST', body: { title: `Visitor policy ${S}`, body: 'Visitors sign in at the front desk.' } })).body.id);

  // ── Evidence ──
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(`backup report ${S}\n%%EOF`)]);
  const up = (buf, name, q = '', token = admin) => call(`/api/v1/compliance/evidence/file?title=${encodeURIComponent('Backup report')}&fileName=${encodeURIComponent(name)}${q}`, { token, method: 'POST', raw: buf, headers: { 'Content-Type': 'application/octet-stream' } });
  const before = (await call('/api/v1/compliance/controls', A)).body.find((c) => c.id === 'A.8.13').evidence;
  const ev = await up(pdf, 'backup report.pdf', '&controlIds=A.8.13,A.5.30');
  check('a PDF is uploaded as evidence, with its fingerprint', !!ev.body.id && /^[0-9a-f]{64}$/.test(ev.body.sha256), ev.body);
  check('a file whose bytes do not match its name is refused', (await up(Buffer.from('<html><script>alert(1)</script>'), 'x.pdf')).body.code === 'UNSUPPORTED_FILE');
  check('HTML pretending to be text is refused', (await up(Buffer.from('<svg onload=alert(1)>'), 'x.txt')).body.code === 'UNSUPPORTED_FILE');
  check('an .html file is refused', (await up(Buffer.from('hello'), 'x.html')).body.code === 'UNSUPPORTED_FILE');
  check('a file over 10 MB is refused', (await up(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(10 * 1024 * 1024 + 10)]), 'big.pdf').catch(() => ({ body: { code: 'FILE_TOO_LARGE' } }))).body.code === 'FILE_TOO_LARGE');
  check('an unknown control is refused', (await up(pdf, 'a.pdf', '&controlIds=A.1.1')).status === 400);
  check('a salesperson cannot upload', (await up(pdf, 'a.pdf', '', rm)).status === 403);
  const odd = await up(Buffer.from('Checked restore'), '../../etc/"pass"\r\nwd.txt');
  check('file names are cleaned', odd.status === 201 && !/[\/"\r\n]/.test(odd.body.fileName) && !odd.body.fileName.includes('..'), odd.body);
  const dl = await call(`/api/v1/compliance/evidence/${ev.body.id}/file`, A);
  check('the file downloads unchanged, as an attachment that cannot run', dl.status === 200 && Buffer.compare(dl.body, pdf) === 0 && dl.headers.get('content-disposition').startsWith('attachment') && dl.headers.get('x-content-type-options') === 'nosniff', dl.status);
  check('another organization cannot download it', (await call(`/api/v1/compliance/evidence/${ev.body.id}/file`, { token: abc, tenant: 'abc' })).status === 404);
  check('a link must be https', (await call('/api/v1/compliance/evidence', { ...A, method: 'POST', body: { kind: 'link', title: 'Drive', url: 'javascript:alert(1)' } })).status === 400);
  check('an https link is kept', (await call('/api/v1/compliance/evidence', { ...A, method: 'POST', body: { kind: 'link', title: 'Backup console', url: 'https://example.com/backups', controlIds: ['A.8.13'] } })).status === 201);
  const c813 = (await call('/api/v1/compliance/controls', A)).body.find((c) => c.id === 'A.8.13');
  check('the control counts its evidence', c813.evidence === before + 2 && c813.owner?.id === ARJUN, c813);
  check('evidence for a control is listed', (await call('/api/v1/compliance/evidence?controlId=A.8.13', A)).body.length === before + 2);

  // ── Incidents ──
  const rep = await call('/api/v1/me/security-concerns', { token: rm, method: 'POST', body: { title: `Phishing mail ${S}`, description: 'Got a mail asking for my UBOS password.', category: 'phishing', detectedAt: new Date(Date.now() - 7 * 3_600_000).toISOString() } });
  check('any person can report a security concern', rep.status === 201 && rep.body.number >= 1, rep.body);
  check('a report in the future is refused', (await call('/api/v1/me/security-concerns', { token: rm, method: 'POST', body: { title: 'Future thing', description: 'Something from tomorrow', category: 'other', detectedAt: new Date(Date.now() + 86_400_000).toISOString() } })).status === 400);
  check('the salesperson cannot read the register', (await call('/api/v1/compliance/incidents', { token: rm })).status === 403);
  const adminNotes = (await call('/api/v1/notifications', A)).body;
  check('compliance managers are told at once', JSON.stringify(adminNotes).includes(`Phishing mail ${S}`));
  const list = (await call('/api/v1/compliance/incidents?status=open', A)).body;
  const inc = list.find((i) => i.title === `Phishing mail ${S}`);
  check('the incident is in the register', !!inc && inc.status === 'reported', list.length);
  const p1 = (await call(`/api/v1/compliance/incidents/${inc.id}`, { ...A, method: 'PATCH', body: { certInReportable: true, severity: 'high', status: 'investigating', ownerId: ADMIN_ID } })).body;
  check('CERT-In 6-hour clock: noticed 7 hours ago, so late', p1.clocks?.certIn?.late === true && p1.clocks.certIn.done === false, p1.clocks);
  const ov = (await call('/api/v1/compliance/overview', A)).body;
  check('the overview counts it as overdue', ov.incidents.overdue >= 1, ov.incidents);
  check('closing without a root cause is refused', (await call(`/api/v1/compliance/incidents/${inc.id}`, { ...A, method: 'PATCH', body: { status: 'closed' } })).body.code === 'ROOT_CAUSE_REQUIRED');
  check('a report time before the incident is refused', (await call(`/api/v1/compliance/incidents/${inc.id}`, { ...A, method: 'PATCH', body: { certInReportedAt: '2020-01-01T00:00:00Z' } })).status === 400);
  const done = (await call(`/api/v1/compliance/incidents/${inc.id}`, { ...A, method: 'PATCH', body: { certInReportedAt: new Date().toISOString(), certInReference: 'CERTIn-123', rootCause: 'Staff member received a lookalike domain mail; no click.', lessons: 'Training', status: 'closed' } })).body;
  check('reported and closed (late report is remembered)', done.status === 'closed' && done.clocks.certIn.done && done.clocks.certIn.late && !!done.closedAt, done.clocks);
  const one = (await call(`/api/v1/compliance/incidents/${inc.id}`, A)).body;
  check('the timeline shows each step', one.notes.some((n) => n.text.includes('Reported to CERT-In')) && one.notes.some((n) => n.text.includes('Closed')), one.notes?.map((n) => n.text));
  check('another organization cannot open it', (await call(`/api/v1/compliance/incidents/${inc.id}`, { token: abc, tenant: 'abc' })).status === 404);
  const leak = (await call('/api/v1/me/security-concerns', { token: rm, method: 'POST', body: { title: `Sent list to wrong person ${S}`, description: 'Emailed a customer list to the wrong address.', category: 'data_leak' } })).body;
  const leakRow = (await call('/api/v1/compliance/incidents', A)).body.find((i) => i.number === leak.number);
  check('a data leak starts the DPDP 72-hour clock', leakRow?.personalData === true && leakRow.clocks.dpb && !leakRow.clocks.dpb.late, leakRow?.clocks);
  let limited = false;
  for (let i = 0; i < 6; i++) if ((await call('/api/v1/me/security-concerns', { token: rm, method: 'POST', body: { title: `Spam report ${i}`, description: 'Flooding the register', category: 'other' } })).status === 429) limited = true;
  check('reports are rate limited per person', limited);

  // ── Risks and drills ──
  const risk = await call('/api/v1/compliance/risks', { ...A, method: 'POST', body: { title: `Laptop theft ${S}`, asset: 'Sales laptops', threat: 'Theft in transit', likelihood: 4, impact: 4, controlIds: ['A.7.9'], ownerId: ARJUN, reviewOn: '2027-01-31' } });
  check('a risk is added', risk.status === 201, risk.body);
  const risks = (await call('/api/v1/compliance/risks', A)).body;
  check('…scored 16, high', risks.find((r) => r.title === `Laptop theft ${S}`)?.level === 'high' && risks.find((r) => r.title === `Laptop theft ${S}`).score === 16);
  check('likelihood above 5 is refused', (await call('/api/v1/compliance/risks', { ...A, method: 'POST', body: { title: 'Bad', likelihood: 9, impact: 1 } })).status === 400);
  check('a restore drill in the future is refused', (await call('/api/v1/compliance/drills', { ...A, method: 'POST', body: { performedOn: '2099-01-01', scope: 'Database', source: 'Nightly', success: true } })).status === 400);
  check('a restore drill is recorded', (await call('/api/v1/compliance/drills', { ...A, method: 'POST', body: { performedOn: new Date().toISOString().slice(0, 10), scope: 'Full database to a test server', source: 'cPanel nightly backup', success: true, minutes: 35 } })).status === 201);

  // ── Security centre ──
  const sc = (await call('/api/v1/security-centre', A)).body;
  const by = Object.fromEntries((sc.checks ?? []).map((c) => [c.key, c]));
  check('the Security centre gives a score and checks', typeof sc.score === 'number' && sc.checks.length >= 15, sc.score);
  check('it finds accounts still on the published demo password', by.known_password?.ok === false && /demo password/.test(by.known_password.detail), by.known_password);
  check('it finds admins without 2FA', by.admin_2fa?.ok === false, by.admin_2fa);
  check('it sees the restore drill', by.restore_drill?.ok === true, by.restore_drill);
  check('the audit log chain is intact', by.audit_chain?.ok === true, by.audit_chain);
  check('nothing secret is in the answer', !JSON.stringify(sc).includes('$2') && !JSON.stringify(sc).toLowerCase().includes('passwordhash'));

  // ── Audit ──
  const audit = (await call('/api/v1/audit-logs?limit=200', A)).body;
  const acts = new Set((audit.items ?? audit.rows ?? audit).map((x) => x.action));
  check('changes are in the audit log', ['compliance.control_updated', 'compliance.policy_published', 'compliance.policy_acknowledged', 'compliance.evidence_added', 'compliance.evidence_opened', 'compliance.incident_reported', 'compliance.incident_updated', 'compliance.restore_drill_recorded'].every((a) => acts.has(a)), [...acts].filter((a) => a.startsWith('compliance')));

  // ── Removing evidence ──
  check('a salesperson cannot remove evidence', (await call(`/api/v1/compliance/evidence/${ev.body.id}`, { token: rm, method: 'DELETE' })).status === 403);
  check('the admin removes it, and the file is gone', (await call(`/api/v1/compliance/evidence/${ev.body.id}`, { ...A, method: 'DELETE' })).status === 200 && (await call(`/api/v1/compliance/evidence/${ev.body.id}/file`, A)).status === 404);
} catch (e) {
  console.error(e);
  failures++;
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll security & compliance checks passed');
process.exit(failures ? 1 : 0);
