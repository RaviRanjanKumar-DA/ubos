import { z } from 'zod';
import { appendAudit } from '@ubos/database';
import { BadRequestException } from '../http/exceptions';
import { controller } from '../http/router';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { parse } from '../common/errors';
import { isDevMode } from '../common/env';
import { decrypt, encrypt } from '../auth/crypto';
import { googleToken, type ServiceAccount } from '../modules/calling/push';
import { PlatformGuard } from './console-guard';

/** The phone app's package name (apps/android), as it must be registered in Firebase. */
const APP_PACKAGE = 'app.ubos.mobile';
const Body = z.object({
  appConfig: z.string().trim().max(20_000).optional(), // google-services.json
  serviceAccount: z.string().trim().max(20_000).optional(), // service account key (JSON)
  isActive: z.boolean(),
  apiBase: z.string().trim().url().max(200).optional(), // local test stand-in: development only
});
const AppConfig = z.object({
  project_info: z.object({ project_id: z.string().min(1).max(100), project_number: z.string().regex(/^\d{1,30}$/) }),
  client: z.array(z.object({
    client_info: z.object({ mobilesdk_app_id: z.string().min(1).max(200), android_client_info: z.object({ package_name: z.string() }).optional() }),
    api_key: z.array(z.object({ current_key: z.string().min(1).max(200) })).min(1),
  })),
});
const Key = z.object({ type: z.literal('service_account'), project_id: z.string(), client_email: z.string().email(), private_key: z.string().includes('PRIVATE KEY') });

function readFile<T>(schema: z.ZodType<T>, text: string, name: string): T {
  let json: unknown;
  try { json = JSON.parse(text); } catch { json = null; }
  const r = schema.safeParse(json);
  if (!r.success) throw new BadRequestException({ code: 'WRONG_FILE', message: `This is not ${name}. Open the file from Firebase and paste all of its text.` });
  return r.data;
}

/** Owner panel: the Firebase project that wakes the phone app for new leads, messages and calls to dial. */
export class PushAccountController {
  constructor(private db: DbService) {}

  /** The account (its private key is never returned) and how many phones it reaches. */
  async account() {
    const p = this.db.platform;
    const [a, phones, ready] = await Promise.all([
      p.platformPushAccount.findUnique({ where: { id: 'default' } }),
      p.device.count({ where: { revokedAt: null, platform: 'android' } }),
      p.device.count({ where: { revokedAt: null, platform: 'android', pushToken: { not: null } } }),
    ]);
    return { configured: !!a, isActive: a?.isActive ?? false, projectId: a?.projectId ?? null, lastSentAt: a?.lastSentAt ?? null, lastError: a?.lastError ?? null, lastErrorAt: a?.lastErrorAt ?? null, phones, phonesReady: ready };
  }

  async save(body: unknown) {
    const input = parse(Body, body);
    if (input.apiBase && !isDevMode()) throw new BadRequestException({ code: 'API_BASE_DEV_ONLY', message: 'A custom Firebase address is only for local testing' });
    const old = await this.db.platform.platformPushAccount.findUnique({ where: { id: 'default' } });
    if (!old && (!input.appConfig || !input.serviceAccount)) throw new BadRequestException({ code: 'FILES_NEEDED', message: 'Paste both files: google-services.json and the service account key' });

    let app: { projectId: string; senderId: string; appId: string; apiKey: string } | null = null;
    if (input.appConfig) {
      const f = readFile(AppConfig, input.appConfig, 'google-services.json');
      const client = f.client.find((c) => c.client_info.android_client_info?.package_name === APP_PACKAGE);
      if (!client) throw new BadRequestException({ code: 'WRONG_APP', message: `Add an Android app with the package name ${APP_PACKAGE} in Firebase, then paste its google-services.json` });
      app = { projectId: f.project_info.project_id, senderId: f.project_info.project_number, appId: client.client_info.mobilesdk_app_id, apiKey: client.api_key[0].current_key };
    }
    const key = input.serviceAccount ? readFile(Key, input.serviceAccount, 'a service account key') : null;
    const projectId = app?.projectId ?? old!.projectId;
    if (key ? key.project_id !== projectId : projectId !== old!.projectId) throw new BadRequestException({ code: 'DIFFERENT_PROJECTS', message: 'The two files are from different Firebase projects. Take both from the same project.' });

    const sa: ServiceAccount = key ? { client_email: key.client_email, private_key: key.private_key } : JSON.parse(decrypt(old!.serviceAccountEnc));
    // Try the key now, so a wrong one is found here and not when a lead arrives.
    if (input.isActive) {
      await googleToken(sa, input.apiBase ?? null).catch((e) => { throw new BadRequestException({ code: 'GOOGLE_REFUSED', message: e instanceof Error && e.name === 'Error' ? e.message : 'Could not reach Google to check the key. Try again in a minute.' }); });
    }
    const data = { ...(app ?? {}), ...(key ? { serviceAccountEnc: encrypt(JSON.stringify(sa)) } : {}), isActive: input.isActive, apiBase: input.apiBase ?? null, lastError: null, lastErrorAt: null, updatedAt: new Date() };
    await this.db.platform.$transaction(async (tx) => {
      if (old) await tx.platformPushAccount.update({ where: { id: 'default' }, data });
      else await tx.platformPushAccount.create({ data: { ...data, ...app!, serviceAccountEnc: data.serviceAccountEnc! } });
      // Phone addresses belong to one Firebase project; the app registers again at its next sync.
      if (old && old.projectId !== projectId) await tx.device.updateMany({ where: { pushToken: { not: null } }, data: { pushToken: null } });
      await appendAudit(tx, {
        tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'platform_push', entityId: 'default', action: 'platform.push_account_saved',
        oldValue: old ? { isActive: old.isActive, projectId: old.projectId } : null, newValue: { isActive: input.isActive, projectId, keyChanged: !!key },
      });
    });
    return this.account();
  }
}

/** Routes of PushAccountController (Express). */
export const PushAccountRoutes = controller({ prefix: 'platform/v1', guards: [PlatformGuard], create: (get) => new PushAccountController(get(DbService)) }, (r, c) => {
  r.get('push', { console: 'settings.view' }, () => c.account());
  r.put('push', { console: 'settings.manage' }, (req) => c.save(req.body));
});
