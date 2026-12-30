import type { DbService } from '../../common/db.service';
import { eraseCandidates, keepMonths, removeFiles } from './recruit-core';

/** Erases people who were not hired once their time is over. Runs every hour, also when the service was switched off. */
export class RecruitRunner {
  private last = new Map<string, number>();
  constructor(private db: DbService) {}

  async run(tenant: string, force: boolean) {
    if (!force && Date.now() - (this.last.get(tenant) ?? 0) < 3_600_000) return;
    this.last.set(tenant, Date.now());
    await removeFiles(await this.db.tenant(async (tx) => {
      const until = new Date(); until.setMonth(until.getMonth() - await keepMonths(tx));
      const keys = await eraseCandidates(tx, { stage: { not: 'hired' }, stageAt: { lt: until }, createdAt: { lt: until }, interviews: { none: { startsAt: { gt: until } } } });
      if (keys.length) await this.db.audit(tx, { entity: 'job_candidate', entityId: 'retention', action: 'recruitment.erased_after_time', newValue: { files: keys.length } });
      return keys;
    }));
  }
}
