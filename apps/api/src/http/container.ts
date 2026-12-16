import { Logger } from '../common/logger';
import type { Resolve } from './router';

type Cls<T = unknown> = abstract new (...args: never[]) => T;
interface Lifecycle { onModuleInit?(): unknown; onModuleDestroy?(): unknown }

/**
 * Shared services (database, sessions, mail, background runners): one instance of each, created on first use with
 * the factory registered in services.ts. start() runs each created service's onModuleInit (timers, sweepers).
 */
export class Container {
  private readonly factories = new Map<Cls, (get: Resolve) => unknown>();
  private readonly instances = new Map<Cls, unknown>();
  private readonly creating = new Set<Cls>();

  provide<T>(cls: Cls<T>, factory: (get: Resolve) => T): void {
    this.factories.set(cls, factory);
  }

  readonly get: Resolve = <T>(cls: Cls<T>): T => {
    if (this.instances.has(cls)) return this.instances.get(cls) as T;
    const factory = this.factories.get(cls);
    if (!factory) throw new Error(`No service registered for ${cls.name}`);
    if (this.creating.has(cls)) throw new Error(`Circular service dependency at ${cls.name}`);
    this.creating.add(cls);
    try {
      const instance = factory(this.get) as T;
      this.instances.set(cls, instance);
      return instance;
    } finally {
      this.creating.delete(cls);
    }
  };

  /** Creates every registered service and starts the ones with background work. */
  async start(): Promise<void> {
    for (const cls of this.factories.keys()) this.get(cls);
    for (const [cls, i] of this.instances) {
      const s = i as Lifecycle;
      if (typeof s.onModuleInit === 'function') {
        await s.onModuleInit();
        Logger.log(`${cls.name} started`, 'Services');
      }
    }
  }

  /** Stops background work and closes connections (on shutdown). */
  async stop(): Promise<void> {
    for (const i of [...this.instances.values()].reverse()) {
      const s = i as Lifecycle;
      if (typeof s.onModuleDestroy === 'function') await s.onModuleDestroy();
    }
  }
}
