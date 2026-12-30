import { linkedInText, type Network } from '@ubos/shared';
import { isDevMode } from '../../common/env';
import { storage } from '../../common/storage';
import { apiBase, connectCallback, META } from '../connected/providers';

const standin = () => (isDevMode() ? process.env.CONNECT_STANDIN_URL?.replace(/\/$/, '') : undefined);

/** Posting needs more rights than reading leads, so it is a separate sign-in: the lead connection stays as it is. */
export const META_POSTING = 'pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish';

export const LINKEDIN = {
  configured: () => !!process.env.LINKEDIN_CLIENT_ID && !!process.env.LINKEDIN_CLIENT_SECRET,
  /** Company pages need LinkedIn's approval (Community Management API); a person's own profile does not. */
  pages: () => process.env.LINKEDIN_PAGES === 'true',
  auth: () => (standin() ? `${standin()}/linkedin/oauth` : 'https://www.linkedin.com/oauth/v2'),
  api: () => (standin() ? `${standin()}/linkedin` : 'https://api.linkedin.com'),
  scope: () => `openid profile w_member_social${LINKEDIN.pages() ? ' r_organization_social w_organization_social rw_organization_admin' : ''}`,
  /** LinkedIn ends each version after about a year. */
  version: () => process.env.LINKEDIN_VERSION || '202611',
};

/** `refused`: a clear no, nothing was posted. `signin`: the account has to be connected again. `silent`: no clear answer. */
export class PostError extends Error {
  constructor(public kind: 'refused' | 'signin' | 'silent', message: string) { super(message.slice(0, 300)); }
}

export interface Ready { account: { externalId: string; token: string }; text: string; link: string | null; photos: { id: string; key: string }[] }
export interface Posted { externalId: string; url: string | null }

async function call<T>(name: string, url: string, init: RequestInit): Promise<{ body: T; headers: Headers }> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }).catch(() => { throw new PostError('silent', `${name} did not answer`); });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number; error_user_msg?: string }; message?: string };
  if (res.ok && !body.error) return { body, headers: res.headers };
  const why = body.error?.error_user_msg ?? body.error?.message ?? body.message ?? `HTTP ${res.status}`;
  if (res.status === 401 || body.error?.code === 190) throw new PostError('signin', `${name}: ${why}`);
  throw new PostError(res.status >= 500 ? 'silent' : 'refused', `${name}: ${why}`);
}

/** Nothing is visible yet in the steps before the last one, so no answer there is simply a failure. */
const early = <T>(job: Promise<T>) => job.catch((e) => { throw e instanceof PostError && e.kind === 'silent' ? new PostError('refused', e.message) : e; });

const meta = <T>(name: string, path: string, token: string, form?: Record<string, string>) =>
  call<T>(name, META.graph() + path, { method: form ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}` }, ...(form ? { body: new URLSearchParams(form) } : {}) }).then((r) => r.body);
const photoUrl = (id: string) => `${apiBase()}/public/social-photo/${id}.jpg`;

async function toFacebook({ account: a, text, link, photos }: Ready): Promise<Posted> {
  const page = encodeURIComponent(a.externalId), out = (id: string) => ({ externalId: id, url: `https://www.facebook.com/${id}` });
  if (photos.length === 1) { const r = await meta<{ id: string; post_id?: string }>('Facebook', `/${page}/photos`, a.token, { url: photoUrl(photos[0].id), caption: text }); return out(r.post_id ?? r.id); }
  const media: Record<string, string> = {};
  for (const [i, p] of photos.entries()) media[`attached_media[${i}]`] = JSON.stringify({ media_fbid: (await early(meta<{ id: string }>('Facebook', `/${page}/photos`, a.token, { url: photoUrl(p.id), published: 'false' }))).id });
  return out((await meta<{ id: string }>('Facebook', `/${page}/feed`, a.token, { message: text, ...(link && !photos.length ? { link } : {}), ...media })).id);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function toInstagram({ account: a, text, photos }: Ready): Promise<Posted> {
  const path = `/${encodeURIComponent(a.externalId)}`;
  const make = async (form: Record<string, string>) => (await early(meta<{ id: string }>('Instagram', `${path}/media`, a.token, form))).id;
  let box: string;
  if (photos.length === 1) box = await make({ image_url: photoUrl(photos[0].id), caption: text });
  else {
    const children: string[] = [];
    for (const p of photos) children.push(await make({ image_url: photoUrl(p.id), is_carousel_item: 'true' }));
    box = await make({ media_type: 'CAROUSEL', children: children.join(','), caption: text });
  }
  // Instagram fetches the pictures itself, which takes a few seconds.
  for (let i = 0; ; i++) {
    const { status_code: s, status } = await early(meta<{ status_code?: string; status?: string }>('Instagram', `/${box}?fields=status_code,status`, a.token));
    if (s === 'FINISHED') break;
    if (s === 'ERROR' || s === 'EXPIRED' || i >= 10) throw new PostError('refused', `Instagram could not take the pictures${status ? `: ${status}` : ''}`);
    await wait(isDevMode() ? 200 : 4_000);
  }
  const { id } = await meta<{ id: string }>('Instagram', `${path}/media_publish`, a.token, { creation_id: box });
  const link = await meta<{ permalink?: string }>('Instagram', `/${id}?fields=permalink`, a.token).catch(() => null);
  return { externalId: id, url: link?.permalink ?? null };
}

const li = (token: string) => ({ Authorization: `Bearer ${token}`, 'LinkedIn-Version': LINKEDIN.version(), 'X-Restli-Protocol-Version': '2.0.0', 'Content-Type': 'application/json' });

async function toLinkedIn({ account: a, text, photos }: Ready): Promise<Posted> {
  const images: string[] = [];
  for (const p of photos) {
    const { body } = await early(call<{ value: { uploadUrl: string; image: string } }>('LinkedIn', `${LINKEDIN.api()}/rest/images?action=initializeUpload`, { method: 'POST', headers: li(a.token), body: JSON.stringify({ initializeUploadRequest: { owner: a.externalId } }) }));
    await early(call('LinkedIn', body.value.uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'image/jpeg' }, body: new Uint8Array(await storage.get(p.key)) }));
    images.push(body.value.image);
  }
  const content = images.length > 1 ? { multiImage: { images: images.map((id) => ({ id })) } } : images.length ? { media: { id: images[0] } } : undefined;
  const { headers } = await call('LinkedIn', `${LINKEDIN.api()}/rest/posts`, { method: 'POST', headers: li(a.token), body: JSON.stringify({ author: a.externalId, commentary: linkedInText(text), visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, ...(content ? { content } : {}), lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false }) });
  const id = headers.get('x-restli-id') ?? '';
  return { externalId: id, url: id ? `https://www.linkedin.com/feed/update/${encodeURIComponent(id)}` : null };
}

export const publish: Record<Network, (r: Ready) => Promise<Posted>> = { facebook: toFacebook, instagram: toInstagram, linkedin: toLinkedIn };

// ── Connecting ──

export interface Found { network: Network; externalId: string; name: string; token: string; expiresAt: Date | null }

/** The pages the person ticked, and the Instagram account of each. */
export async function metaAccounts(code: string): Promise<Found[]> {
  const app = { client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET! };
  const token = (q: Record<string, string>) => call<{ access_token: string }>('Facebook', `${META.graph()}/oauth/access_token?${new URLSearchParams({ ...app, ...q })}`, {}).then((r) => r.body.access_token);
  const long = await token({ grant_type: 'fb_exchange_token', fb_exchange_token: await token({ redirect_uri: connectCallback('facebook'), code }) });
  const { data } = await meta<{ data?: { id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } }[] }>('Facebook', '/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100', long);
  return (data ?? []).flatMap((p): Found[] => [
    { network: 'facebook', externalId: p.id, name: p.name.slice(0, 200), token: p.access_token, expiresAt: null },
    ...(p.instagram_business_account ? [{ network: 'instagram' as const, externalId: p.instagram_business_account.id, name: p.instagram_business_account.username ? `@${p.instagram_business_account.username}` : p.name.slice(0, 200), token: p.access_token, expiresAt: null }] : []),
  ]);
}

export async function linkedInAccounts(code: string): Promise<Found[]> {
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: connectCallback('linkedin'), client_id: process.env.LINKEDIN_CLIENT_ID!, client_secret: process.env.LINKEDIN_CLIENT_SECRET! });
  const { body: t } = await call<{ access_token: string; expires_in?: number }>('LinkedIn', `${LINKEDIN.auth()}/accessToken`, { method: 'POST', body: form });
  const base = { network: 'linkedin' as const, token: t.access_token, expiresAt: new Date(Date.now() + (t.expires_in ?? 5_184_000) * 1000) };
  const { body: me } = await call<{ sub: string; name?: string }>('LinkedIn', `${LINKEDIN.api()}/v2/userinfo`, { headers: { Authorization: `Bearer ${t.access_token}` } });
  const out: Found[] = [{ ...base, externalId: `urn:li:person:${me.sub}`, name: (me.name ?? 'LinkedIn').slice(0, 200) }];
  if (!LINKEDIN.pages()) return out;
  const { body: roles } = await call<{ elements?: { organization?: string }[] }>('LinkedIn', `${LINKEDIN.api()}/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED`, { headers: li(t.access_token) }).catch(() => ({ body: { elements: [] } }));
  for (const urn of (roles.elements ?? []).map((e) => e.organization).filter((x): x is string => /^urn:li:organization:\d+$/.test(x ?? '')).slice(0, 20)) {
    const org = await call<{ localizedName?: string }>('LinkedIn', `${LINKEDIN.api()}/rest/organizations/${urn.split(':').pop()}`, { headers: li(t.access_token) }).catch(() => null);
    out.push({ ...base, externalId: urn, name: (org?.body.localizedName ?? 'LinkedIn page').slice(0, 200) });
  }
  return out;
}
