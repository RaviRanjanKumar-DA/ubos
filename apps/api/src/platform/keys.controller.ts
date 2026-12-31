import { ConflictException } from '../http/exceptions';
import { Logger } from '../common/logger';
import { appendAudit } from '@ubos/database';
import { DbService } from '../common/db.service';
import { ctx } from '../common/context';
import { storage } from '../common/storage';
import { currentKeyId, decrypt, encrypt, keyRing } from '../auth/crypto';
import { PlatformGuard } from './console-guard';
import { controller } from '../http/router';

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BATCH = 300;

/**
 * Key rotation (6.9). Steps for the operator (docs/SECURITY_OPERATIONS.md): set LOOKUP_HASH_KEY to the current key,
 * move the current key into ENCRYPTION_KEYS_OLD, put a new random ENCRYPTION_KEY, restart, then run the
 * re-encryption here. When it reports nothing left on old keys, ENCRYPTION_KEYS_OLD can be emptied.
 */
export class KeysController {
  private readonly log = new Logger('KeyRotation');
  constructor(private db: DbService) {}

  /** Text columns that hold encrypted values (found by name, so new slices are covered without a list to update) and each table's key column. */
  private async columns() {
    const rows = await this.db.platform.$queryRaw<{ t: string; c: string; k: string }[]>`
      SELECT c.table_name::text AS t, c.column_name::text AS c, a.attname::text AS k FROM information_schema.columns c
      JOIN pg_index i ON i.indrelid = to_regclass(quote_ident(c.table_schema) || '.' || quote_ident(c.table_name)) AND i.indisprimary AND i.indnkeyatts = 1
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
      WHERE c.table_schema = current_schema() AND c.data_type = 'text'
        AND (c.column_name ~* '(enc|encrypted)$' OR c.column_name ~* 'secret')
      ORDER BY 1, 2`;
    return rows.filter((r) => IDENT.test(r.t) && IDENT.test(r.c) && IDENT.test(r.k));
  }

  private stale(col: string) {
    return `("${col}" LIKE 'v1.%' OR ("${col}" LIKE 'v2.%' AND "${col}" NOT LIKE $1))`;
  }

  async status() {
    const ring = keyRing();
    const cols = await this.columns();
    const kid = currentKeyId();
    let pending = 0;
    const where: { column: string; count: number }[] = [];
    for (const { t, c } of cols) {
      const [{ n }] = await this.db.platform.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint AS n FROM "${t}" WHERE ${this.stale(c)}`, `v2.${kid}.%`);
      if (Number(n)) { pending += Number(n); where.push({ column: `${t}.${c}`, count: Number(n) }); }
    }
    const runs = await this.db.platform.keyRotation.findMany({ orderBy: { startedAt: 'desc' }, take: 10 });
    return { keyId: kid, oldKeys: ring.old.length, lookupKeySet: !!process.env.LOOKUP_HASH_KEY, columns: cols.length, pending, where, runs };
  }

  async start() {
    const running = await this.db.platform.keyRotation.findFirst({ where: { status: 'running', startedAt: { gt: new Date(Date.now() - 6 * 3_600_000) } } });
    if (running) throw new ConflictException({ code: 'ALREADY_RUNNING', message: 'A re-encryption run is already going' });
    const run = await this.db.platform.keyRotation.create({ data: { keyId: currentKeyId(), startedById: ctx().platformUserId! } });
    await this.db.platform.$transaction((tx) => appendAudit(tx, { tenantId: null, actorType: 'platform_user', actorId: ctx().platformUserId, ip: ctx().ip, entity: 'key_rotation', entityId: run.id, action: 'platform.reencrypt_started', newValue: { keyId: run.keyId, oldKeys: keyRing().old.length } as never }));
    void this.run(run.id).catch(async (e: Error) => {
      this.log.error(`Re-encryption ${run.id} failed: ${e.message}`);
      await this.db.platform.keyRotation.update({ where: { id: run.id }, data: { status: 'failed', error: e.message.slice(0, 500), finishedAt: new Date() } });
    });
    return { id: run.id };
  }

  private async run(id: string) {
    const kid = currentKeyId();
    let values = 0, files = 0, skipped = 0;
    for (const { t, c, k } of await this.columns()) {
      const failed: string[] = [];
      for (;;) {
        const rows = await this.db.platform.$queryRawUnsafe<{ id: string; v: string }[]>(
          `SELECT "${k}"::text AS id, "${c}" AS v FROM "${t}" WHERE ${this.stale(c)} AND NOT ("${k}"::text = ANY($2::text[])) LIMIT ${BATCH}`, `v2.${kid}.%`, failed);
        if (!rows.length) break;
        for (const r of rows) {
          let next: string;
          try { next = encrypt(decrypt(r.v)); } catch { failed.push(r.id); skipped++; continue; }
          // Only if nobody changed it meanwhile.
          const n = await this.db.platform.$executeRawUnsafe(`UPDATE "${t}" SET "${c}" = $1 WHERE "${k}"::text = $2 AND "${c}" = $3`, next, r.id, r.v);
          if (n) values++; else failed.push(r.id);
        }
        await this.db.platform.keyRotation.update({ where: { id }, data: { values, skipped } });
      }
    }
    for await (const k of storage.keys()) {
      try { if (await storage.rewrap(k)) files++; } catch { skipped++; }
      if (files % 50 === 0) await this.db.platform.keyRotation.update({ where: { id }, data: { files, skipped } });
    }
    await this.db.platform.keyRotation.update({ where: { id }, data: { status: 'done', values, files, skipped, finishedAt: new Date() } });
    await this.db.platform.$transaction((tx) => appendAudit(tx, { tenantId: null, actorType: 'system', actorId: null, ip: null, entity: 'key_rotation', entityId: id, action: 'platform.reencrypt_finished', newValue: { values, files, skipped, keyId: kid } as never }));
    this.log.log(`Re-encryption ${id}: ${values} values, ${files} files, ${skipped} skipped`);
  }
}

/** Routes of KeysController (Express). */
export const KeysRoutes = controller({ prefix: 'platform/v1/keys', guards: [PlatformGuard], create: (get) => new KeysController(get(DbService)) }, (r, c) => {
  r.get('', { console: 'keys.view' }, () => c.status());
  r.post('reencrypt', { console: 'keys.manage', status: 202 }, () => c.start());
});
