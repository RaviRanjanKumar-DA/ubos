import type { Request, Response } from 'express';
import { z } from 'zod';
import { jpegSize, NETWORKS, POST_IDEAS_SCHEMA, postProblem, readPostIdeas, SOCIAL, type Network, type PostProblem } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { encrypt, randomToken } from '../../auth/crypto';
import { tenantFeatures } from '../../common/auth-for';
import { auth, ctx, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { JwtService } from '../../auth/jwt';
import { rateLimit } from '../../common/rate-limit';
import { readBody } from '../../common/read-body';
import { storage } from '../../common/storage';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { StreamableFile } from '../../http/streamable';
import { AiService } from '../ai/ai.service';
import { startState } from '../connected/connected.controller';
import { connectCallback, META } from '../connected/providers';
import { LINKEDIN, linkedInAccounts, META_POSTING, metaAccounts } from './networks';

const WORK = { perm: 'marketing.manage' } as const, CONNECT = { perm: 'integrations.manage', minScope: 'ORGANIZATION' } as const;
const uuid = z.string().uuid(), day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Post = z.object({
  text: z.string().trim().max(SOCIAL.text).default(''), link: z.union([z.literal(''), z.string().trim().url().max(500).regex(/^https?:\/\//i, 'Enter a web link')]).default(''),
  photoIds: z.array(uuid).max(SOCIAL.photos).default([]), publishAt: z.coerce.date().nullable().default(null), now: z.boolean().default(false),
  targets: z.array(z.object({ network: z.enum(['facebook', 'instagram', 'linkedin']), accountId: uuid.nullable() }).strict()).min(1, 'Choose where to post').max(20),
}).strict();
const Range = z.object({ from: day, to: day });
const Idea = z.object({ about: z.string().trim().min(3, 'Say in a few words what the post is about').max(500), language: z.enum(['english', 'hindi', 'hinglish']).default('hinglish') }).strict();
const LANGUAGE = { english: 'simple English', hindi: 'simple Hindi in Devanagari', hinglish: 'Hindi written in English letters, mixed with everyday English words' };
const PROBLEM: Record<PostProblem, string> = {
  empty: 'Write something or add a photo', photo_needed: 'Instagram needs at least one photo', too_long: 'The text is too long', too_many_tags: 'Instagram takes at most 30 hashtags',
  too_many_photos: 'Too many photos', photo_shape: 'Instagram takes photos between 4:5 (tall) and 1.91:1 (wide)', photo_small: 'A photo is too small for Instagram (at least 320 pixels wide)',
};
const withTargets = { targets: { orderBy: { createdAt: 'asc' } } } satisfies Prisma.SocialPostInclude;

/** Post calendar for Instagram, Facebook and LinkedIn (8.26). */
export class SocialController {
  constructor(private db: DbService, private ai: AiService, private jwt: JwtService) {}

  private ws() {
    const w = auth().workspaceId;
    if (!w) throw new BadRequestException({ code: 'WORKSPACE_REQUIRED', message: 'Choose a business line first' });
    return w;
  }

  list(q: unknown) {
    const { from, to } = parse(Range, q), workspaceId = this.ws();
    return this.db.tenant(async (tx) => {
      const [accounts, posts, drafts, attention, ai, { features }] = await Promise.all([
        tx.socialAccount.findMany({ where: { workspaceId, status: { not: 'disconnected' } }, orderBy: [{ network: 'asc' }, { name: 'asc' }], select: { id: true, network: true, name: true, status: true, expiresAt: true, lastError: true } }),
        tx.socialPost.findMany({ where: { workspaceId, publishAt: { gte: new Date(`${from}T00:00:00+05:30`), lt: new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86_400_000) } }, orderBy: { publishAt: 'asc' }, take: 500, include: withTargets }),
        tx.socialPost.findMany({ where: { workspaceId, publishAt: null }, orderBy: { updatedAt: 'desc' }, take: 50, include: withTargets }),
        tx.socialPost.findMany({ where: { workspaceId, targets: { some: { state: { in: ['failed', 'unsure', 'todo'] } } } }, orderBy: { publishAt: 'desc' }, take: 20, include: withTargets }),
        tx.aiSetting.findFirst({ select: { isEnabled: true, apiKeyEnc: true } }), tenantFeatures(tx),
      ]);
      return { accounts, posts, drafts, attention, ready: { meta: META.configured(), linkedin: LINKEDIN.configured() }, canConnect: auth().permissions[CONNECT.perm] === 'ORGANIZATION', aiOn: features.has('module.ai') && !!(ai?.isEnabled && ai.apiKeyEnc) };
    });
  }

  private async find(tx: Tx, id: string) {
    const p = uuid.safeParse(id).success ? await tx.socialPost.findFirst({ where: { id, workspaceId: this.ws() }, include: withTargets }) : null;
    if (!p) throw new NotFoundException({ code: 'POST_NOT_FOUND', message: 'Post not found' });
    return p;
  }
  one(id: string) { return this.db.tenant((tx) => this.find(tx, id)); }

  /** Writes a post. A draft may be unfinished; what gets a time must fit every network it goes to. */
  save(id: string | null, body: unknown) {
    const input = parse(Post, body), workspaceId = this.ws(), publishAt = input.now ? new Date() : input.publishAt;
    if (publishAt && !input.now && publishAt.getTime() < Date.now() - 60_000) throw new BadRequestException({ code: 'PAST', message: 'Choose a time that is still to come' });
    if (publishAt && publishAt.getTime() > Date.now() + 366 * 86_400_000) throw new BadRequestException({ code: 'TOO_FAR', message: 'Choose a time within a year' });
    return this.db.tenant(async (tx) => {
      const photos = await tx.socialPhoto.findMany({ where: { id: { in: input.photoIds }, workspaceId } });
      if (photos.length !== new Set(input.photoIds).size) throw new BadRequestException({ code: 'PHOTO_NOT_FOUND', message: 'A photo is missing. Add it again.' });
      const ids = input.targets.map((t) => t.accountId).filter((x): x is string => !!x), accounts = await tx.socialAccount.findMany({ where: { id: { in: ids }, workspaceId, status: 'active' } });
      const targets = new Map(input.targets.map((t) => [`${t.network}:${t.accountId ?? ''}`, t]));
      for (const t of targets.values()) if (t.accountId && accounts.find((a) => a.id === t.accountId)?.network !== t.network) throw new BadRequestException({ code: 'ACCOUNT_NOT_FOUND', message: 'An account is not connected any more. Choose again.' });
      if (publishAt) for (const network of new Set(input.targets.map((t) => t.network))) {
        const why = postProblem(network, { text: input.text, link: input.link, photos: input.photoIds.map((p) => photos.find((x) => x.id === p)!) });
        if (why) throw new BadRequestException({ code: 'DOES_NOT_FIT', message: `${NETWORKS[network].label}: ${PROBLEM[why]}` });
      }
      const data = { text: input.text, link: input.link || null, photoIds: input.photoIds, publishAt, updatedById: auth().userId };
      const create = [...targets.values()].map((t) => ({ tenantId: tenantId(), network: t.network, accountId: t.accountId }));
      if (id) {
        await this.lock(tx, id);
        await tx.socialPostTarget.deleteMany({ where: { postId: id } });
        await tx.socialPost.update({ where: { id }, data: { ...data, targets: { create } } });
      } else id = (await tx.socialPost.create({ data: { ...data, tenantId: tenantId(), workspaceId, createdById: auth().userId, targets: { create } } })).id;
      await this.db.audit(tx, { workspaceId, entity: 'social_post', entityId: id, action: publishAt ? 'social_post.planned' : 'social_post.draft_saved', newValue: { publishAt, targets: [...targets.values()].map((t) => t.network) } });
      return this.find(tx, id);
    });
  }

  /** Changing or deleting is over once a network has the post, or may have it. */
  private async lock(tx: Tx, id: string) {
    await this.find(tx, id);
    const rows = await tx.$queryRaw<{ state: string }[]>`SELECT state FROM "SocialPostTarget" WHERE "postId" = ${id} FOR UPDATE`;
    if (rows.some((r) => ['sending', 'posted', 'unsure'].includes(r.state))) throw new ConflictException({ code: 'ALREADY_OUT', message: 'This post is already out on a network. Make a copy instead.' });
  }

  remove(id: string) {
    return this.db.tenant(async (tx) => {
      await this.lock(tx, id);
      await tx.socialPost.delete({ where: { id } });
      await this.db.audit(tx, { workspaceId: this.ws(), entity: 'social_post', entityId: id, action: 'social_post.deleted' });
      return { ok: true };
    });
  }

  /** One network of a post: try again, or say what a person saw or did. */
  target(id: string, body: unknown) {
    const { act, url } = parse(z.object({ act: z.enum(['again', 'posted', 'not_there']), url: z.union([z.literal(''), z.string().trim().url().max(500).regex(/^https:\/\//i)]).default('') }).strict(), body);
    return this.db.tenant(async (tx) => {
      const t = uuid.safeParse(id).success ? await tx.socialPostTarget.findFirst({ where: { id, post: { workspaceId: this.ws() } } }) : null;
      if (!t) throw new NotFoundException({ code: 'POST_NOT_FOUND', message: 'Post not found' });
      const from = act === 'again' ? ['failed'] : act === 'posted' ? ['todo', 'unsure', 'failed'] : ['unsure'];
      const data = act === 'posted' ? { state: 'posted', postedAt: new Date(), postedById: auth().userId, url: url || null, error: null } : act === 'again' ? { state: 'waiting', error: null } : { state: 'failed', error: 'It was not on the network' };
      if (!(await tx.socialPostTarget.updateMany({ where: { id, state: { in: from } }, data })).count) throw new ConflictException({ code: 'CHANGED', message: 'This has changed in the meantime. Look again.' });
      // "Again" means now: the old time may be long past.
      if (act === 'again') await tx.socialPost.update({ where: { id: t.postId }, data: { publishAt: new Date(), updatedById: auth().userId } });
      await this.db.audit(tx, { workspaceId: this.ws(), entity: 'social_post', entityId: t.postId, action: `social_post.${act === 'posted' ? 'marked_posted' : act}`, newValue: { network: t.network } });
      return { ok: true };
    });
  }

  /** JPEG only, because Instagram takes nothing else; the browser turns other pictures into one. */
  async photo(req: Request) {
    rateLimit(`social-photo:${tenantId()}`, 60);
    const workspaceId = this.ws(), data = await readBody(req, SOCIAL.photoBytes), size = jpegSize(data);
    if (!size) throw new BadRequestException({ code: 'NOT_A_PICTURE', message: 'Choose a picture' });
    await this.sweep();
    const key = `${tenantId()}/social/${randomToken(12).replace(/[^A-Za-z0-9]/g, 'x')}`;
    await storage.put(key, data);
    try { const p = await this.db.tenant((tx) => tx.socialPhoto.create({ data: { tenantId: tenantId(), workspaceId, key, ...size, bytes: data.length } })); return { id: p.id, ...size }; } catch (e) { await storage.remove(key); throw e; }
  }

  /** Frees pictures that no post uses, two days after they were added. */
  private async sweep() {
    const gone = await this.db.tenant(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; key: string }[]>`SELECT p.id, p.key FROM "SocialPhoto" p WHERE p."createdAt" < now() - interval '2 days' AND NOT EXISTS (SELECT 1 FROM "SocialPost" s WHERE p.id = ANY(s."photoIds")) LIMIT 20`;
      if (rows.length) await tx.socialPhoto.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
      return rows;
    });
    for (const g of gone) await storage.remove(g.key);
  }

  photos(q: unknown) {
    const { ids } = parse(z.object({ ids: z.string().max(400) }), q);
    return this.db.tenant((tx) => tx.socialPhoto.findMany({ where: { id: { in: ids.split(',').slice(0, SOCIAL.photos) }, workspaceId: this.ws() }, select: { id: true, width: true, height: true } }));
  }

  async ideas(body: unknown) {
    rateLimit(`social-ai:${tenantId()}`, 10);
    const input = parse(Idea, body);
    const kit = await this.db.tenant((tx) => tx.brandKit.findUnique({ where: { tenantId: tenantId() }, select: { name: true, about: true } }));
    const r = await this.ai.json('social_posts', POST_IDEAS_SCHEMA,
      `You write social media posts for a small Indian business. Write 3 different posts in ${LANGUAGE[input.language]}, each at most 80 words, friendly and concrete, ending with 3 to 6 fitting hashtags. Use only facts that are given: never invent prices, offers, results, reviews or numbers. In "photo" say in one short sentence which photo would fit.`,
      `Business: ${kit?.name ?? ctx().tenant!.name}${kit?.about ? `\nWhat it does: ${kit.about}` : ''}\nThe post is about: ${input.about}`);
    return { ideas: readPostIdeas(r) };
  }

  // ── Accounts ──
  async connect(network: string, res: Response) {
    const workspaceId = this.ws(), linkedin = network === 'linkedin';
    if (!linkedin && network !== 'meta') throw new NotFoundException({ code: 'UNKNOWN_PROVIDER', message: 'Unknown provider' });
    if (!(linkedin ? LINKEDIN : META).configured()) throw new BadRequestException({ code: 'PROVIDER_NOT_CONFIGURED', message: 'This connection has not been set up on the server yet' });
    const provider = linkedin ? 'linkedin' : 'facebook', state = await startState(this.jwt, res, provider, null, { posting: workspaceId });
    const url = new URL(linkedin ? `${LINKEDIN.auth()}/authorization` : META.dialog());
    url.search = new URLSearchParams({ client_id: (linkedin ? process.env.LINKEDIN_CLIENT_ID : process.env.META_APP_ID)!, redirect_uri: connectCallback(provider), response_type: 'code', scope: linkedin ? LINKEDIN.scope() : META_POSTING, state }).toString();
    return { url: url.toString() };
  }

  disconnect(id: string) {
    return this.db.tenant(async (tx) => {
      const a = uuid.safeParse(id).success ? await tx.socialAccount.findFirst({ where: { id, workspaceId: this.ws() } }) : null;
      if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Account not found' });
      await tx.socialAccount.update({ where: { id }, data: { status: 'disconnected', tokenEncrypted: null } });
      await this.db.audit(tx, { workspaceId: a.workspaceId, entity: 'social_account', entityId: id, action: 'social_account.disconnected', newValue: { network: a.network, name: a.name } });
      return { ok: true };
    });
  }
}

/** The end of a sign-in at Facebook or LinkedIn (called by the connect callback, as the person who started it). */
export async function connectSocial(db: DbService, provider: string, code: string, workspaceId: string): Promise<string> {
  if (!auth().accessibleWorkspaceIds.includes(workspaceId) || auth().permissions[CONNECT.perm] !== 'ORGANIZATION') return 'FAILED';
  const found = await (provider === 'linkedin' ? linkedInAccounts(code) : metaAccounts(code));
  if (!found.length) return 'NO_PAGES';
  await db.tenant(async (tx) => {
    for (const f of found) {
      const key = { tenantId_network_externalId: { tenantId: tenantId(), network: f.network, externalId: f.externalId } }, before = await tx.socialAccount.findUnique({ where: key });
      const data = { name: f.name, tokenEncrypted: encrypt(f.token), expiresAt: f.expiresAt, warnedAt: null, status: 'active', lastError: null, connectedById: auth().userId };
      // An account that another business line still uses stays there; only its sign-in is renewed.
      await tx.socialAccount.upsert({ where: key, create: { tenantId: tenantId(), workspaceId, network: f.network, externalId: f.externalId, ...data }, update: { ...data, ...(before?.status === 'disconnected' ? { workspaceId } : {}) } });
    }
    await db.audit(tx, { workspaceId, entity: 'social_account', entityId: provider, action: 'social_account.connected', newValue: { accounts: found.map((f) => `${f.network}: ${f.name}`) } });
  });
  return 'SOCIAL_OK';
}

export class SocialPhotoController {
  constructor(private db: DbService) {}
  /** Instagram and Facebook fetch pictures from here. The id cannot be guessed, and only JPEG pictures are kept here. */
  async photo(file: string, res: Response) {
    const id = file.replace(/\.jpg$/, ''), p = uuid.safeParse(id).success ? await this.db.platform.socialPhoto.findUnique({ where: { id } }) : null;
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(await storage.get(p.key), { type: 'image/jpeg' });
  }
}
export const SocialPhotoRoutes = controller({ prefix: 'public', create: (get) => new SocialPhotoController(get(DbService)) }, (r, c) => { r.get('social-photo/:file', {}, (req, res) => c.photo(param(req, 'file'), res)); });

/** Routes of SocialController (Express). */
export const SocialRoutes = controller({ prefix: 'api/v1/social', feature: 'svc.social', create: (get) => new SocialController(get(DbService), get(AiService), get(JwtService)) }, (r, c) => {
  r.get('', WORK, (req) => c.list(query(req)));
  r.get('photos', WORK, (req) => c.photos(query(req)));
  r.post('photos', WORK, (req) => c.photo(req));
  r.post('ideas', WORK, (req) => c.ideas(req.body));
  r.post('posts', WORK, (req) => c.save(null, req.body));
  r.get('posts/:id', WORK, (req) => c.one(param(req, 'id')));
  r.put('posts/:id', WORK, (req) => c.save(param(req, 'id'), req.body));
  r.delete('posts/:id', WORK, (req) => c.remove(param(req, 'id')));
  r.post('targets/:id', WORK, (req) => c.target(param(req, 'id'), req.body));
  r.post('connect/:network', CONNECT, (req, res) => c.connect(param(req, 'network'), res));
  r.post('accounts/:id/disconnect', CONNECT, (req) => c.disconnect(param(req, 'id')));
});
