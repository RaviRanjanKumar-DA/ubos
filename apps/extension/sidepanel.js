/* UBOS side panel. Everything from pages and from UBOS is shown with textContent (never as HTML). */
import { parseAddress } from './address.js';

const app = document.getElementById('app');
const who = document.getElementById('who');
const SITES = { linkedin: 'LinkedIn', gmail: 'Gmail', whatsapp_web: 'WhatsApp Web' };
let me = null;
let current = null; // what the page shows
let busy = false;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const show = (...nodes) => app.replaceChildren(...nodes);
const send = (msg) => chrome.runtime.sendMessage(msg).then((r) => { if (!r?.ok) throw new Error(r?.error ?? 'Failed'); return r.value; });
const api = async (path, method, body) => {
  const r = await send({ type: 'api', path, method, body });
  if (r.status === 401) { me = null; renderConnect(r.data?.message); throw new Error(r.data?.message ?? 'Sign in again'); }
  if (r.status >= 400) throw new Error(r.data?.details ? `${r.data.message}: ${Object.entries(r.data.details.fieldErrors ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')}` : r.data?.message ?? 'Failed');
  return r.data;
};
/** Links from UBOS are opened only when they point at the UBOS app. */
const safeLink = (url, label) => { try { const u = new URL(url); if (me?.app && u.origin === new URL(me.app).origin) return h('a', { href: u.toString(), target: '_blank', rel: 'noopener noreferrer' }, label); } catch { /* not a link */ } return null; };
const msgLine = () => h('p', { class: 'small', id: 'msg' });
const say = (text, ok) => { const m = document.getElementById('msg'); if (m) { m.textContent = text; m.className = `small ${ok ? 'ok' : 'err'}`; } };

function renderConnect(note) {
  who.textContent = '';
  const input = h('input', { placeholder: 'https://…/ext/your-org', 'aria-label': 'Connection address', spellcheck: 'false' });
  const go = async () => {
    const a = parseAddress(input.value);
    if (!a) return say('Paste the connection address from UBOS → Browser extension.');
    // Asked here, on the click: the browser only grants a new site while the person is clicking.
    const granted = await chrome.permissions.request({ origins: [`${a.origin}/*`] }).catch(() => false);
    if (!granted) return say('The extension needs permission to reach your UBOS server.');
    btn.disabled = true; say('Opening UBOS sign-in…', true);
    try { await send({ type: 'connect', address: a.address }); await start(); }
    catch (e) { say(e.message); btn.disabled = false; }
  };
  const btn = h('button', { onclick: go }, 'Connect');
  show(h('div', { class: 'card' },
    h('h2', {}, 'Connect to UBOS'),
    h('p', { class: 'small muted' }, 'In UBOS open Browser extension, copy the connection address and paste it here. You approve the connection in UBOS; your password never reaches the extension.'),
    input, h('div', { class: 'row' }, btn), msgLine()));
  if (note) say(note);
}

async function readPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https:\/\/(www\.linkedin\.com|mail\.google\.com|web\.whatsapp\.com)\//.test(tab.url ?? '')) return { site: null, hint: 'Open LinkedIn, Gmail or WhatsApp Web to look someone up.' };
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extractors.js'] });
    return r?.result ?? { site: null };
  } catch { return { site: null, hint: 'Could not read this page. Reload it and try again.' }; }
}

async function refresh() {
  if (busy || !me) return;
  busy = true;
  try {
    current = await readPage();
    const q = new URLSearchParams();
    if (current.email) q.set('email', current.email);
    if (current.mobile) q.set('mobile', current.mobile.replace(/[^\d+]/g, '').slice(0, 16));
    if (current.name) q.set('name', current.name);
    const found = q.toString() ? await api(`/lookup?${q}`) : { matches: [], lead: null };
    render(found);
  } catch (e) { show(h('div', { class: 'card' }, h('p', { class: 'err' }, e.message), h('button', { class: 'ghost', onclick: refresh }, 'Try again'))); }
  finally { busy = false; }
}

function personCard() {
  const p = current ?? {};
  const rows = [['Name', p.name], ['Email', p.email], ['Mobile', p.mobile], ['Title', p.title], ['Company', p.company], ['City', p.city]].filter(([, v]) => v);
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h2', {}, 'On this page'), p.site ? h('span', { class: 'badge' }, SITES[p.site]) : null, h('button', { class: 'ghost small', onclick: refresh, title: 'Read the page again' }, '↻')),
    rows.length ? h('dl', { class: 'kv' }, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])) : h('p', { class: 'small muted' }, p.hint ?? 'No person found on this page.'));
}

function leadCard(l) {
  const link = safeLink(l.url, 'Open in UBOS');
  const note = h('textarea', { placeholder: 'Add a note…', maxlength: 2000 });
  const due = h('input', { type: 'datetime-local' });
  const addNote = async () => { if (!note.value.trim()) return; try { await api(`/leads/${l.id}/notes`, 'POST', { note: note.value.trim() }); note.value = ''; say('Note added.', true); } catch (e) { say(e.message); } };
  const addFollow = async () => { if (!due.value) return; try { await api(`/leads/${l.id}/follow-ups`, 'POST', { dueAt: new Date(due.value).toISOString() }); say('Follow-up scheduled.', true); } catch (e) { say(e.message); } };
  const rows = [['Business line', l.businessLine], ['Stage', l.stage], ['Owner', l.owner], ['Mobile', l.mobile], ['Email', l.email], ['Source', l.source], ['Added', l.created]].filter(([, v]) => v);
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h2', {}, l.name), h('span', { class: 'badge' }, l.status ?? ''), link),
    h('dl', { class: 'kv' }, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    l.openFollowUps?.length ? [h('b', { class: 'small' }, 'Follow-ups'), h('ul', { class: 'list' }, l.openFollowUps.map((f) => h('li', {}, `${f.due}${f.note ? ` – ${f.note}` : ''}`)))] : null,
    l.recentActivity?.length ? [h('b', { class: 'small' }, 'Recent activity'), h('ul', { class: 'list' }, l.recentActivity.slice(0, 5).map((x) => h('li', {}, `${x.at}: ${x.type}${x.remark ? ` – ${x.remark}` : ''}${x.by ? ` (${x.by})` : ''}`)))] : null,
    note, h('div', { class: 'row' }, h('button', { onclick: addNote }, 'Add note')),
    h('label', {}, 'Follow-up', due), h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: addFollow }, 'Schedule')),
    msgLine());
}

function saveCard() {
  const p = current ?? {};
  const lines = me.businessLines.filter((b) => b.canCreateLeads);
  if (!lines.length) return h('div', { class: 'card' }, h('p', { class: 'small muted' }, 'You cannot add leads in any business line.'));
  const f = {
    line: h('select', {}, lines.map((b) => h('option', { value: b.id }, b.name))),
    name: h('input', { value: p.name ?? '', maxlength: 120 }), mobile: h('input', { value: p.mobile ?? '', maxlength: 20 }), email: h('input', { value: p.email ?? '', maxlength: 160, type: 'email' }),
    company: h('input', { value: p.company ?? '', maxlength: 120 }), city: h('input', { value: p.city ?? '', maxlength: 80 }), remark: h('textarea', { maxlength: 2000 }, p.note ?? ''),
  };
  const stored = localStorage.getItem('ubos.line'); if (stored && lines.some((b) => b.id === stored)) f.line.value = stored;
  const save = async () => {
    const v = (el) => el.value.trim() || undefined;
    if (!v(f.name) || (!v(f.mobile) && !v(f.email))) return say('Give a name and a mobile number or an email.');
    btn.disabled = true;
    try {
      localStorage.setItem('ubos.line', f.line.value);
      const r = await api('/leads', 'POST', { businessLineId: f.line.value, name: v(f.name), mobile: v(f.mobile), email: v(f.email), company: v(f.company), city: v(f.city), title: p.title, remark: v(f.remark), source: p.site ?? 'browser_extension', pageUrl: p.pageUrl?.startsWith('https://') ? p.pageUrl : undefined });
      say(r.result ?? 'Saved.', true);
      setTimeout(refresh, 600);
    } catch (e) { say(e.message); btn.disabled = false; }
  };
  const btn = h('button', { onclick: save }, 'Save as lead');
  return h('div', { class: 'card' }, h('h2', {}, 'Save as a lead'),
    h('label', {}, 'Business line', f.line), h('label', {}, 'Name', f.name), h('label', {}, 'Mobile', f.mobile), h('label', {}, 'Email', f.email),
    h('label', {}, 'Company', f.company), h('label', {}, 'City', f.city), h('label', {}, 'Note', f.remark), h('div', { class: 'row' }, btn), msgLine());
}

function render(found) {
  const nodes = [personCard()];
  if (found.lead) nodes.push(leadCard(found.lead));
  const others = found.matches.filter((m) => m.id !== found.lead?.id);
  if (others.length) nodes.push(h('div', { class: 'card' }, h('h2', {}, found.lead ? 'Other matches' : 'Possible matches (same name)'),
    h('ul', { class: 'list' }, others.map((m) => h('li', {}, safeLink(m.url, m.name) ?? m.name, ` · ${[m.businessLine, m.stage, m.owner].filter(Boolean).join(' · ')}`)))));
  if (!found.lead && (current?.name || current?.email || current?.mobile)) nodes.push(saveCard());
  nodes.push(h('div', { class: 'row small' }, h('button', { class: 'ghost', onclick: async () => { await send({ type: 'disconnect' }); me = null; renderConnect('Signed out.'); } }, 'Sign out')));
  show(...nodes);
}

async function start() {
  const st = await send({ type: 'status' });
  if (!st.connected) return renderConnect();
  try { me = await api('/me'); } catch (e) { if (me === null && document.getElementById('msg')) return; return show(h('div', { class: 'card' }, h('p', { class: 'err' }, e.message), h('button', { onclick: start }, 'Try again'))); }
  who.textContent = `${me.user} · ${me.organization}`;
  await refresh();
}

// Follow the person around: a new tab or page means a new lookup (only while this panel is open). WhatsApp Web and
// Gmail switch chats without a new page, so the page is read again every few seconds and looked up only on a change.
let timer = null;
const key = (p) => [p?.site, p?.name, p?.email, p?.mobile].join('|');
setInterval(async () => { if (!me || busy || document.hidden) return; const p = await readPage(); if (key(p) !== key(current)) refresh(); }, 4000);
const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 700); };
chrome.tabs.onActivated.addListener(later);
chrome.tabs.onUpdated.addListener((_id, info, tab) => { if (tab.active && (info.status === 'complete' || info.url)) later(); });
start().catch((e) => show(h('div', { class: 'card' }, h('p', { class: 'err' }, e.message), h('button', { onclick: () => location.reload() }, 'Try again'))));
