import { z } from 'zod';
import { applySetup, planSetup, type Tx } from '@ubos/database';
import { BUSINESS_PACKS, PACK_PART_KEYS, cleanHidden, packByKey } from '@ubos/shared';
import { NotFoundException } from '../http/exceptions';
import { DbService } from '../common/db.service';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { controller, param } from '../http/router';
import { orgLanguage } from './workspaces.controller';

const Language = z.enum(['en', 'hi']);
const Add = z.object({ parts: z.array(z.enum(PACK_PART_KEYS)).min(1, 'Choose at least one part').max(PACK_PART_KEYS.length), language: Language }).strict();
const Menu = z.object({ hidden: z.array(z.string().max(80)).max(200) }).strict();

/** Ready setup by business type (8.10): see what it would add to a business line, add the parts you want, and the shorter menu. */
export class ReadySetupController {
  constructor(private db: DbService) {}

  async list() {
    return { language: await orgLanguage(this.db), types: BUSINESS_PACKS.map((p) => ({ key: p.key, label: p.label, example: p.example })) };
  }

  /** What would be added. Nothing is written. */
  async preview(ws: string, key: string, language: unknown) {
    const p = this.pack(key), lang = language === undefined ? await orgLanguage(this.db) : parse(Language, language);
    return this.db.tenant(async (tx) => { await this.line(tx, ws); return planSetup(tx, { tenantId: tenantId(), workspaceId: ws }, p, lang); });
  }

  add(ws: string, key: string, body: unknown) {
    const p = this.pack(key), { parts, language } = parse(Add, body);
    return this.db.tenant(async (tx) => {
      // One at a time for a business line, so that two clicks do not add everything twice.
      await tx.$queryRaw`SELECT 1 FROM "Workspace" WHERE "id" = ${ws} FOR UPDATE`;
      await this.line(tx, ws);
      const added = await applySetup(tx, { tenantId: tenantId(), workspaceId: ws, userId: auth().userId }, p, language, parts);
      await this.db.audit(tx, { workspaceId: ws, entity: 'workspace', entityId: ws, action: 'workspace.ready_setup_added', newValue: { type: p.key, language, parts, added: Object.fromEntries(parts.map((k) => [k, added[k]])) } });
      return added;
    });
  }

  saveMenu(ws: string, body: unknown) {
    const menuHidden = cleanHidden(parse(Menu, body).hidden);
    return this.db.tenant(async (tx) => {
      const old = await this.line(tx, ws);
      await tx.workspace.update({ where: { id: ws }, data: { menuHidden } });
      await this.db.audit(tx, { workspaceId: ws, entity: 'workspace', entityId: ws, action: 'workspace.menu_changed', oldValue: { hidden: old.menuHidden }, newValue: { hidden: menuHidden } });
      return { menuHidden };
    });
  }

  private pack(key: string) {
    const p = packByKey(key);
    if (!p) throw new NotFoundException({ code: 'UNKNOWN_TYPE', message: 'Unknown business type' });
    return p;
  }
  private async line(tx: Tx, id: string) {
    const ws = z.string().uuid().safeParse(id).success ? await tx.workspace.findUnique({ where: { id }, select: { menuHidden: true, isArchived: true } }) : null;
    if (!ws || ws.isArchived) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Business line not found' });
    return ws;
  }
}

/** Routes of ReadySetupController (Express). Organization admins only: some parts (emails) are shared by every business line. */
export const ReadySetupRoutes = controller({ prefix: 'api/v1/ready-setups', create: (get) => new ReadySetupController(get(DbService)) }, (r, c) => {
  const admin = { perm: 'org.workspace.manage', minScope: 'ORGANIZATION' } as const;
  r.get('', admin, () => c.list());
  r.put(':ws/menu', admin, (req) => c.saveMenu(param(req, 'ws'), req.body));
  r.get(':ws/:key', admin, (req) => c.preview(param(req, 'ws'), param(req, 'key'), req.query.language));
  r.post(':ws/:key', { ...admin, status: 200 }, (req) => c.add(param(req, 'ws'), param(req, 'key'), req.body));
});
