// End-to-end checks for slice 8.2: credit and debit notes, refunds, numbers, GST, dues, register, ledger, P&L, Tally file, access.
// Usage: yarn verify:creditnotes   (API running, freshly seeded).

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;

const [admin, manager, rm, auditor, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('auditor@mycompany.local'), await login('admin@abc.local', 'abc')];
const VASTU = (await call('/api/v1/auth/me', { token: admin })).body.workspaces.find((w) => w.name === 'Vastu Consultation / Audit').id;
const NEHA = (await call('/api/v1/users', { token: admin })).body.find((u) => u.email === 'manager@mycompany.local').id;
const req = (method) => (p, body, token = manager) => call(p, { token, workspace: VASTU, method, body: method === 'GET' ? undefined : body ?? {} });
const get = (p, token) => req('GET')(p, undefined, token), post = req('POST'), put = req('PUT');
const stamp = Date.now();
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const profile = { legalName: 'Batraa Vastu Pvt Ltd', gstin: '27AAPFU0939F1ZV', stateCode: '27', address: '12 MG Road, Pune', invoicePrefix: 'VA' };
check('credit and debit notes cannot share the invoice prefix', (await put('/api/v1/billing-profile', { ...profile, creditPrefix: 'VA' })).status === 400);
await put('/api/v1/billing-profile', profile);
const leadRes = (await post('/api/v1/leads', { name: `Credit Lead ${stamp}`, mobile: `9${String(stamp).slice(-9)}`, customFields: { property_type: 'Home' }, ownerId: NEHA })).body;
const lead = leadRes.id ?? leadRes.lead.id;
const customer = await (async () => { const l = (await get(`/api/v1/leads/${lead}`)).body; return l.customerId ?? l.customer.id; })();
const one = async (id, token) => (await get(`/api/v1/invoices/${id}`, token)).body;
const invoice = async (items, extra = {}) => { const d = (await post('/api/v1/invoices', { leadId: lead, items, placeOfSupply: '27', ...extra })).body; await post(`/api/v1/invoices/${d.id}/issue`); return one(d.id); };
const pay = (id, amountPaise) => post(`/api/v1/invoices/${id}/payments`, { amountPaise, mode: 'upi' });
const note = (id, body, token) => post(`/api/v1/invoices/${id}/credit-notes`, { reason: 'return', ...body }, token);
const A = { description: 'Compass set', hsnSac: '9014', qty: 4, unitPaise: 250_000, gstBp: 1800 };

// Making one
const draft = (await post('/api/v1/invoices', { leadId: lead, items: [A], placeOfSupply: '27' })).body;
check('a draft cannot get a credit note', (await note(draft.id, { lines: [{ itemId: draft.items[0].id, taxablePaise: 100 }] })).body.code === 'NOT_ISSUED');
const inv = await invoice([A, { ...A, description: 'Site visit', qty: 1, unitPaise: 33_333 }]); // 10,333.33 + 18%
check('a fresh invoice is due in full', inv.duePaise === inv.totalPaise && inv.creditNotes.length === 0, inv.duePaise);
const [i0, i1] = inv.items;
check('more than the line is refused', (await note(inv.id, { lines: [{ itemId: i0.id, taxablePaise: 1_000_001 }] })).body.code === 'TOO_MUCH');
check('the same line twice cannot pass the limit', (await note(inv.id, { lines: [{ itemId: i0.id, taxablePaise: 600_000 }, { itemId: i0.id, taxablePaise: 600_000 }] })).body.code === 'TOO_MUCH');
check('a line of another invoice is refused', (await note(inv.id, { lines: [{ itemId: draft.items[0].id, taxablePaise: 100 }] })).body.code === 'NOT_ON_INVOICE');
check('a minus amount is refused', (await note(inv.id, { lines: [{ itemId: i0.id, taxablePaise: -100 }] })).status === 400);
check('"other" needs a written reason', (await note(inv.id, { reason: 'other', lines: [{ itemId: i0.id, taxablePaise: 100 }] })).status === 400);
const c1 = await note(inv.id, { lines: [{ itemId: i0.id, taxablePaise: 250_000, qty: 1 }] });
check('a credit note gets its own number', c1.status === 201 && /^CN\/\d\d-\d\d\/0001$/.test(c1.body.number) && c1.body.number.length <= 16, c1.body);
const p1 = (await get(`/api/v1/credit-notes/${c1.body.id}`)).body;
check('GST goes back in the same share', p1.taxablePaise === 250_000 && p1.cgstPaise === 22_500 && p1.sgstPaise === 22_500 && p1.totalPaise === 295_000, p1);
check('the print names the invoice, its date and the reason', p1.invoice.number === inv.number && !!p1.invoice.issuedAt && p1.reasonText === 'Goods returned' && p1.seller.gstin === profile.gstin && p1.words.startsWith('Rupees Two Thousand Nine'), p1);
let cur = await one(inv.id);
check('the invoice keeps its total and owes less', cur.totalPaise === inv.totalPaise && cur.creditedPaise === 295_000 && cur.duePaise === inv.totalPaise - 295_000, cur);
check('only what is due can be paid', (await pay(inv.id, cur.duePaise + 1)).body.code === 'TOO_MUCH');
const race = await Promise.all([1, 2].map(() => note(inv.id, { lines: [{ itemId: i0.id, taxablePaise: 750_000 }] })));
check('two at once cannot credit the same money', race.filter((r) => r.status === 201).length === 1 && race.some((r) => r.body.code === 'TOO_MUCH'), race.map((r) => r.body));
await note(inv.id, { lines: [{ itemId: i1.id, taxablePaise: 11_111 }] });
await note(inv.id, { lines: [{ itemId: i1.id, taxablePaise: 22_222 }] });
cur = await one(inv.id);
check('crediting every line clears the invoice to the paisa', cur.creditedPaise === cur.totalPaise && cur.duePaise === 0, cur);
check('nothing more can be credited', (await note(inv.id, { lines: [{ itemId: i0.id, taxablePaise: 1 }] })).body.code === 'TOO_MUCH');
check('an invoice with credit notes cannot be cancelled', (await post(`/api/v1/invoices/${inv.id}/cancel`, { reason: 'mistake' })).body.code === 'HAS_CREDIT_NOTES');
check('a settled invoice is not in Collections', !(await get('/api/v1/collections')).body.rows.some((r) => r.id === inv.id));
check('it is not Unpaid', !(await get('/api/v1/invoices?view=unpaid')).body.rows.some((r) => r.id === inv.id));

// Paid first, credited later
const paid = await invoice([A]); // 10,000 + 18% = 11,800
await pay(paid.id, paid.totalPaise);
const late = await note(paid.id, { reason: 'discount', lines: [{ itemId: paid.items[0].id, taxablePaise: 100_000 }] });
check('a paid invoice then owes the customer', late.body.duePaise === -118_000, late.body);
check('another payment is refused', (await pay(paid.id, 100)).body.code === 'TOO_MUCH');
const refund = (id, body) => post(`/api/v1/credit-notes/${id}/refund`, { mode: 'bank', ...body });
check('more than is owed cannot be paid back', (await refund(late.body.id, { amountPaise: 118_001 })).body.code === 'TOO_MUCH');
check('a refund cannot be in the future', (await refund(late.body.id, { amountPaise: 100, refundedAt: new Date(Date.now() + 3 * 86_400_000).toISOString() })).body.code === 'FUTURE_DATE');
const two = await Promise.all([1, 2].map(() => refund(late.body.id, { amountPaise: 118_000, reference: 'NEFT1' })));
check('paying back twice at once counts once', two.filter((r) => r.status === 200).length === 1, two.map((r) => r.body));
check('then the invoice is square', (await one(paid.id)).duePaise === 0);
check('a refunded note cannot be cancelled', (await post(`/api/v1/credit-notes/${late.body.id}/cancel`, { reason: 'mistake' })).body.code === 'HAS_REFUND');
check('a refund entered by mistake can be removed', (await post(`/api/v1/credit-notes/${late.body.id}/refund/undo`, { reason: 'typed wrongly' })).status === 200 && (await one(paid.id)).duePaise === -118_000);
await refund(late.body.id, { amountPaise: 118_000 });
check('nothing is owed on an unpaid invoice', (await refund(c1.body.id, { amountPaise: 100 })).body.code === 'TOO_MUCH');

// Cancelling, without GST, other state
const other = await invoice([A], { placeOfSupply: '29' });
const wrong = (await note(other.id, { lines: [{ itemId: other.items[0].id, taxablePaise: 500_000 }] })).body;
check('another state: IGST goes back', (await get(`/api/v1/credit-notes/${wrong.id}`)).body.igstPaise === 90_000);
check('cancelling puts the due back', (await post(`/api/v1/credit-notes/${wrong.id}/cancel`, { reason: 'wrong customer' })).status === 200 && (await one(other.id)).duePaise === other.totalPaise);
check('it cannot be cancelled twice', (await post(`/api/v1/credit-notes/${wrong.id}/cancel`, { reason: 'wrong customer' })).body.code === 'ALREADY_CANCELLED');
const plain = (await note(other.id, { withGst: false, lines: [{ itemId: other.items[0].id, taxablePaise: 500_000 }] })).body;
check('a note without GST leaves the tax alone', plain.totalPaise === 500_000 && Number(plain.number.split('/')[2]) === Number(wrong.number.split('/')[2]) + 1, plain);

// Debit notes
const more = await invoice([A]); // 11,800
const debit = (body, token) => note(more.id, { kind: 'debit', reason: 'short', ...body }, token);
check('a debit note needs its own kind of reason', (await debit({ reason: 'return', lines: [{ itemId: more.items[0].id, taxablePaise: 100 }] })).status === 400);
const d1 = await debit({ lines: [{ itemId: more.items[0].id, taxablePaise: 200_000 }] });
check('a debit note has its own numbers and adds to the due', /^DN\/\d\d-\d\d\/0001$/.test(d1.body.number) && d1.body.totalPaise === 236_000 && d1.body.duePaise === more.totalPaise + 236_000, d1.body);
check('its GST is at the line rate', (await get(`/api/v1/credit-notes/${d1.body.id}`)).body.cgstPaise === 18_000);
check('a salesperson cannot make one', (await debit({ lines: [{ itemId: more.items[0].id, taxablePaise: 100 }] }, rm)).status === 403);
check('no refund on a debit note', (await refund(d1.body.id, { amountPaise: 100 })).body.code === 'DEBIT_NOTE');
check('it does not raise what can be credited', (await note(more.id, { lines: [{ itemId: more.items[0].id, taxablePaise: 1_000_001 }] })).body.code === 'TOO_MUCH');
check('the raised due can be paid in full', (await pay(more.id, more.totalPaise + 236_000)).status === 201 && (await one(more.id)).duePaise === 0);
const d2 = (await debit({ lines: [{ itemId: more.items[0].id, taxablePaise: 100_000 }] })).body;
check('cancelling one takes it off again', (await post(`/api/v1/credit-notes/${d2.id}/cancel`, { reason: 'not agreed' })).status === 200 && (await one(more.id)).duePaise === 0);

// Money pages
const reg = String((await get(`/api/v1/invoices/register.csv?from=${today}&to=${today}`)).body).split('\n');
check('the register lists it as a minus', reg.some((r) => r.startsWith(c1.body.number) && r.includes('-2500.00,-225.00,-225.00,0.00,0.00,-2950.00,Issued,Credit note,' + inv.number)), reg.at(-1));
check('and a debit note as a plus', reg.some((r) => r.startsWith(d1.body.number) && r.includes('2000.00,180.00,180.00,0.00,0.00,2360.00,Issued,Debit note,')));
check('a cancelled note counts as zero', reg.some((r) => r.startsWith(wrong.number) && r.includes('0.00,0.00,0.00,0.00,0.00,0.00,Cancelled')));
const led = (await get(`/api/v1/customers/${customer}/ledger`)).body;
check('the ledger balance equals what the invoices say', led.balancePaise === (await one(inv.id)).duePaise + (await one(paid.id)).duePaise + (await one(other.id)).duePaise + (await one(more.id)).duePaise && led.billedPaise - led.receivedPaise === led.balancePaise, led);
check('the ledger shows credit notes and refunds', led.rows.some((r) => r.kind === 'credit_note') && led.rows.some((r) => r.kind === 'refund' && r.debitPaise === 118_000));
const sum = (await get('/api/v1/invoices')).body.summary;
check('totals are after credit notes and refunds', sum.billedPaise - sum.collectedPaise === led.balancePaise, sum);
const pnl = async (basis) => (await get(`/api/v1/pnl?from=${today}&to=${today}&basis=${basis}`, admin)).body.incomePaise;
check('profit and loss counts them too', (await pnl('invoiced')) === 0 + 900_000 + 500_000 + 1_200_000 && (await pnl('received')) === paid.totalPaise - 118_000 + more.totalPaise + 236_000, [await pnl('invoiced'), await pnl('received')]);
const list = (await get(`/api/v1/credit-notes?q=${encodeURIComponent(inv.number)}`)).body.rows;
check('the list can be searched by invoice', list.length === 4 && list.every((r) => r.invoice.number === inv.number), list.length);

// Who may
check('a salesperson cannot make one', (await note(other.id, { lines: [{ itemId: other.items[0].id, taxablePaise: 100 }] }, rm)).status === 403);
check('or refund or cancel one', (await post(`/api/v1/credit-notes/${plain.id}/refund`, { amountPaise: 1, mode: 'upi' }, rm)).status === 403 && (await post(`/api/v1/credit-notes/${plain.id}/cancel`, { reason: 'none' }, rm)).status === 403);
check('or see one on another person\'s lead', (await get(`/api/v1/credit-notes/${plain.id}`, rm)).status === 404 && (await get('/api/v1/credit-notes', rm)).body.rows.length === 0);
check('an auditor can read but not make', (await get(`/api/v1/credit-notes/${plain.id}`, auditor)).status === 200 && (await note(other.id, { lines: [{ itemId: other.items[0].id, taxablePaise: 100 }] }, auditor)).status === 403);
check('without signing in: nothing', (await call(`/api/v1/credit-notes/${plain.id}`)).status === 401);
check('another organization gets nothing', [403, 404].includes((await call(`/api/v1/credit-notes/${plain.id}`, { tenant: 'abc', token: abc })).status));
const audit = JSON.stringify((await call('/api/v1/audit-logs?take=200', { token: admin })).body);
check('every step is audited', ['debit_note.issued', 'debit_note.cancelled', 'credit_note.issued', 'credit_note.cancelled', 'credit_note.refunded', 'credit_note.refund_removed'].every((a) => audit.includes(a)));

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
