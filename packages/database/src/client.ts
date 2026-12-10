import { PrismaClient } from '@prisma/client';

/**
 * Creates a Prisma client for a database address (default DATABASE_URL).
 *
 * PRISMA_DRIVER_ADAPTER=pg: connect through node-postgres instead of Prisma's native query engine. Used on shared
 * hosting (cPanel / CloudLinux), where the native engine cannot start enough threads. The client must then be generated
 * with engineType = "client" — scripts/cpanel/build-package.sh does that; see docs/DEPLOY_CPANEL.md.
 * The adapter package is only installed in that package, so it is loaded by name at run time.
 */
export function createPrismaClient(url?: string): PrismaClient {
  if (process.env.PRISMA_DRIVER_ADAPTER === 'pg') {
    // CloudLinux caps each process at 4 GB of address space. Prisma's query compiler is WebAssembly, and V8 reserves its
    // largest possible memory (4 GB) up front, so cap it at 512 MB. Start Node with --disable-wasm-trap-handler too
    // (NODE_OPTIONS), or V8 reserves another ~10 GB of guard pages.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('node:v8') as typeof import('node:v8')).setFlagsFromString('--wasm-max-mem-pages=8192');
    const pkg = '@prisma/adapter-pg';
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaPg } = require(pkg) as { PrismaPg: new (config: { connectionString?: string }) => unknown };
    return new PrismaClient({ adapter: new PrismaPg({ connectionString: url ?? process.env.DATABASE_URL }) } as ConstructorParameters<typeof PrismaClient>[0]);
  }
  return new PrismaClient(url ? { datasourceUrl: url } : undefined);
}
