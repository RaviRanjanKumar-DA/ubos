import { BadRequestException } from './exceptions';
import express, { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { ConsolePermission, DataScope, FeatureKey, PermissionKey } from '@ubos/shared';
import { expressErrorHandler } from './errors';
import { handle } from './handle';

/** Something that can check a request before the handler runs (throws to refuse). */
export interface RequestGuard { check(req: Request, rules: RouteRules): Promise<unknown> | unknown }
/** Platform Console: what a route needs. 'self' = a person's own account; a list = any one of them. */
export type ConsoleNeed = 'self' | ConsolePermission | readonly ConsolePermission[];
export type GuardClass = abstract new (...args: never[]) => RequestGuard;
/** Resolves a shared service (database, sessions, mailers…) by its class. */
export type Resolve = <T>(cls: abstract new (...args: never[]) => T) => T;

/** Access rules for a route; a route's own rules override its controller's. */
export interface RouteRules {
  /** No login needed (still tenant-scoped under /api/v1). */
  public?: boolean;
  /** Permission needed in the current workspace / organization view, optionally at a minimum data scope. */
  perm?: PermissionKey;
  minScope?: DataScope;
  /** Module that must be in the organization's plan. */
  feature?: FeatureKey;
  /** Platform Console permission (PlatformGuard). A console route that names none opens for owners and administrators only. */
  console?: ConsoleNeed;
  /** Extra guards, run after the login check (e.g. PlatformGuard). */
  guards?: GuardClass[];
}

export interface RouteOptions extends RouteRules {
  /** Reply status (default 201 for POST, 200 otherwise). */
  status?: number;
  /** Response headers set on the reply. */
  headers?: Record<string, string>;
  /** The handler writes the reply itself through `res`. */
  manual?: boolean;
  /** The handler returns an EventStream: server-sent events until the browser disconnects. */
  sse?: boolean;
}

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete' | 'all';
export type RouteHandler = (req: Request, res: Response) => unknown;
/** Server-sent events: called with a send function, returns the clean-up to run when the browser disconnects. */
export type EventStream = (send: (m: { type?: string; data: unknown }) => void) => () => void;
interface RouteDef { method: Method; path: string; opts: RouteOptions; handler: RouteHandler }

export interface RouteBuilder {
  get(path: string, opts: RouteOptions, handler: RouteHandler): void;
  post(path: string, opts: RouteOptions, handler: RouteHandler): void;
  put(path: string, opts: RouteOptions, handler: RouteHandler): void;
  patch(path: string, opts: RouteOptions, handler: RouteHandler): void;
  delete(path: string, opts: RouteOptions, handler: RouteHandler): void;
  all(path: string, opts: RouteOptions, handler: RouteHandler): void;
}

/** A group of routes sharing a path prefix, access rules and one handler object. */
export interface ControllerRoutes<T = unknown> {
  prefix: string;
  rules: RouteRules;
  create: (get: Resolve) => T;
  define: (r: RouteBuilder, c: T) => void;
}

export function controller<T>(
  def: RouteRules & { prefix: string; create: (get: Resolve) => T },
  define: (r: RouteBuilder, c: T) => void,
): ControllerRoutes<T> {
  const { prefix, create, ...rules } = def;
  return { prefix, rules, create, define } as ControllerRoutes<T>;
}

/** Layers every route passes before its own guards: tenant resolution (/api/v1 only) and the login/permission check. */
export interface RouteLayers {
  tenant: RequestHandler;
  authorize: (req: Request, rules: RouteRules) => Promise<unknown>;
}

export const joinPath = (prefix: string, path: string) =>
  '/' + [prefix, path].map((s) => s.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Path or query value that must be a UUID (400 otherwise, before the handler touches the database). */
export function uuid(v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new BadRequestException('Validation failed (uuid is expected)');
  return v;
}

/** Builds an Express router from controllers, in order (earlier routes win, as before). */
export function buildRouter(groups: ControllerRoutes[], get: Resolve, layers: RouteLayers): Router {
  const router = Router({ caseSensitive: true });
  router.use(bodyParsers());
  for (const g of groups) {
    const c = g.create(get);
    const defs: RouteDef[] = [];
    const add = (method: Method) => (path: string, opts: RouteOptions, handler: RouteHandler) => { defs.push({ method, path, opts, handler }); };
    g.define({ get: add('get'), post: add('post'), put: add('put'), patch: add('patch'), delete: add('delete'), all: add('all') }, c);
    for (const d of defs) {
      const full = joinPath(g.prefix, d.path);
      const rules: RouteRules = { ...g.rules, ...pick(d.opts) };
      const chain: RequestHandler[] = [];
      if (full.startsWith('/api/v1/')) chain.push(layers.tenant);
      chain.push(wrap((req) => layers.authorize(req, rules)));
      for (const G of rules.guards ?? []) {
        const guard = get(G);
        chain.push(wrap((req) => guard.check(req, rules)));
      }
      chain.push(d.opts.sse ? sse(d.handler) : reply(d));
      router[d.method](full, ...chain);
    }
  }
  router.use(expressErrorHandler);
  return router;
}

/**
 * JSON and form bodies (100 kB default limit), keeping the exact bytes in req.rawBody for webhook signature checks.
 * A body already read (beacons) is left alone.
 */
export function bodyParsers(): RequestHandler[] {
  const verify = (req: Request, _res: Response, buf: Buffer) => { if (Buffer.isBuffer(buf)) (req as Request & { rawBody?: Buffer }).rawBody = buf; };
  return [express.json({ verify }), express.urlencoded({ extended: true, verify })];
}

function pick(o: RouteOptions): RouteRules {
  const r: RouteRules = {};
  if (o.public !== undefined) r.public = o.public;
  if (o.perm !== undefined) r.perm = o.perm;
  if (o.minScope !== undefined) r.minScope = o.minScope;
  if (o.feature !== undefined) r.feature = o.feature;
  if (o.console !== undefined) r.console = o.console;
  if (o.guards !== undefined) r.guards = o.guards;
  return r;
}

function wrap(fn: (req: Request) => unknown): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => { Promise.resolve().then(() => fn(req)).then(() => next(), next); };
}

function reply(d: RouteDef): RequestHandler {
  if (d.opts.manual) {
    return (req, res, next) => { Promise.resolve().then(() => d.handler(req, res)).catch(next); };
  }
  const status = d.opts.status ?? (d.method === 'post' ? 201 : 200);
  const headers = d.opts.headers;
  return handle(d.handler, { status, headers });
}

/** Server-sent events: each { type, data } becomes "event:" + "data:" lines; ends when the browser disconnects. */
function sse(handler: RouteHandler): RequestHandler {
  return (req, res, next) => {
    Promise.resolve().then(() => handler(req, res) as EventStream).then((stream) => {
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate, max-age=0, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      req.socket.setTimeout(0);
      req.socket.setNoDelay(true);
      req.socket.setKeepAlive(true);
      res.write('\n');
      let id = 1;
      const stop = stream((m) => {
        const data = typeof m.data === 'object' ? JSON.stringify(m.data) : String(m.data);
        res.write(`${m.type ? `event: ${m.type}\n` : ''}id: ${id++}\n${data.split(/\r?\n/).map((l) => `data: ${l}\n`).join('')}\n`);
      });
      req.on('close', stop);
    }).catch(next);
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- request values are untyped until a handler validates them (zod) */
/** A query value (or the whole query object). Untyped on purpose: handlers validate input themselves. */
export function query(req: Request, name?: string): any {
  return name === undefined ? req.query : req.query[name];
}
/** A request header (lower-cased name), or all headers. */
export function header(req: Request, name?: string): any {
  return name === undefined ? req.headers : req.headers[name.toLowerCase()];
}
/** A path parameter (a `*name` wildcard gives its segments as an array). */
export function param(req: Request, name: string): any {
  return req.params[name];
}
