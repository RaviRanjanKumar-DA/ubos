import { z } from 'zod';
import { LANGUAGE_CODES, LANGUAGES, SCREEN_LANGUAGES, type LanguageCode } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { controller } from '../http/router';

const Code = z.enum(LANGUAGE_CODES as [LanguageCode, ...LanguageCode[]]);

/** Languages (6.2): the list, a person's own screen language, and the organization's default. */
export class LanguageController {
  constructor(private db: DbService) {}

  list() {
    return { languages: LANGUAGE_CODES.map((code) => ({ code, ...LANGUAGES[code], screens: SCREEN_LANGUAGES.includes(code) })) };
  }

  /** Anyone signed in: their own screen language (null = the organization's default). */
  setMine(body: unknown) {
    const { language } = parse(z.object({ language: Code.nullable() }), body);
    return this.db.tenant(async (tx) => {
      const u = await tx.user.findUniqueOrThrow({ where: { id: auth().userId }, select: { language: true } });
      await tx.user.update({ where: { id: auth().userId }, data: { language } });
      await this.db.audit(tx, { entity: 'user', entityId: auth().userId, action: 'user.language_changed', oldValue: { language: u.language }, newValue: { language } });
      return { language };
    });
  }

  setOrg(body: unknown) {
    const { defaultLanguage } = parse(z.object({ defaultLanguage: Code }), body);
    return this.db.tenant(async (tx) => {
      const t = await this.db.platform.tenant.findUniqueOrThrow({ where: { id: tenantId() }, select: { defaultLanguage: true } });
      await this.db.platform.tenant.update({ where: { id: tenantId() }, data: { defaultLanguage } });
      await this.db.audit(tx, { entity: 'tenant', entityId: tenantId(), action: 'settings.language_changed', oldValue: { defaultLanguage: t.defaultLanguage }, newValue: { defaultLanguage } });
      return { defaultLanguage };
    });
  }
}

/** Routes of LanguageController (Express). */
export const LanguageRoutes = controller({ prefix: 'api/v1/languages', create: (get) => new LanguageController(get(DbService)) }, (r, c) => {
  r.get('', {}, () => c.list());
  r.patch('me', {}, (req) => c.setMine(req.body));
  r.patch('organization', { perm: 'org.workspace.manage', minScope: 'ORGANIZATION' }, (req) => c.setOrg(req.body));
});
