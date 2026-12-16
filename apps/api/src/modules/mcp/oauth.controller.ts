import { ForbiddenException, NotFoundException } from '../../http/exceptions';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LIVE_TENANT_STATUSES, MCP_SCOPES, parseScopes, validRedirectUri, type McpScope } from '@ubos/shared';
import { DbService } from '../../common/db.service';
import { auth, ctx, tenantId } from '../../common/context';
import { parse } from '../../common/errors';
import { rateLimit } from '../integration-runtime';
import { webBase } from '../connected/providers';
import { ACCESS_TTL_MS, clientName, CODE_TTL_MS, findClient, hashToken, issuer, newToken, pkceOk, REFRESH_TTL_MS, REQUEST_TTL_MS, kindOf, parseResource, resourceFor, type ResourceKind } from './oauth';
import { controller, param, query } from '../../http/router';

const LIVE: string[] = LIVE_TENANT_STATUSES;

/** https://<extension id>.chromiumapp.org/ (Chrome, Edge) or https://<id>.extensions.allizom.org/ (Firefox); EXTENSION_IDS limits the ids. */
export function extensionRedirectOk(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  const m = /^([a-p]{32})\.chromiumapp\.org$/.exec(u.hostname) ?? /^([0-9a-f]{40})\.extensions\.allizom\.org$/.exec(u.hostname);
  if (u.protocol !== 'https:' || !m || u.port || u.search) return false;
  const ids = (process.env.EXTENSION_IDS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return !ids.length || ids.includes(m[1]);
}

type OAuthErr = { error: string; error_description?: string };
const oauthError = (res: Response, status: number, error: string, description?: string) =>
  res.status(status).set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' }).json({ error, ...(description ? { error_description: description } : {}) } satisfies OAuthErr);

/** Plain error page for problems that must not be sent back to an unverified address. */
const errorPage = (res: Response, text: string) =>
  res.status(400).type('text/plain; charset=utf-8').set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).send(`UBOS could not start the sign-in: ${text}\nPlease close this window and try connecting again.`);

/**
 * OAuth 2.1 authorization server for AI assistants (6.8): metadata (RFC 8414), dynamic client registration (RFC 7591)
 * and client metadata URLs, authorization code + PKCE (S256 only), refresh tokens that rotate (reuse revokes the whole
 * connection), revocation (RFC 7009). Public clients only; tokens are opaque and stored as hashes; each token is bound
 * to one organization's MCP address (RFC 8707 resource).
 */
export class McpOAuthController {
  constructor(private db: DbService) {}

  metadata() {
    const i = issuer();
    return {
      issuer: i, authorization_endpoint: `${i}/oauth/authorize`, token_endpoint: `${i}/oauth/token`, registration_endpoint: `${i}/oauth/register`, revocation_endpoint: `${i}/oauth/revoke`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...Object.keys(MCP_SCOPES), 'offline_access'], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
      service_documentation: `${webBase()}/app/ai-connections`,
    };
  }

  async resourceMetadata(org: string) {
    const t = await this.db.app.tenant.findUnique({ where: { slug: org.toLowerCase() } });
    if (!t || !LIVE.includes(t.status)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return { resource: resourceFor(t.slug), authorization_servers: [issuer()], scopes_supported: Object.keys(MCP_SCOPES), bearer_methods_supported: ['header'], resource_name: `UBOS – ${t.name}`, resource_documentation: `${webBase()}/app/ai-connections` };
  }

  /** The browser extension's API of one organization (6.10): the extension reads this to find where to sign in. */
  async extResourceMetadata(org: string) {
    const t = /^[a-z0-9-]{2,60}$/i.test(org) ? await this.db.app.tenant.findUnique({ where: { slug: org.toLowerCase() } }) : null;
    if (!t || !LIVE.includes(t.status)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return { resource: resourceFor(t.slug, 'ext'), authorization_servers: [issuer()], scopes_supported: Object.keys(MCP_SCOPES), bearer_methods_supported: ['header'], resource_name: `UBOS – ${t.name}`, resource_documentation: `${webBase()}/app/extension` };
  }

  /** Dynamic client registration: public clients with safe redirect addresses only. */
  async register(body: Record<string, unknown>, ip: string, res: Response) {
    try { rateLimit(`oauth-register:${ip}`, 10); } catch { return oauthError(res, 429, 'slow_down', 'Too many registrations'); }
    const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : null;
    if (!uris || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === 'string' && validRedirectUri(u))) return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris must be https (or http on localhost) addresses');
    const method = body.token_endpoint_auth_method;
    if (method !== undefined && method !== 'none') return oauthError(res, 400, 'invalid_client_metadata', 'Only public clients (token_endpoint_auth_method "none") with PKCE are supported');
    const grants = Array.isArray(body.grant_types) ? body.grant_types : ['authorization_code', 'refresh_token'];
    if (!grants.every((g) => g === 'authorization_code' || g === 'refresh_token')) return oauthError(res, 400, 'invalid_client_metadata', 'Unsupported grant type');
    const clientId = `ubos_${randomUUID().replace(/-/g, '')}`;
    const name = clientName(body.client_name, 'AI assistant');
    await this.db.platform.oAuthClient.create({ data: { clientId, name, redirectUris: uris as string[], kind: 'dcr', uri: typeof body.client_uri === 'string' ? body.client_uri.slice(0, 300) : null, ip } });
    return res.status(201).set('Cache-Control', 'no-store').json({ client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris, grant_types: grants, response_types: ['code'], token_endpoint_auth_method: 'none' });
  }

  /** Checks the request, keeps it for 10 minutes and sends the person to the UBOS approval page. */
  async authorize(q: Record<string, string | undefined>, ip: string, res: Response) {
    try { rateLimit(`oauth-authorize:${ip}`, 30); } catch { return errorPage(res, 'too many attempts, wait a minute.'); }
    const client = q.client_id ? await findClient(this.db, q.client_id) : null;
    if (!client) return errorPage(res, 'this assistant is not registered with UBOS.');
    const redirect = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirect || !client.redirectUris.includes(redirect)) return errorPage(res, 'the return address does not match the assistant’s registration.');
    // From here on errors go back to the assistant's verified address.
    const back = (error: string, description: string) => {
      const u = new URL(redirect);
      u.searchParams.set('error', error); u.searchParams.set('error_description', description);
      if (q.state) u.searchParams.set('state', q.state);
      u.searchParams.set('iss', issuer());
      return res.redirect(302, u.toString());
    };
    if (q.response_type !== 'code') return back('unsupported_response_type', 'Only response_type=code is supported');
    if (!q.code_challenge || q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge)) return back('invalid_request', 'PKCE with S256 is required');
    // No scope asked: offer both; the person decides on the approval page (changes are a separate tick box).
    let scopes: McpScope[] | null = q.scope?.trim() ? parseScopes(q.scope) : ['ubos.read', 'ubos.write'];
    if (!scopes) return back('invalid_scope', 'Unknown scope');
    let slug: string | null = null;
    let kind: ResourceKind = 'mcp';
    if (q.resource) {
      const target = parseResource(q.resource);
      if (!target) return back('invalid_target', 'Unknown resource');
      slug = target.slug; kind = target.kind;
      // The extension saves leads and notes; what it may really do is still the person's own UBOS permissions.
      if (kind === 'ext') {
        scopes = ['ubos.read', 'ubos.write'];
        // Only a browser extension's own sign-in address: the browser hands the answer to that extension alone, so a
        // phishing link that names a website (or someone else's extension) can never collect the code.
        if (!extensionRedirectOk(redirect)) return back('invalid_request', 'The browser extension must use its chromiumapp.org or allizom.org return address');
      }
      const t = await this.db.app.tenant.findUnique({ where: { slug } });
      if (!t || !LIVE.includes(t.status)) return back('invalid_target', 'Unknown resource');
    }
    if ((q.state ?? '').length > 500) return back('invalid_request', 'state is too long');
    const r = await this.db.platform.oAuthRequest.create({ data: { clientId: client.clientId, redirectUri: redirect, state: q.state ?? null, codeChallenge: q.code_challenge, scopes, resource: slug ? resourceFor(slug, kind) : '', tenantSlug: slug ?? '', expiresAt: new Date(Date.now() + REQUEST_TTL_MS) } });
    await this.db.platform.oAuthClient.update({ where: { clientId: client.clientId }, data: { lastUsedAt: new Date() } });
    await this.db.platform.oAuthRequest.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 86_400_000) } } });
    return res.redirect(302, `${webBase()}/oauth/consent?request=${r.id}${slug ? `&org=${encodeURIComponent(slug)}` : ''}`);
  }

  async token(b: Record<string, string | undefined>, ip: string, res: Response) {
    try { rateLimit(`oauth-token:${ip}`, 60); } catch { return oauthError(res, 429, 'slow_down', 'Too many requests'); }
    const p = this.db.platform;
    if (b.grant_type === 'authorization_code') {
      if (!b.code || !b.code_verifier || !b.client_id) return oauthError(res, 400, 'invalid_request', 'code, code_verifier and client_id are required');
      const code = await p.oAuthCode.findUnique({ where: { codeHash: hashToken(b.code) } });
      if (!code) return oauthError(res, 400, 'invalid_grant', 'Unknown or expired code');
      if (code.usedAt) {
        // A code used twice may have been stolen: the connection made with it is cut off.
        if (code.grantId) await p.mcpGrant.updateMany({ where: { id: code.grantId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'code_reused' } });
        return oauthError(res, 400, 'invalid_grant', 'Code already used');
      }
      if (code.expiresAt < new Date() || code.clientId !== b.client_id || (b.redirect_uri ?? code.redirectUri) !== code.redirectUri || !pkceOk(b.code_verifier, code.codeChallenge)) return oauthError(res, 400, 'invalid_grant', 'The code does not match this request');
      if (b.resource && b.resource.replace(/\/$/, '').toLowerCase() !== code.resource.toLowerCase()) return oauthError(res, 400, 'invalid_target', 'The code was issued for another resource');
      const claimed = await p.oAuthCode.updateMany({ where: { id: code.id, usedAt: null }, data: { usedAt: new Date() } });
      if (!claimed.count) return oauthError(res, 400, 'invalid_grant', 'Code already used');
      if (!(await this.stillAllowed(code.tenantId, code.userId, kindOf(code.resource)))) return oauthError(res, 400, 'invalid_grant', 'Access is no longer allowed');
      const client = await p.oAuthClient.findUnique({ where: { clientId: code.clientId } });
      const access = newToken('ubos_at_'), refresh = newToken('ubos_rt_');
      const g = await p.mcpGrant.create({ data: { tenantId: code.tenantId, userId: code.userId, clientId: code.clientId, clientName: client?.name ?? 'AI assistant', scopes: code.scopes, resource: code.resource, accessHash: hashToken(access), accessExpiresAt: new Date(Date.now() + ACCESS_TTL_MS), refreshHash: hashToken(refresh), refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS), ip } });
      await p.oAuthCode.update({ where: { id: code.id }, data: { grantId: g.id } });
      return this.tokens(res, access, refresh, code.scopes);
    }
    if (b.grant_type === 'refresh_token') {
      if (!b.refresh_token || !b.client_id) return oauthError(res, 400, 'invalid_request', 'refresh_token and client_id are required');
      const h = hashToken(b.refresh_token);
      const g = await p.mcpGrant.findUnique({ where: { refreshHash: h } });
      if (!g) {
        // An old refresh token came back: someone kept a copy. The connection is cut off.
        await p.mcpGrant.updateMany({ where: { prevRefreshHash: h, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'refresh_reused' } });
        return oauthError(res, 400, 'invalid_grant', 'Unknown refresh token');
      }
      if (g.revokedAt || g.refreshExpiresAt < new Date() || g.clientId !== b.client_id) return oauthError(res, 400, 'invalid_grant', 'The connection was ended or has expired');
      if (b.resource && b.resource.replace(/\/$/, '').toLowerCase() !== g.resource.toLowerCase()) return oauthError(res, 400, 'invalid_target', 'Another resource');
      if (!(await this.stillAllowed(g.tenantId, g.userId, kindOf(g.resource)))) {
        await p.mcpGrant.update({ where: { id: g.id }, data: { revokedAt: new Date(), revokedReason: 'no_longer_allowed' } });
        return oauthError(res, 400, 'invalid_grant', 'Access is no longer allowed');
      }
      let scopes = g.scopes;
      if (b.scope) { const want = parseScopes(b.scope); if (!want || want.some((s) => !g.scopes.includes(s))) return oauthError(res, 400, 'invalid_scope', 'More access than was approved'); scopes = want; }
      const access = newToken('ubos_at_'), refresh = newToken('ubos_rt_');
      const done = await p.mcpGrant.updateMany({ where: { id: g.id, refreshHash: h }, data: { accessHash: hashToken(access), accessExpiresAt: new Date(Date.now() + ACCESS_TTL_MS), refreshHash: hashToken(refresh), prevRefreshHash: h, refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS), scopes } });
      if (!done.count) return oauthError(res, 400, 'invalid_grant', 'Unknown refresh token');
      return this.tokens(res, access, refresh, scopes);
    }
    return oauthError(res, 400, 'unsupported_grant_type', 'Use authorization_code or refresh_token');
  }

  /** RFC 7009: always 200; a matching token ends its connection. */
  async revoke(b: Record<string, string | undefined>, ip: string) {
    rateLimit(`oauth-revoke:${ip}`, 30);
    if (b.token && b.token.length < 200) {
      const h = hashToken(b.token);
      await this.db.platform.mcpGrant.updateMany({ where: { OR: [{ accessHash: h }, { refreshHash: h }], revokedAt: null, ...(b.client_id ? { clientId: b.client_id } : {}) }, data: { revokedAt: new Date(), revokedReason: 'revoked_by_client' } });
    }
    return {};
  }

  private tokens(res: Response, access: string, refresh: string, scopes: string[]) {
    return res.status(200).set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' }).json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_MS / 1000, refresh_token: refresh, scope: scopes.join(' ') });
  }

  private async stillAllowed(tenant: string, userId: string, kind: ResourceKind) {
    const p = this.db.platform;
    const [t, user, s] = await Promise.all([
      p.tenant.findUnique({ where: { id: tenant } }),
      p.user.findFirst({ where: { id: userId, tenantId: tenant, isActive: true }, select: { id: true } }),
      p.organizationSetting.findUnique({ where: { tenantId: tenant } }),
    ]);
    return !!t && LIVE.includes(t.status) && !!user && !!(kind === 'ext' ? s?.extensionEnabled : s?.mcpEnabled);
  }
}

/** Routes of McpOAuthController (Express). */
export const McpOAuthRoutes = controller({ prefix: '', create: (get) => new McpOAuthController(get(DbService)) }, (r, c) => {
  r.get('.well-known/oauth-authorization-server', { headers: { 'Cache-Control': 'public, max-age=3600' } }, () => c.metadata());
  r.get('.well-known/oauth-protected-resource/mcp/:org', { headers: { 'Cache-Control': 'public, max-age=3600' } }, (req) => c.resourceMetadata(param(req, 'org')));
  r.get('.well-known/oauth-protected-resource/ext/:org', { headers: { 'Cache-Control': 'public, max-age=3600' } }, (req) => c.extResourceMetadata(param(req, 'org')));
  r.post('oauth/register', { manual: true }, (req, res) => c.register(req.body, req.ip as string, res));
  r.get('oauth/authorize', { manual: true }, (req, res) => c.authorize(query(req), req.ip as string, res));
  r.post('oauth/token', { manual: true }, (req, res) => c.token(req.body, req.ip as string, res));
  r.post('oauth/revoke', { status: 200 }, (req) => c.revoke(req.body, req.ip as string));
});

const Approve = z.object({ scopes: z.array(z.enum(Object.keys(MCP_SCOPES) as [McpScope, ...McpScope[]])).min(1).optional() });

/** The approval page's API (signed-in person of the organization the assistant asked for). */
export class OAuthConsentController {
  constructor(private db: DbService) {}

  private async request(id: string) {
    const r = /^[0-9a-f-]{36}$/i.test(id) ? await this.db.platform.oAuthRequest.findUnique({ where: { id } }) : null;
    if (!r || r.usedAt || r.expiresAt < new Date()) throw new NotFoundException({ code: 'REQUEST_EXPIRED', message: 'This sign-in request has expired. Start connecting again from your assistant.' });
    const slug = ctx().tenant!.slug;
    if (r.tenantSlug && r.tenantSlug !== slug) throw new ForbiddenException({ code: 'WRONG_ORGANIZATION', message: `This assistant asked for the organization “${r.tenantSlug}”. Sign in to that organization to approve it.`, details: { org: r.tenantSlug } });
    return r;
  }

  async show(id: string) {
    const r = await this.request(id);
    const client = await this.db.platform.oAuthClient.findUnique({ where: { clientId: r.clientId } });
    const s = await this.db.tenant((tx) => tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } }));
    const kind = kindOf(r.resource);
    return {
      kind,
      client: { name: client?.name ?? (kind === 'ext' ? 'UBOS browser extension' : 'AI assistant'), site: new URL(r.redirectUri).host, verified: client?.kind === 'cimd' ? new URL(r.clientId).host : null },
      organization: ctx().tenant!.name, user: auth().name,
      scopes: r.scopes.map((sc) => ({ value: sc, label: MCP_SCOPES[sc as McpScope] ?? sc })),
      enabled: kind === 'ext' ? !!s?.extensionEnabled : !!s?.mcpEnabled, allowWrite: kind === 'ext' ? true : s?.mcpAllowWrite ?? true,
    };
  }

  async approve(id: string, body: unknown) {
    const input = parse(Approve, body ?? {});
    const r = await this.request(id);
    const s = await this.db.tenant((tx) => tx.organizationSetting.findUnique({ where: { tenantId: tenantId() } }));
    const kind = kindOf(r.resource);
    if (kind === 'ext' && !s?.extensionEnabled) throw new ForbiddenException({ code: 'EXTENSION_DISABLED', message: 'Your administrator has switched off the browser extension for this organization.' });
    if (kind === 'mcp' && !s?.mcpEnabled) throw new ForbiddenException({ code: 'MCP_DISABLED', message: 'Your administrator has not allowed AI assistants for this organization.' });
    let scopes = kind === 'ext' ? r.scopes : (input.scopes ?? r.scopes).filter((x) => r.scopes.includes(x));
    if (kind === 'mcp' && !s?.mcpAllowWrite) scopes = scopes.filter((x) => x !== 'ubos.write');
    if (!scopes.length) scopes = ['ubos.read'];
    if (scopes.includes('ubos.write') && !scopes.includes('ubos.read')) scopes.push('ubos.read');
    const claimed = await this.db.platform.oAuthRequest.updateMany({ where: { id, usedAt: null }, data: { usedAt: new Date() } });
    if (!claimed.count) throw new NotFoundException({ code: 'REQUEST_EXPIRED', message: 'This sign-in request was already used.' });
    const code = newToken('');
    const resource = resourceFor(ctx().tenant!.slug, kind);
    await this.db.tenant(async (tx) => {
      await tx.oAuthCode.create({ data: { tenantId: tenantId(), codeHash: hashToken(code), clientId: r.clientId, userId: auth().userId, redirectUri: r.redirectUri, codeChallenge: r.codeChallenge, scopes, resource, expiresAt: new Date(Date.now() + CODE_TTL_MS) } });
      await this.db.audit(tx, { entity: 'mcp_grant', entityId: r.clientId, action: kind === 'ext' ? 'extension.authorized' : 'mcp.authorized', newValue: { client: r.clientId, scopes, redirect: new URL(r.redirectUri).host } });
    });
    const u = new URL(r.redirectUri);
    u.searchParams.set('code', code);
    if (r.state) u.searchParams.set('state', r.state);
    u.searchParams.set('iss', issuer());
    return { redirect: u.toString() };
  }

  async deny(id: string) {
    const r = await this.request(id);
    await this.db.platform.oAuthRequest.update({ where: { id }, data: { usedAt: new Date() } });
    const u = new URL(r.redirectUri);
    u.searchParams.set('error', 'access_denied'); u.searchParams.set('error_description', 'The person declined');
    if (r.state) u.searchParams.set('state', r.state);
    u.searchParams.set('iss', issuer());
    return { redirect: u.toString() };
  }
}

/** Routes of OAuthConsentController (Express). */
export const OAuthConsentRoutes = controller({ prefix: 'api/v1/oauth', create: (get) => new OAuthConsentController(get(DbService)) }, (r, c) => {
  r.get('requests/:id', {}, (req) => c.show(param(req, 'id')));
  r.post('requests/:id/approve', { status: 200 }, (req) => c.approve(param(req, 'id'), req.body));
  r.post('requests/:id/deny', { status: 200 }, (req) => c.deny(param(req, 'id')));
});
