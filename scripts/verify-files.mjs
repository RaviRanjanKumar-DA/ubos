// End-to-end checks for slice 8.29: shared files and folders, their rights, versions, the bin, links for people
// outside, the space limit and the owner panel.
// Usage: yarn verify:files   (API running, freshly seeded; run `yarn db:seed` afterwards)
import { PrismaClient } from '@prisma/client';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.UBOS_DEV_PASSWORD ?? 'Ubos@2026dev'; // seed-only dev password
let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail !== undefined ? `  → ${JSON.stringify(detail).slice(0, 500)}` : ''}`);
  if (!cond) failures++;
}
async function call(path, { tenant = 'mycompany', token, workspace, method = 'GET', body } = {}) {
  const h = { 'Content-Type': 'application/json', 'X-Tenant': tenant };
  if (token) h.Authorization = `Bearer ${token}`;
  if (workspace) h['X-Workspace'] = workspace;
  const res = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
const login = async (identifier, tenant = 'mycompany') => (await call('/api/v1/auth/login', { tenant, method: 'POST', body: { identifier, password: PASSWORD } })).body.accessToken;
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

const F = '/api/v1/files', db = new PrismaClient();
const [admin, manager, rm, rm2, abc] = [await login('admin@mycompany.local'), await login('manager@mycompany.local'), await login('arjun'), await login('rm2@mycompany.local'), await login('admin@abc.local', 'abc')];
const as = (token, tenant) => (path, method = 'GET', body) => call(F + path, { token, method, body, tenant });
const A = as(admin), M = as(manager), R = as(rm), R2 = as(rm2), X = as(abc, 'abc');
const rmUser = await db.user.findFirstOrThrow({ where: { email: 'rm@mycompany.local' } }), rm2User = await db.user.findFirstOrThrow({ where: { email: 'rm2@mycompany.local' } }), org = await db.tenant.findUniqueOrThrow({ where: { slug: 'mycompany' } });
const piece = async (token, id, buf, from, total, tenant = 'mycompany') => {
  const r = await fetch(`${API}${F}/uploads/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'X-Tenant': tenant, 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${from}-${from + buf.length - 1}/${total}` }, body: buf });
  return { status: r.status, body: await r.json() };
};
const PIECE = 4 * 1024 * 1024;
const upload = async (token, folderId, name, buf, fileId = null) => {
  const s = await call(`${F}/folders/${folderId}/uploads`, { token, method: 'POST', body: { name, bytes: buf.length, fileId } });
  if (s.status !== 201) return s;
  let r; for (let at = 0; at < buf.length; at += PIECE) r = await piece(token, s.body.id, buf.subarray(at, at + PIECE), at, buf.length);
  return r;
};
const get = async (token, id, version, tenant = 'mycompany') => { const r = await fetch(`${API}${F}/items/${id}/content${version ? `?version=${version}` : ''}`, { headers: { Authorization: `Bearer ${token}`, 'X-Tenant': tenant } }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };
const text = (s) => Buffer.from(s);

// ── My files and a new folder ──
const home = must(await R(''), 'home'), mine = home.folders.find((f) => f.mine);
check('everybody has "My files", which only they see', !!mine && home.folders.length === 1 && !must(await A(''), 'home').folders.some((f) => f.id === mine.id));
check('nobody else opens it, not even the administrator, and the answer does not say it exists', (await A(`/folders/${mine.id}`)).status === 404 && (await X(`/folders/${mine.id}`)).status === 404);
check('"My files" cannot be shared, renamed or deleted', (await R(`/folders/${mine.id}/access`)).status === 403 && (await R(`/folders/${mine.id}`, 'PATCH', { name: 'x' })).status === 403 && (await R(`/folders/${mine.id}`, 'DELETE')).status === 403);
const top = must(await M('/folders', 'POST', { name: 'Brochures' }), 'folder').id;
const sub = must(await M(`/folders/${top}/folders`, 'POST', { name: 'Prices' }), 'sub').id;
const sub2 = must(await M(`/folders/${top}/folders`, 'POST', { name: 'prices' }), 'sub2').id;
check('two folders in one place never share a name', must(await M(`/folders/${top}`), 'open').folders.map((f) => f.name).sort().join() === 'Prices,prices (2)');
check('a new folder is seen by nobody else', (await R(`/folders/${top}`)).status === 404 && (await R(`/folders/${sub}`)).status === 404 && !must(await R(''), 'home').folders.some((f) => f.id === top));

// ── Files: pieces, content, refusals ──
const big = Buffer.alloc(PIECE + 1234, 'Offer '), start = must(await M(`/folders/${sub}/uploads`, 'POST', { name: 'offer.pdf', bytes: big.length }), 'start').id;
check('an upload belongs to the person who started it', (await piece(admin, start, big.subarray(0, PIECE), 0, big.length)).status === 404);
const p1 = await piece(manager, start, big.subarray(0, PIECE), 0, big.length);
check('a broken upload goes on where it stopped', p1.body.received === PIECE && must(await M(`/uploads/${start}`), 'state').received === PIECE, p1);
check('a piece that does not fit is refused', (await piece(manager, start, big.subarray(PIECE), PIECE, big.length + 5)).status === 400);
const done = await piece(manager, start, big.subarray(PIECE), PIECE, big.length), fileId = done.body.fileId;
const back = await get(manager, fileId);
check('the file comes back byte for byte', back.status === 200 && back.bytes.equals(big), [done, back.status, back.bytes.length]);
check('always as a download that no browser runs or keeps', back.headers.get('content-type')?.startsWith('application/octet-stream') && back.headers.get('content-disposition')?.startsWith('attachment') && back.headers.get('x-content-type-options') === 'nosniff' && /no-store/.test(back.headers.get('cache-control')) && /sandbox/.test(back.headers.get('content-security-policy')), [...back.headers]);
check('programs and web pages are refused by name', (await upload(manager, sub, 'virus.exe', text('MZ'))).status === 400 && (await upload(manager, sub, 'page.html', text('<script>'))).status === 400);
check('a program renamed to .pdf is refused by its content', (await upload(manager, sub, 'bill.pdf', Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(100)]))).status === 400);
check('empty and too big files are refused before they are sent', (await M(`/folders/${sub}/uploads`, 'POST', { name: 'a.txt', bytes: 0 })).status === 400 && (await M(`/folders/${sub}/uploads`, 'POST', { name: 'a.txt', bytes: 201 * 1024 * 1024 })).status === 400);
const odd = must(await upload(manager, sub, '../..\\etc/ऑफ़र:list.txt', text('hello')), 'odd').fileId, oddName = must(await M(`/items/${odd}`), 'one').name;
check('names lose what could trick a computer and keep Hindi letters', !/[\\/:]/.test(oddName) && !oddName.startsWith('.') && oddName.includes('list.txt') && /[\u0900-\u097f]/.test(oddName), oddName);
const row = await db.sharedFileVersion.findFirstOrThrow({ where: { fileId } });
check('the file key stands under the organization', row.fileKey.startsWith(`${org.id}/files/`));

// ── Rights ──
const access = (shares, everyone = null) => M(`/folders/${top}/access`, 'PUT', { everyone, shares });
const people = must(await M(`/folders/${top}/access`), 'access');
must(await access([{ kind: 'user', refId: rmUser.id, level: 'view' }]), 'share');
check('a person with "look" opens, reads and downloads, also inside', (await R(`/folders/${sub}`)).status === 200 && (await get(rm, fileId)).status === 200);
check('and is told about it', await db.notification.count({ where: { userId: rmUser.id, title: { contains: 'Brochures' } } }) === 1);
const looks = await Promise.all([R(`/folders/${top}/folders`, 'POST', { name: 'n' }), R(`/folders/${sub}`, 'PATCH', { name: 'n' }), R(`/folders/${sub}`, 'DELETE'), R(`/items/${fileId}`, 'PATCH', { name: 'n.pdf' }), R(`/items/${fileId}`, 'DELETE'), R(`/items/${fileId}/links`), R(`/items/${fileId}/links`, 'POST', {}), R(`/folders/${top}/access`), R(`/folders/${sub}/uploads`, 'POST', { name: 'a.txt', bytes: 3 }), R(`/items/${fileId}/restore`, 'POST', { version: 1 }), R(`/items/${fileId}/move`, 'POST', { folderId: mine.id })]);
check('but changes, shares, deletes and moves nothing', looks.every((r) => r.status === 403), looks.map((r) => r.status));
check('others still see nothing', (await R2(`/folders/${top}`)).status === 404 && (await R2(`/items/${fileId}`)).status === 404 && (await get(rm2, fileId)).status === 404 && !must(await R2('/search?text=offer'), 'search').files.length);
must(await access([{ kind: 'user', refId: rmUser.id, level: 'edit' }]), 'edit');
check('with "change" they add files but do not share the folder', (await upload(rm, sub, 'rm.txt', text('from rm'))).status === 200 && (await R(`/folders/${top}/access`)).status === 403);
const role = people.roles.find((r) => /rm|relationship/i.test(r.name)) ?? people.roles[0], inRole = await db.userRole.count({ where: { userId: rm2User.id, roleId: role.id } });
must(await access([{ kind: 'role', refId: role.id, level: 'view' }]), 'role');
check('a role gives the right to its people', ((await R2(`/folders/${top}`)).status === 200) === !!inRole && inRole > 0, [role.name, inRole]);
if (rm2User.teamId) { must(await access([{ kind: 'team', refId: rm2User.teamId, level: 'edit' }]), 'team'); check('a team too', must(await R2(`/folders/${top}`), 'team').level === 'edit'); }
must(await access([], 'view'), 'everyone');
check('"everyone" means everyone in this company only', must(await R2(`/folders/${top}`), 'all').level === 'view' && (await X(`/folders/${top}`)).status === 404 && (await get(abc, fileId, undefined, 'abc')).status === 404);
check('people of another company cannot be added', (await access([{ kind: 'user', refId: (await db.user.findFirstOrThrow({ where: { email: 'admin@abc.local' } })).id, level: 'view' }])).status === 400);
must(await access([]), 'nobody');
check('a right taken away counts at once', (await R(`/items/${fileId}`)).status === 404 && (await get(rm, fileId)).status === 404);

// ── Versions, names, places ──
must(await upload(manager, sub, 'offer.pdf', text('second'), fileId), 'v2');
check('a new version replaces the content and keeps the old one', (await get(manager, fileId)).bytes.toString() === 'second' && (await get(manager, fileId, 1)).bytes.equals(big));
must(await M(`/items/${fileId}/restore`, 'POST', { version: 1 }), 'restore');
const one = must(await M(`/items/${fileId}`), 'one');
check('an old version comes back as the newest', one.version === 3 && (await get(manager, fileId)).bytes.equals(big) && one.versions.map((v) => v.number).join() === '3,2', one.versions);
for (let i = 0; i < 10; i++) must(await upload(manager, sub, 'offer.pdf', text(`round ${i}`), fileId), 'round');
check('only the last 10 versions are kept', must(await M(`/items/${fileId}`), 'one').versions.length === 10 && (await get(manager, fileId, 3)).status === 404);
const twin = must(await upload(manager, sub, 'OFFER.pdf', text('twin')), 'twin').fileId;
check('the same name without "new version" gets a number', must(await M(`/items/${twin}`), 'one').name === 'OFFER (2).pdf');
check('a file cannot be renamed to a program', (await M(`/items/${twin}`, 'PATCH', { name: 'x.exe' })).status === 400);
must(await M(`/items/${twin}/move`, 'POST', { folderId: top }), 'move');
check('a file moves between folders', must(await M(`/folders/${top}`), 'open').files.some((f) => f.id === twin));
check('nobody moves a file into a folder they may not change', (await M(`/items/${twin}/move`, 'POST', { folderId: mine.id })).status === 404);
check('a folder does not go into itself or below itself', (await M(`/folders/${sub}/move`, 'POST', { folderId: sub })).status === 400);
must(await M(`/folders/${sub2}/move`, 'POST', { folderId: sub }), 'move folder');
check('a folder moves with its place in the path', must(await M(`/folders/${sub2}`), 'open').path.map((p) => p.name).join('/') === 'Brochures/Prices/prices (2)');
let deep = sub2, last; for (let i = 0; i < 9; i++) { last = await M(`/folders/${deep}/folders`, 'POST', { name: `L${i}` }); if (last.status !== 201) break; deep = last.body.id; }
check('folders lie at most 10 deep', last.status === 400 && last.body.code === 'TOO_DEEP', last);
check('search finds files and folders by part of the name', must(await M('/search?text=OFF'), 'search').files.length === 2 && must(await M('/search?text=rice'), 'search').folders.length === 2);

// ── Links for people outside ──
const link = must(await M(`/items/${twin}/links`, 'POST', { note: 'Mr Rao', days: 7, password: 'mango-77' }), 'link'), token = link.url.split('/').pop();
const out = (path = '', opts = {}) => fetch(`${API}/public/files/mycompany/${token}${path}`, opts), tryPw = async (password) => { const r = await out('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }); return { status: r.status, body: await r.json() }; };
const seen = await (await out()).json();
check('the link shows the name and who sent it, nothing more', seen.name === 'OFFER (2).pdf' && seen.password === true && Object.keys(seen).sort().join() === 'bytes,expiresAt,name,organization,password', seen);
check('the address is not kept, only its fingerprint, and the password only as a hash', !JSON.stringify(await db.fileLink.findMany()).includes(token) && !JSON.stringify(await db.fileLink.findMany()).includes('mango-77'));
check('no file without the password', (await tryPw('wrong')).status === 403 && (await out('/content?ticket=abc')).status === 403 && (await out('/content')).status === 400);
const pass = await tryPw('mango-77'), dl = await out(`/content?ticket=${pass.body.ticket}`);
check('the right password gives the file as a download', pass.status === 200 && dl.status === 200 && (await dl.text()) === 'twin' && dl.headers.get('content-disposition').startsWith('attachment'));
const listed = must(await M(`/items/${twin}/links`), 'links');
check('the sender sees how often it was downloaded, never the address again', listed.links[0].downloads === 1 && listed.links[0].note === 'Mr Rao' && !JSON.stringify(listed).includes(token));
check('the folder shows that a file is open for people outside', must(await M(`/folders/${top}`), 'open').files.find((f) => f.id === twin).links === 1);
check('the link of one company does not work under another', (await fetch(`${API}/public/files/abc/${token}`)).status === 404);
await db.fileLink.update({ where: { id: link.id }, data: { tries: 20 } });
check('after 20 wrong passwords the link is locked, also for the right one', (await tryPw('mango-77')).status === 409);
await db.fileLink.update({ where: { id: link.id }, data: { tries: 0 } });
check('only the administrator sets the rules for links', (await M('/setting', 'PUT', { linksOn: false, linkMaxDays: 5 })).status === 403);
must(await A('/setting', 'PUT', { linksOn: false, linkMaxDays: 5 }), 'off');
check('links switched off stop at once, new ones are refused', (await out()).status === 404 && (await M(`/items/${twin}/links`, 'POST', {})).status === 403);
must(await A('/setting', 'PUT', { linksOn: true, linkMaxDays: 5 }), 'on');
check('a link never works longer than allowed', (await M(`/items/${twin}/links`, 'POST', { days: 6 })).status === 400 && (await out()).status === 200);
await db.fileLink.update({ where: { id: link.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
check('it ends on its day', (await out()).status === 404);
await db.fileLink.update({ where: { id: link.id }, data: { expiresAt: new Date(Date.now() + 86_400_000) } });
must(await access([{ kind: 'user', refId: rmUser.id, level: 'edit' }]), 'edit again');
const rmLink = must(await R(`/items/${twin}/links`, 'POST', { days: 2 }), 'rm link').url.split('/').pop(), rmSees = async () => (await fetch(`${API}/public/files/mycompany/${rmLink}`)).status, before = await rmSees();
must(await access([]), 'taken');
check('a link ends when its maker loses the right to the folder', before === 200 && (await rmSees()) === 404 && (await out()).status === 200, before);
must(await M(`/links/${link.id}`, 'DELETE'), 'end');
check('a removed link is dead', (await out()).status === 404);

// ── Bin ──
must(await M(`/items/${odd}`, 'DELETE'), 'del file');
must(await M(`/folders/${sub}`, 'DELETE'), 'del folder');
const bin = must(await M('/bin'), 'bin');
check('the bin shows the folder once and the file deleted before it', bin.length === 2 && bin.some((b) => b.kind === 'folder' && b.name === 'Prices') && bin.some((b) => b.id === odd), bin);
check('nothing in the bin opens', (await M(`/folders/${sub}`)).status === 404 && (await get(manager, fileId)).status === 404 && (await R('/bin')).body.length === 0);
check('a file of a deleted folder does not come back alone', (await M(`/bin/file/${fileId}/restore`, 'POST')).status === 409);
must(await M(`/bin/folder/${sub}/restore`, 'POST'), 'restore folder');
check('the folder comes back with everything in it', (await get(manager, fileId)).status === 200 && (await M(`/folders/${sub2}`)).status === 200 && must(await M('/bin'), 'bin').length === 1);
must(await M(`/bin/file/${odd}/restore`, 'POST'), 'restore file');
must(await M(`/items/${odd}`, 'DELETE'), 'del again');
check('nobody else erases', (await R(`/bin/file/${odd}`, 'DELETE')).status === 404 && (await M(`/bin/file/${fileId}`, 'DELETE')).status === 404);
must(await M(`/bin/file/${odd}`, 'DELETE'), 'erase');
check('erased is erased', !(await db.sharedFile.count({ where: { id: odd } })) && !(await db.sharedFileVersion.count({ where: { fileId: odd } })));
must(await M(`/folders/${sub}`, 'DELETE'), 'del folder 2');
await db.sharedFile.updateMany({ where: { trashId: sub }, data: { deletedAt: new Date(Date.now() - 31 * 86_400_000) } });
await db.fileFolder.updateMany({ where: { trashId: sub }, data: { deletedAt: new Date(Date.now() - 31 * 86_400_000) } });
must(await call('/api/v1/automation/run-now', { token: admin, method: 'POST' }), 'timers');
check('after 30 days the bin empties itself', !(await db.sharedFile.count({ where: { id: fileId } })) && !(await db.fileFolder.count({ where: { id: { in: [sub, sub2] } } })) && (await M(`/folders/${top}`)).status === 200);

// ── Administrator, owner panel, licence ──
const all = must(await A('/all'), 'all');
check('the administrator sees all shared folders by name, not the personal ones', all.some((f) => f.id === top && f.owner && f.files === 1) && !all.some((f) => f.personal) && (await A(`/folders/${top}`)).status === 404 && (await M('/all')).status === 403);
must(await A(`/all/${top}/take-over`, 'POST'), 'take over');
check('taking over is told to the owner, who stays a manager, and written down', (await A(`/folders/${top}`)).status === 200 && must(await M(`/folders/${top}`), 'still').level === 'manage' && await db.auditLog.count({ where: { action: 'files.folder_taken_over', entityId: top } }) === 1);
check('nobody takes over the personal files of somebody who works here', (await A(`/all/${mine.id}/take-over`, 'POST')).status === 404);
const owner = (await call('/platform/v1/auth/login', { method: 'POST', body: { email: 'owner@ubos.local', password: PASSWORD } })).body.accessToken, P = (path, method = 'GET', body) => call(`/platform/v1${path}`, { token: owner, method, body });
const limit = (filesLimitGb) => P(`/tenants/${org.id}/files-limit`, 'PUT', { filesLimitGb });
const setLimit = await limit(1);
await db.sharedFileVersion.updateMany({ where: { fileId: twin }, data: { bytes: 1024 ** 3 - 100 } });
const full = await upload(manager, top, 'more.txt', Buffer.alloc(200, 'x'));
check('the space limit from the owner panel is kept', setLimit.status < 300 && full.status === 400 && full.body.code === 'FILE_SPACE_FULL' && must(await M(''), 'home').space.limitGb === 1, [setLimit, full]);
const usage = JSON.stringify((await P('/usage')).body);
check('the owner panel counts files and space, without names', /sharedFile/.test(usage) && !usage.includes('OFFER'));
must(await limit(null), 'no limit');
await db.sharedFileVersion.updateMany({ where: { fileId: twin }, data: { bytes: 4 } });
const again = must(await M(`/items/${twin}/links`, 'POST', {}), 'link').url.split('/').pop(), works = (await fetch(`${API}/public/files/mycompany/${again}`)).status;
await db.tenantEntitlement.upsert({ where: { tenantId_featureKey: { tenantId: org.id, featureKey: 'svc.files' } }, create: { tenantId: org.id, featureKey: 'svc.files', enabled: false }, update: { enabled: false } });
check('without the licence neither the page nor old links work', works === 200 && (await M('')).status === 403 && (await fetch(`${API}/public/files/mycompany/${again}`)).status >= 400, works);
check('no answer without a sign-in', (await call(F)).status === 401);
await db.$disconnect();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll shared files checks passed.');
process.exit(failures ? 1 : 0);
