// End-to-end checks for slice 8.7: registrations ordered inside UBOS and done by partners. Who sees what, prices fixed by
// the server, service charge and commission (never for CA, CS, CMA), papers opened only while the partner works, refunds,
// and separation between partners and between organizations.
// Usage: yarn verify:setuppartners   (API and Mailpit running, fresh seed)

const API = process.env.API_URL ?? 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, method = 'GET', body, raw } = {}) {
  const h = { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', ...(tenant ? { 'X-Tenant': tenant } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const buf = Buffer.from(await res.arrayBuffer());
  let json; try { json = JSON.parse(buf.toString()); } catch { json = buf.toString(); }
  return { status: res.status, body: json, buf };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const admin = await login('admin@mycompany.local'), rm = await login('arjun'), abc = await login('admin@abc.local', 'abc');
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken;
const B = '/api/v1/business/services';
const go = (path = '', method, body) => call(B + path, { token: admin, method, body });
const plat = (path = '', method, body) => call(`/platform/v1/setup-partners${path}`, { tenant: null, token: owner, method, body });
const part = (token, path, method, body, raw) => call(`/service-partner/v1${path}`, { tenant: null, token, method, body, raw });
const runJobs = () => call('/api/v1/automation/run-now', { token: admin, method: 'POST' });
const mails = async (to) => (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()).messages ?? [];
const stamp = Date.now();
const firmMail = `firm.${stamp}@partners.example`, caMail = `ca.${stamp}@partners.example`;
async function signIn(email) {
  const l = (await part(undefined, '/login', 'POST', { email })).body;
  let code;
  for (let i = 0; i < 20 && !code; i++) { await wait(250); code = (await mails(email)).map((m) => m.Subject.match(/^(\d{6}) is your UBOS partner code/)?.[1]).find(Boolean); }
  return { code, challenge: l.challenge, ...(await part(undefined, '/verify', 'POST', { challenge: l.challenge, code })).body };
}

try {
  // ── Owner sets up partners and services ──
  check('the console part needs the owner', (await call('/platform/v1/setup-partners', { token: admin })).status === 401);
  const firmBody = { kind: 'firm', name: 'Fast Filings', contactName: 'Sana', email: firmMail, mobile: '9400012345', city: 'Pune', membershipNo: null, payTo: 'fast@upi', commissionPct: 10, status: 'active' };
  const caBody = { ...firmBody, kind: 'ca', name: 'A Shah & Co', contactName: 'Amit Shah', email: caMail, membershipNo: '123456', payTo: 'shah@upi', commissionPct: 0 };
  const firm = (await plat('/partners', 'POST', firmBody)).body.id;
  check('a commission from a CA is refused', (await plat('/partners', 'POST', { ...caBody, commissionPct: 5 })).status === 400);
  const ca = (await plat('/partners', 'POST', caBody)).body.id;
  check('partners are saved', !!firm && !!ca);
  check('one email is one partner', (await plat('/partners', 'POST', { ...firmBody, name: 'Copy' })).status === 409);
  check('nothing is sold yet', (await go('/offers')).body.offers?.length === 0);
  const offerBody = { partnerId: firm, stepKey: 'gst', title: 'GST registration', details: 'Form and follow-up', papers: 'PAN, photo', feePaise: 200000, chargePaise: 0, days: 7, isActive: true };
  const gst = (await plat('/offers', 'POST', offerBody)).body.id;
  const fssai = (await plat('/offers', 'POST', { ...offerBody, partnerId: ca, stepKey: 'fssai', title: 'FSSAI licence', chargePaise: 49900 })).body.id;
  check('the free Udyam cannot be sold', (await plat('/offers', 'POST', { ...offerBody, stepKey: 'udyam' })).status === 400);

  // ── What the customer sees ──
  const offers = (await go('/offers')).body.offers;
  const og = offers.find((o) => o.id === gst), of = offers.find((o) => o.id === fssai);
  check('a company is shown by name with its fee', og.partner === 'Fast Filings' && og.feePaise === 200000 && og.payUbosPaise === 0);
  check('a CA is not named before the order', of.partner === null && of.partnerKind === 'ca' && !JSON.stringify(of).includes('Shah'));
  check('the service charge has 18% GST', of.payUbosPaise === 58882 && of.gstPaise === 8982);
  check('commission, email and payment details are not shown', !JSON.stringify(offers).match(/commission|@/));
  check('a salesperson sees neither offers nor orders', (await call(`${B}/offers`, { token: rm })).status === 403 && (await call(B, { token: rm })).status === 403);

  // ── Ordering ──
  const PDF = Buffer.from('%PDF-1.4\nPAN-OF-MYCOMPANY');
  const up = (title) => call(`/api/v1/business/documents?${new URLSearchParams({ docType: 'pan', title, fileName: 'pan.pdf' })}`, { token: admin, method: 'POST', raw: PDF });
  const pan = (await up('PAN card')).body.id, rent = (await up('Rent paper')).body.id;
  const order = { offerId: gst, feePaise: 200000, payUbosPaise: 0, contactName: 'Ravi K', contactMobile: '9400011111', note: 'Shop in Pune', documentIds: [pan], agree: true };
  check('no order without consent', (await go('', 'POST', { ...order, agree: false })).status === 400);
  check('a price the customer did not see is refused', (await go('', 'POST', { ...order, feePaise: 100 })).body.code === 'PRICE_CHANGED');
  check('a salesperson cannot order', (await call(B, { token: rm, method: 'POST', body: order })).status === 403);
  check('another organization’s paper cannot be shared', (await call(B, { tenant: 'abc', token: abc, method: 'POST', body: order })).body.code === 'DOCUMENT_NOT_FOUND');
  const r1 = (await go('', 'POST', order)).body;
  check('without a service charge the order goes straight to the partner', r1.status === 'new', r1);
  const r2 = (await go('', 'POST', { ...order, offerId: fssai, payUbosPaise: 58882, documentIds: [] })).body;
  check('with a service charge it waits for the payment', r2.status === 'awaiting_payment', r2);
  check('partner contact and payment details are not known yet', (await go(`/${r1.id}`)).body.partnerContact === null);
  check('another organization cannot open the order', (await call(`${B}/${r1.id}`, { tenant: 'abc', token: abc })).status === 404);
  await runJobs(); await runJobs();
  const told = async (mail) => (await mails(mail)).filter((m) => m.Subject.startsWith('New work')).length;
  check('the partner is told once', (await told(firmMail)) === 1);
  check('unpaid work is not announced', (await told(caMail)) === 0);

  // ── Partner sign-in ──
  const unknown = await part(undefined, '/login', 'POST', { email: `nobody.${stamp}@partners.example` });
  check('an unknown email gets the same answer', unknown.status === 200 && !!unknown.body.challenge);
  check('a wrong code is refused', (await part(undefined, '/verify', 'POST', { challenge: unknown.body.challenge, code: '123456' })).status === 401);
  const F = await signIn(firmMail), C = await signIn(caMail);
  check('partners sign in with the code from the email', !!F.token && !!C.token);
  check('a code works once', (await part(undefined, '/verify', 'POST', { challenge: F.challenge, code: F.code })).status === 401);
  check('without sign-in nothing is shown', (await part(undefined, '/orders')).status === 401);
  check('a customer’s sign-in does not open the partner page', (await part(admin, '/orders')).status === 401);

  // ── Work ──
  const list = (await part(F.token, '/orders')).body.orders;
  check('the partner sees only their work', list.length === 1 && list[0].id === r1.id && list[0].customer.length > 0);
  check('unpaid work is not visible to the partner', (await part(C.token, '/orders')).body.orders.length === 0 && (await part(C.token, `/orders/${r2.id}`)).status === 404);
  check('another partner cannot open it', (await part(C.token, `/orders/${r1.id}`)).status === 404 && (await part(C.token, `/orders/${r1.id}/status`, 'POST', { status: 'working' })).status === 404);
  const before = (await part(F.token, `/orders/${r1.id}`)).body;
  check('contact, note and papers are closed until the partner starts', !before.open && before.contact === null && before.note === null && before.papers.length === 0 && !JSON.stringify(before).includes('9400011111'));
  const paperId = (await go(`/${r1.id}`)).body.papers[0].id;
  check('a paper cannot be opened before that either', (await part(F.token, `/orders/${r1.id}/papers/${paperId}/file`)).status === 404);
  check('new work cannot jump to done', (await part(F.token, `/orders/${r1.id}/status`, 'POST', { status: 'done' })).body.code === 'BAD_STATUS');
  check('the partner starts', (await part(F.token, `/orders/${r1.id}/status`, 'POST', { status: 'working' })).status === 200);
  const during = (await part(F.token, `/orders/${r1.id}`)).body;
  check('now contact and shared papers are open', during.contact?.mobile === '9400011111' && during.note === 'Shop in Pune' && during.papers.length === 1);
  check('the shared paper downloads', (await part(F.token, `/orders/${r1.id}/papers/${paperId}/file`)).buf.equals(PDF));
  check('a locker paper that was not shared stays closed', (await part(F.token, `/orders/${r1.id}/papers/${rent}/file`)).status === 404 && !JSON.stringify(during).includes('Rent paper'));
  check('the customer sees how to reach and pay the partner', (await go(`/${r1.id}`)).body.partnerContact?.payTo === 'fast@upi');
  check('it is too late to cancel', (await go(`/${r1.id}/cancel`, 'POST', {})).body.code === 'CANNOT_CANCEL');
  check('asking for something needs words', (await part(F.token, `/orders/${r1.id}/status`, 'POST', { status: 'needs_papers' })).status === 400);
  await part(F.token, `/orders/${r1.id}/status`, 'POST', { status: 'needs_papers', note: 'Send the rent paper' });
  check('the customer sees the question', (await go(`/${r1.id}`)).body.messages.at(-1)?.body === 'Send the rent paper');
  await go(`/${r1.id}/papers`, 'POST', { documentIds: [rent] });
  await go(`/${r1.id}/messages`, 'POST', { body: 'Shared it' });
  const got = (await part(F.token, `/orders/${r1.id}`)).body;
  check('the paper and answer reach the partner', got.papers.length === 2 && got.messages.at(-1)?.body === 'Shared it');
  const rentPaper = got.papers.find((p) => p.title === 'Rent paper').id;
  await go(`/${r1.id}/papers/${rentPaper}`, 'DELETE');
  check('the customer can stop sharing a paper', (await part(F.token, `/orders/${r1.id}/papers/${rentPaper}/file`)).status === 404);
  const cert = Buffer.from('%PDF-1.4\nGST-CERTIFICATE');
  const send = (name, raw, token = F.token) => part(token, `/orders/${r1.id}/papers?${new URLSearchParams({ title: 'GST certificate', fileName: name })}`, 'POST', undefined, raw);
  check('a web page named .pdf is refused', (await send('x.pdf', Buffer.from('<html><script>'))).body.code === 'UNSUPPORTED_FILE');
  check('another partner cannot add a file', (await send('gst.pdf', cert, C.token)).status === 404);
  check('the partner sends the certificate', (await send('gst.pdf', cert)).status === 201);
  await part(F.token, `/orders/${r1.id}/status`, 'POST', { status: 'done', reference: '27ABCDE1234F1Z5' });
  const done = (await go(`/${r1.id}`)).body;
  check('the order is done with its number', done.status === 'done' && done.reference === '27ABCDE1234F1Z5');
  const theirs = done.papers.find((p) => p.by === 'partner');
  check('the customer keeps the certificate in the locker', (await go(`/${r1.id}/papers/${theirs.id}/save`, 'POST')).status === 200);
  const locker = (await call('/api/v1/business/documents', { token: admin })).body.find((d) => d.title === 'GST certificate');
  check('it opens from the locker and from the order', (await call(`/api/v1/business/documents/${locker.id}/file`, { token: admin })).buf.equals(cert) && (await go(`/${r1.id}/papers/${theirs.id}/file`)).buf.equals(cert));
  check('it is saved only once', (await go(`/${r1.id}/papers/${theirs.id}/save`, 'POST')).status === 404);
  check('no more messages after it is done', (await go(`/${r1.id}/messages`, 'POST', { body: 'x' })).status === 409 && (await part(F.token, `/orders/${r1.id}/messages`, 'POST', { body: 'x' })).status === 409);

  // ── Commission ──
  const own = async (id) => (await plat('/orders')).body.find((o) => o.id === id);
  check('commission is due only when the fee is paid', (await own(r1.id)).commissionDue === false && (await plat(`/orders/${r1.id}/commission`, 'POST', { ref: 'UTR1' })).status === 409);
  check('the customer says the fee is paid', (await go(`/${r1.id}/fee-paid`, 'POST')).status === 200);
  const due = await own(r1.id);
  check('10% of the fee is due from the company', due.commissionDue && due.commissionPaise === 20000);
  check('the owner records it once', (await plat(`/orders/${r1.id}/commission`, 'POST', { ref: 'UTR1' })).status === 200 && (await plat(`/orders/${r1.id}/commission`, 'POST', { ref: 'UTR1' })).status === 409);
  check('the owner does not see papers or messages', !JSON.stringify(await own(r1.id)).match(/PAN card|Shared it|9400011111/));

  // ── Service charge, refund ──
  const bill = (await call('/platform/v1/orders', { tenant: null, token: owner })).body.find((o) => o.items[0].name === 'Service charge: FSSAI licence');
  check('the service charge is a normal UBOS order', bill?.totalPaise === 58882);
  const licences = async () => (await call('/platform/v1/tenants', { tenant: null, token: owner })).body.find((t) => t.slug === 'mycompany');
  const l0 = await licences();
  check('the owner confirms the payment', (await call(`/platform/v1/orders/${bill.id}/mark-paid`, { tenant: null, token: owner, method: 'POST', body: { paymentRef: 'UTR-SR' } })).status === 200);
  const l1 = await licences();
  check('licence and validity stay as they were', l0.licences === l1.licences && l0.currentPeriodEnd === l1.currentPeriodEnd);
  await runJobs();
  check('the CA is told after the payment', (await told(caMail)) === 1);
  check('a CA order carries no commission', (await part(C.token, '/orders')).body.orders[0]?.commissionPaise === 0 && (await own(r2.id)).commissionPaise === 0);
  check('saying no needs a reason', (await part(C.token, `/orders/${r2.id}/status`, 'POST', { status: 'declined' })).status === 400);
  await part(C.token, `/orders/${r2.id}/status`, 'POST', { status: 'declined', note: 'Not in my city' });
  check('a refused order shows a refund to make', (await own(r2.id)).refundDue === true);
  check('the refund is recorded once and shown to the customer', (await plat(`/orders/${r2.id}/refund`, 'POST', { ref: 'RF1' })).status === 200 && (await plat(`/orders/${r2.id}/refund`, 'POST', { ref: 'RF1' })).status === 409 && (await go(`/${r2.id}`)).body.refunded === true);

  // ── Cancelling ──
  const r3 = (await go('', 'POST', { ...order, offerId: fssai, payUbosPaise: 58882, documentIds: [] })).body;
  await go(`/${r3.id}/cancel`, 'POST', {});
  const bills = (await call('/platform/v1/orders', { tenant: null, token: owner })).body.filter((o) => o.items[0].name === 'Service charge: FSSAI licence');
  check('cancelling before paying closes the bill, with no refund', bills.some((o) => o.status === 'cancelled') && !bills.some((o) => o.status === 'pending') && (await own(r3.id)).refundDue === false);
  const r4 = (await go('', 'POST', order)).body;
  check('the owner can stop stuck work with a reason', (await plat(`/orders/${r4.id}/cancel`, 'POST', { reason: 'Partner not reachable' })).status === 200 && (await go(`/${r4.id}`)).body.closedNote === 'Partner not reachable');

  // ── Pause ──
  await plat(`/partners/${firm}`, 'PUT', { ...firmBody, status: 'paused' });
  check('a paused partner is signed out and their services disappear', (await part(F.token, '/orders')).status === 401 && !(await go('/offers')).body.offers.some((o) => o.id === gst));
  check('a paused partner’s service cannot be ordered', (await go('', 'POST', order)).body.code === 'OFFER_NOT_FOUND');
  const audit = (await call('/api/v1/audit-logs?entity=service_request&pageSize=100', { token: admin })).body;
  check('the organization’s audit log has the partner’s downloads', JSON.stringify(audit).includes('business.service_paper_opened'), Object.keys(audit));
  await plat(`/offers/${gst}`, 'PUT', { ...offerBody, isActive: false });
  await plat(`/offers/${fssai}`, 'PUT', { ...offerBody, partnerId: ca, stepKey: 'fssai', title: 'FSSAI licence', chargePaise: 49900, isActive: false });
} catch (e) { check('the script ran to the end', false, String(e?.stack ?? e)); }
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
