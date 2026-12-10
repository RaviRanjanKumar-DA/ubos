// End-to-end checks for slice 5.13 (forecasting and quotas): close date and forecast category on leads (validated,
// on the journey), won / commit / best case / pipeline / weighted for month and quarter, undated deals, quotas from
// Goals with attainment, grouping, each person's own scope, daily trend snapshot, what moved, isolation.
// Usage: npm run verify:forecast   (API running, freshly seeded)

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (tenant) h['X-Tenant'] = tenant;
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (id, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier: id, password: PASSWORD } })).body.accessToken;
const istDay = (offsetDays = 0, base = new Date()) => new Date(base.getTime() + offsetDays * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const nextMonthDay = () => { const [y, m] = istDay().split('-').map(Number); return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-10`; };

const admin = await login('admin@mycompany.local');
const neha = await login('manager@mycompany.local'); // Manager in Vastu, salesperson (own leads) in Logo Designing
const abc = await login('admin@abc.local', 'abc');
const me = (await call('/api/v1/auth/me', { token: admin })).body;
const LOGO = Object.fromEntries(me.workspaces.map((w) => [w.name, w.id]))['Logo Designing'];
const A = { token: admin, workspace: LOGO };
const N = { token: neha, workspace: LOGO };
const users = (await call('/api/v1/users', { token: admin })).body;
const ADMIN = users.find((u) => u.email === 'admin@mycompany.local').id, NEHA = users.find((u) => u.email === 'manager@mycompany.local').id;
const stamp = Date.now();
let n = 0;
const fc = (q = '', who = A) => call(`/api/v1/forecast${q}`, who);
const mkLead = async (name, budget, ownerId = ADMIN, who = A) => { const r = (await call('/api/v1/leads', { ...who, method: 'POST', body: { name: `${name} ${stamp}`, mobile: `95${String(stamp).slice(-6)}${String(++n).padStart(2, '0')}`, customFields: { services: ['Logo'], budget }, ownerId } })).body; return r.id ?? r.lead?.id; };
const setF = (id, body, who = A) => call(`/api/v1/leads/${id}/forecast`, { ...who, method: 'PATCH', body });

try {
  // Deal value field and a 50% chance on every open stage, so the numbers are easy to check.
  await call(`/api/v1/workspaces/${LOGO}/value-field`, { ...A, method: 'PUT', body: { key: 'budget' } });
  const settings = (await call(`/api/v1/workspaces/${LOGO}/settings`, A)).body;
  const pipe = settings.pipelines[0];
  await call(`/api/v1/pipelines/${pipe.id}/stages`, { ...A, method: 'PUT', body: { stages: pipe.stages.map((s) => ({ id: s.id, name: s.name, isWon: s.isWon, isLost: s.isLost, color: s.color, slaDays: s.slaDays, requiredFieldKeys: [], setStatus: s.setStatus, followUpDays: s.followUpDays, winProbability: s.isWon || s.isLost ? null : 50 })) } });
  const wonStage = pipe.stages.find((s) => s.isWon).id;
  const today = istDay();

  const before = (await fc('', A)).body;
  const a = await mkLead('Commit deal', 100000), b = await mkLead('Best deal', 50000), c = await mkLead('Pipe deal', 20000), d = await mkLead('Omitted deal', 30000), e = await mkLead('Next month deal', 40000), f = await mkLead('Undated deal', 10000), g = await mkLead('Won deal', 60000);

  // ── Editing ──
  const badCat = await setF(a, { forecastCategory: 'maybe' });
  const nothing = await setF(a, {});
  const badDate = await setF(a, { expectedCloseAt: '24/11/2026' });
  check('edit: category, date and an empty change are validated', badCat.status === 400 && nothing.status === 400 && badDate.status === 400, [badCat.status, nothing.status, badDate.status]);
  const ok = await setF(a, { expectedCloseAt: today, forecastCategory: 'commit' });
  await setF(b, { expectedCloseAt: today, forecastCategory: 'best_case' });
  await setF(c, { expectedCloseAt: today });
  await setF(d, { expectedCloseAt: today, forecastCategory: 'omitted' });
  await setF(e, { expectedCloseAt: nextMonthDay(), forecastCategory: 'commit' });
  const same = await setF(a, { expectedCloseAt: today, forecastCategory: 'commit' });
  check('edit: saved; saving the same values changes nothing', ok.status === 200 && ok.body.changed === true && ok.body.forecastCategory === 'commit' && same.body.changed === false, [ok.body, same.body]);
  const detail = (await call(`/api/v1/leads/${a}`, A)).body;
  const act = detail.activities?.find((x) => x.type === 'forecast');
  check('edit: the lead page shows the close date and category, and the change is on the journey', detail.forecastCategory === 'commit' && new Date(detail.expectedCloseAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === today && /Expected close set to/.test(act?.remark ?? '') && /Pipeline → Commit/.test(act?.remark ?? ''), [detail.forecastCategory, act?.remark]);
  await call(`/api/v1/leads/${g}/stage`, { ...A, method: 'PATCH', body: { stageId: wonStage } });
  const closed = await setF(g, { forecastCategory: 'commit' });
  check('edit: won or lost leads are not forecast any more', closed.body.code === 'LEAD_CLOSED', closed.body);
  const nehaEdit = await setF(a, { forecastCategory: 'best_case' }, N);
  check('edit: a salesperson cannot change someone else’s deal', nehaEdit.status === 404, nehaEdit.status);

  // ── This month ──
  const m = (await fc('', A)).body;
  const delta = (k) => m.totals[k] - before.totals[k];
  check('month: won 6L, commit = won + commit (16L), best case 21L, pipeline 23L; omitted and other months left out',
    delta('won') === 6_000_000 && delta('commit') === 16_000_000 && delta('bestCase') === 21_000_000 && delta('pipeline') === 23_000_000, { won: delta('won'), commit: delta('commit'), best: delta('bestCase'), pipe: delta('pipeline') });
  check('month: weighted = won + value × 50% of open deals (14.5L)', delta('weighted') === 14_500_000, delta('weighted'));
  check('month: the period is named and the deals list is biggest first, editable by the owner',
    /\d{4}$/.test(m.period.label) && m.deals[0]?.id === a && m.deals.every((x, i, arr) => i === 0 || arr[i - 1].valuePaise >= x.valuePaise) && m.deals.find((x) => x.id === a).canEdit && !m.deals.some((x) => x.id === e || x.id === g) && m.deals.find((x) => x.id === d)?.category === 'omitted', m.deals.slice(0, 3));
  check('month: open deals without a close date are counted apart', m.undated.count - before.undated.count === 1 && m.undated.valuePaise - before.undated.valuePaise === 1_000_000, m.undated);
  const next = (await fc('?offset=1', A)).body;
  check('next month: the deal dated next month is there as commit', next.deals.some((x) => x.id === e && x.category === 'commit') && next.totals.commit >= 4_000_000, next.totals);
  const q = (await fc('?period=quarter', A)).body;
  check('quarter: named by the financial year and at least as big as the month', /Q\d FY\d{2}-\d{2}/.test(q.period.label) && q.totals.pipeline >= m.totals.pipeline, q.period.label);

  // ── Quotas ──
  const goal = await call('/api/v1/goals', { ...A, method: 'POST', body: { name: 'Monthly sales', metric: 'won_value', period: 'month', target: 20_000_000, userId: ADMIN } });
  const withQ = (await fc('', A)).body;
  const row = withQ.groups.find((x) => x.key === ADMIN);
  check('quota: a "won value" goal is the person’s quota, with attainment and the gap', goal.status === 201 && row?.quota === 20_000_000 && row.attainment?.percent === Math.round((row.won / 20_000_000) * 100) && row.attainment.gapPaise === Math.max(0, 20_000_000 - row.won) && withQ.totals.quota >= 20_000_000, row);
  const byWs = (await fc('?groupBy=workspace', A)).body;
  const byTeam = (await fc('?groupBy=team', A)).body;
  check('grouping by business line and by team', byWs.groups.some((x) => x.key === LOGO && x.name === 'Logo Designing') && byTeam.groups.length >= 1, [byWs.groups.map((x) => x.name), byTeam.groups.map((x) => x.name)]);

  // ── Scope ──
  const h = await mkLead('Neha deal', 70000, NEHA);
  await setF(h, { expectedCloseAt: today, forecastCategory: 'commit' }, N);
  const nf = (await fc('', N)).body;
  check('scope: a salesperson sees only their own deals', nf.deals.length >= 1 && nf.deals.every((x) => x.owner === 'Neha (Manager)' || x.owner?.startsWith('Neha')) && !nf.deals.some((x) => x.id === a) && nf.groups.every((x) => x.key === NEHA), [nf.deals.map((x) => x.owner), nf.groups.map((x) => x.name)]);

  // ── Trend and what moved ──
  const t1 = (await fc('', A)).body, t2 = (await fc('', A)).body;
  check('trend: today is recorded once (the first look of the day)', t1.trend.length === 1 && t2.trend.length === 1 && t1.trend[0].day === today, t1.trend);
  check('what moved: recent close-date and category changes are listed', t2.moved.some((x) => x.leadId === a && /Commit/.test(x.text)), t2.moved.slice(0, 2));
  const past = (await fc('?offset=-1', A)).body;
  check('past periods are not snapshotted', past.trend.length === 0 || past.trend.every((x) => x.day !== today), past.trend);

  // ── Isolation ──
  const other = (await call('/api/v1/forecast', { token: abc, tenant: 'abc' })).body;
  check('isolation: another organization sees none of these deals', !other.deals?.some((x) => [a, b, c, e].includes(x.id)), other.deals?.length);
  void f;
} catch (err) {
  console.error(err);
  failures++;
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll forecast checks passed');
process.exit(failures ? 1 : 0);
