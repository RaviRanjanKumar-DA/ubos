import { Body, Controller, Get, Patch } from '@nestjs/common';
import { z } from 'zod';
import { LANGUAGE_CODES, LANGUAGES, SCREEN_LANGUAGES, type LanguageCode } from '@ubos/shared';
import { DbService } from '../common/db.service';
import { RequirePermission } from '../common/auth.guard';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';

const Code = z.enum(LANGUAGE_CODES as [LanguageCode, ...LanguageCode[]]);

/** Languages (6.2): the list, a person's own screen language, and the organization's default. */
@Controller('api/v1/languages')
export class LanguageController {
  constructor(private db: DbService) {}

  @Get()
  list() {
    return { languages: LANGUAGE_CODES.map((code) => ({ code, ...LANGUAGES[code], screens: SCREEN_LANGUAGES.includes(code) })) };
  }

  /** Anyone signed in: their own screen language (null = the organization's default). */
  @Patch('me')
  setMine(@Body() body: unknown) {
    const { language } = parse(z.object({ language: Code.nullable() }), body);
    return this.db.tenant(async (tx) => {
      const u = await tx.user.findUniqueOrThrow({ where: { id: auth().userId }, select: { language: true } });
      await tx.user.update({ where: { id: auth().userId }, data: { language } });
      await this.db.audit(tx, { entity: 'user', entityId: auth().userId, action: 'user.language_changed', oldValue: { language: u.language }, newValue: { language } });
      return { language };
    });
  }

  @Patch('organization')
  @RequirePermission('org.workspace.manage', 'ORGANIZATION')
  setOrg(@Body() body: unknown) {
    const { defaultLanguage } = parse(z.object({ defaultLanguage: Code }), body);
    return this.db.tenant(async (tx) => {
      const t = await this.db.platform.tenant.findUniqueOrThrow({ where: { id: tenantId() }, select: { defaultLanguage: true } });
      await this.db.platform.tenant.update({ where: { id: tenantId() }, data: { defaultLanguage } });
      await this.db.audit(tx, { entity: 'tenant', entityId: tenantId(), action: 'settings.language_changed', oldValue: { defaultLanguage: t.defaultLanguage }, newValue: { defaultLanguage } });
      return { defaultLanguage };
    });
  }
}
