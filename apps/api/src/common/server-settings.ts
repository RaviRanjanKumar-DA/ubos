import { CONNECTION_KEY_NAMES } from '@ubos/shared';
import { decrypt } from '../auth/crypto';
import { DbService } from './db.service';
import { Logger } from './logger';

/**
 * Connection keys the owner entered in the Platform Console. They are kept encrypted and put over the server's own
 * settings at start, after a change, and once a minute (another process of the same server may have saved them).
 * Taking a key out brings the server's own value back.
 */
const own = new Map([...CONNECTION_KEY_NAMES].map((n) => [n, process.env[n]] as const));
let inPanel = new Set<string>();
/** Names whose value comes from the console now. */
export const panelSettings = (): ReadonlySet<string> => inPanel;
/** The server's own value, whatever the console says. */
export const serverValue = (name: string) => own.get(name);

export class ServerSettings {
  private readonly log = new Logger('ServerSettings');
  private timer: NodeJS.Timeout | null = null;
  constructor(private db: DbService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.load().catch((e) => this.log.error(`Connection keys could not be read: ${e instanceof Error ? e.message : e}`)), 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async load() {
    const rows = await this.db.platform.platformServerSetting.findMany(), next = new Map<string, string>();
    for (const r of rows) {
      if (!CONNECTION_KEY_NAMES.has(r.id)) continue; // never anything that is not on the list
      try { next.set(r.id, decrypt(r.valueEnc)); } catch { this.log.error(`${r.id} from the console cannot be decrypted; the server's own value is used`); }
    }
    for (const [name, mine] of own) {
      const v = next.get(name) ?? mine;
      if (v === undefined) delete process.env[name]; else process.env[name] = v;
    }
    inPanel = new Set(next.keys());
  }
}
