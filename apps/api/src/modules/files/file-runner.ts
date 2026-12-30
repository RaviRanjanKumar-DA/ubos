import type { DbService } from '../../common/db.service';
import { FILES } from '@ubos/shared';
import { removeKeys } from './file-core';

/** Once an hour: empties what lay in the bin for 30 days, and forgets uploads that were never finished. */
export class FileRunner {
  private last = new Map<string, number>();
  constructor(private db: DbService) {}

  async run(tenant: string, force: boolean) {
    if (!force && Date.now() - (this.last.get(tenant) ?? 0) < 3_600_000) return;
    this.last.set(tenant, Date.now());
    const keys = await this.db.tenant(async (tx) => {
      const old = { deletedAt: { lt: new Date(Date.now() - FILES.binDays * 86_400_000) } };
      const files = await tx.sharedFile.findMany({ where: old, take: 500, select: { id: true, versions: { select: { fileKey: true } } } });
      const uploads = await tx.fileUpload.findMany({ where: { createdAt: { lt: new Date(Date.now() - 86_400_000) } }, take: 500, select: { id: true, fileKey: true } });
      await tx.sharedFile.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
      await tx.fileUpload.deleteMany({ where: { id: { in: uploads.map((u) => u.id) } } });
      if (files.length < 500) {
        const folders = await tx.fileFolder.findMany({ where: old, select: { id: true } }), ids = folders.map((f) => f.id);
        await tx.fileShare.deleteMany({ where: { rootId: { in: ids } } });
        await tx.fileFolder.deleteMany({ where: { id: { in: ids } } });
      }
      if (files.length) await this.db.audit(tx, { entity: 'shared_file', entityId: 'bin', action: 'files.bin_emptied', newValue: { files: files.length } });
      return [...files.flatMap((f) => f.versions.map((v) => v.fileKey)), ...uploads.map((u) => u.fileKey)];
    });
    await removeKeys(keys);
  }
}
