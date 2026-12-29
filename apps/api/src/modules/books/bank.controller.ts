import { randomUUID } from 'crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { balancesOf, BOOK_LIMITS, dayBefore, isGateway, lineKeys, lineTopic, readStatement, suggest, sureMatches, tidy, type BookLine, type MoneyLeg } from '@ubos/shared';
import type { BankLine } from '@prisma/client';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { readUpload } from '../../common/read-upload';
import { ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { booksFrom, checkEntry, closed, legsOf, lockBooks, MANAGE, nextEntry, refuse, setupOf, today, VIEW, whole, type Setup } from './books-core';

const FILE_BYTES = 5 * 1024 * 1024, SIZE = 50;
const Code = z.string().min(1).max(80), Paise = z.number().int().min(0).max(BOOK_LIMITS.maxPaise);
const List = z.object({ account: Code, status: z.enum(['open', 'done', 'ignored']).default('open'), page: z.coerce.number().int().min(1).max(10_000).default(1) });
const File = z.object({ account: Code, note: z.string().trim().max(300).default(''), chargesPaise: Paise.default(0), gstPaise: Paise.default(0) }).strict();
const back = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/** Bank statements (8.34): each line is found in the books, filed under an account, or left out. */
export class BankController {
  constructor(private db: DbService) {}

  private account(s: Setup, code: string) {
    const a = s.accounts.get(code);
    if (!a?.money || code === 'cash') refuse('NOT_A_BANK', 'Choose a bank account');
    return a!;
  }
  /** Payments that may still be on this statement. Cash never is; an entry by hand counts only in the account it was written for. */
  private async legs(tx: Tx, s: Setup, account: string, from: string) {
    const first = from < s.setting.startsOn ? s.setting.startsOn : from, { list } = await booksFrom(tx, s, first, today()), opening = new Set((await tx.booksEntry.findMany({ where: { kind: 'opening' }, select: { id: true } })).map((e) => `entry:${e.id}`));
    const all = legsOf(list.filter((x) => x.kind !== 'counter' && !opening.has(x.key)), s.accounts).filter((l) => l.account !== 'cash' && (!l.key.startsWith('entry:') || l.account === account));
    const used = new Set((await tx.bankMatch.findMany({ select: { legKey: true } })).map((m) => m.legKey));
    return { all, free: all.filter((l) => !used.has(l.key)) };
  }
  private async line(tx: Tx, id: string) {
    const row = z.string().uuid().safeParse(id).success ? await tx.bankLine.findUnique({ where: { id }, include: { matches: true } }) : null;
    if (!row) throw new NotFoundException({ code: 'LINE_NOT_FOUND', message: 'This line of the statement was not found' });
    return row;
  }
  private plain = (l: BankLine) => ({ id: l.id, day: l.day, text: l.text, ref: l.ref, paise: Number(l.paise), balancePaise: l.balancePaise === null ? null : Number(l.balancePaise), status: l.status });
  private async tick(tx: Tx, s: Setup, line: BankLine, legs: MoneyLeg[]) {
    // Money that was thought to lie elsewhere moves to this account; in a closed year nothing may move.
    for (const l of legs) if (l.account !== line.account) closed(s, l.day);
    await tx.bankMatch.createMany({ data: legs.map((l) => ({ tenantId: tenantId(), lineId: line.id, legKey: l.key, postingKey: l.key.split('@')[0], paise: l.paise, createdById: auth().userId })) });
    await tx.bankLine.update({ where: { id: line.id }, data: { status: 'done' } });
  }

  list(raw: unknown) {
    whole(VIEW);
    const q = parse(List, raw);
    return this.db.tenant(async (tx) => {
      const s = await setupOf(tx); this.account(s, q.account);
      const where = { account: q.account }, [counts, rows, first, last] = await Promise.all([
        tx.bankLine.groupBy({ by: ['status'], where, _count: { _all: true } }),
        tx.bankLine.findMany({ where: { ...where, status: q.status }, include: { matches: true }, orderBy: [{ day: q.status === 'open' ? 'asc' : 'desc' }, { position: 'asc' }], skip: (q.page - 1) * SIZE, take: SIZE }),
        tx.bankLine.findFirst({ where, orderBy: [{ day: 'asc' }, { position: 'asc' }] }), tx.bankLine.findFirst({ where, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }, { position: 'desc' }] }),
      ]);
      const count = Object.fromEntries(counts.map((c) => [c.status, c._count._all])) as Record<string, number>, total = count[q.status] ?? 0;
      if (!first || !last) return { count, pages: 1, rows: [], summary: null };
      const { all, free } = await this.legs(tx, s, q.account, back(first.day, 90)), by = new Map(all.map((l) => [l.key, l])), show = (l: MoneyLeg) => ({ key: l.key, day: l.day, paise: l.paise, text: l.text, party: l.party, ref: l.ref, account: s.accounts.get(l.account)?.name ?? l.account }), freeBy = new Map(free.map((l) => [l.key, l]));
      const lately = q.status === 'open' ? await tx.booksEntry.findMany({ where: { isVoided: false, bankLineId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 500, select: { bankLineId: true, lines: true } }) : [], texts = new Map((await tx.bankLine.findMany({ where: { id: { in: lately.map((e) => e.bankLineId!) } }, select: { id: true, text: true, account: true } })).map((l) => [l.id, l])), habit = new Map<string, string>();
      for (const e of lately) { const l = texts.get(e.bankLineId!), other = (e.lines as unknown as BookLine[]).filter((x) => x.a !== l?.account && x.a !== 'gst_in'), to = other.sort((a, b) => Math.abs(b.p) - Math.abs(a.p))[0]; if (l && to && lineTopic(l.text) && !habit.has(lineTopic(l.text))) habit.set(lineTopic(l.text), to.a); }
      return {
        count, pages: Math.max(1, Math.ceil(total / SIZE)),
        rows: rows.map((l) => {
          const p = this.plain(l);
          if (l.status !== 'open') return { ...p, matches: l.matches.map((m) => { const leg = by.get(m.legKey); return leg ? { ...show(leg), gone: leg.paise !== Number(m.paise) } : { key: m.legKey, day: l.day, paise: Number(m.paise), text: '', party: null, ref: '', account: '', gone: l.day >= s.setting.startsOn }; }) };
          return { ...p, suggestions: suggest(p, free, q.account).map((x) => ({ ...show(freeBy.get(x.key)!), sure: x.score >= 100 })), habit: habit.get(lineTopic(l.text)) ?? (l.paise > 0 && isGateway(l.text) && q.account !== 'gateway' ? 'gateway' : null) };
        }),
        summary: await this.summary(tx, s, q.account, first.day, last, free),
      };
    });
  }
  /** Why the bank and the books show different amounts. */
  private async summary(tx: Tx, s: Setup, account: string, firstDay: string, last: BankLine, free: MoneyLeg[]) {
    const { start, list } = await booksFrom(tx, s, last.day, last.day), booksPaise = balancesOf(list, null, last.day, start).get(account) ?? 0;
    const left = free.filter((l) => l.account === account && l.day >= firstDay && l.day <= last.day), open = await tx.bankLine.aggregate({ where: { account, status: { not: 'done' } }, _sum: { paise: true }, _count: { _all: true } });
    const notInBank = left.reduce((n, l) => n + l.paise, 0), notInBooks = Number(open._sum.paise ?? 0), bank = last.balancePaise === null ? null : Number(last.balancePaise);
    return { firstDay, lastDay: last.day, bankPaise: bank, booksPaise, notInBankPaise: notInBank, notInBankCount: left.length, notInBank: left.sort((a, b) => a.day.localeCompare(b.day)).slice(0, 100).map((l) => ({ key: l.key, day: l.day, paise: l.paise, text: l.text, party: l.party, ref: l.ref })), notInBooksPaise: notInBooks, notInBooksCount: open._count._all, differencePaise: bank === null ? null : bank - (booksPaise - notInBank + notInBooks) };
  }

  /** The file itself is not kept, only its lines. Reading the same file again adds nothing. */
  async import(req: Request) {
    whole(MANAGE);
    const { account } = parse(z.object({ account: Code }), query(req)), text = (await readUpload(req, FILE_BYTES)).toString('utf8'), read = readStatement(text);
    if ('problem' in read) return refuse(read.problem, { EMPTY: 'This file is empty', NO_HEADER: 'UBOS did not find the columns date, amount and balance in this file. Download the statement as Excel or CSV from your bank.', NO_LINES: 'There are no payments in this file' }[read.problem]);
    if (read.lines.length > BOOK_LIMITS.bankLines) refuse('TOO_MANY_LINES', `At most ${BOOK_LIMITS.bankLines} lines in one file. Choose a shorter time.`);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx); if (this.account(s, account).archived) refuse('NOT_A_BANK', 'Choose a bank account');
      const keys = lineKeys(read.lines), importId = randomUUID(), rows = read.lines.map((l, i) => ({ ...l, position: i, lineKey: keys[i] })), wanted = rows.filter((l) => l.day >= s.setting.startsOn && l.day <= today());
      const { count } = await tx.bankLine.createMany({ data: wanted.map((l) => ({ tenantId: tenantId(), account, importId, position: l.position, day: l.day, text: l.text, ref: l.ref, paise: l.paise, balancePaise: l.balancePaise, lineKey: l.lineKey, createdById: auth().userId })), skipDuplicates: true });
      const fresh = await tx.bankLine.findMany({ where: { importId }, orderBy: { position: 'asc' } });
      let matched = 0;
      if (fresh.length) {
        const { free } = await this.legs(tx, s, account, back(fresh.reduce((d, l) => (l.day < d ? l.day : d), fresh[0].day), 90)), by = new Map(free.map((l) => [l.key, l])), lines = new Map(fresh.map((l) => [l.id, l]));
        for (const m of sureMatches(fresh.map((l) => this.plain(l)), free, account)) { const leg = by.get(m.key)!; if (leg.account !== account && s.closedOn && leg.day <= s.closedOn) continue; await this.tick(tx, s, lines.get(m.id)!, [leg]); matched++; }
        await this.db.audit(tx, { entity: 'bank_statement', entityId: importId, action: 'bank_statement.read', newValue: { account, lines: count, matched, from: fresh[0].day, to: fresh[fresh.length - 1].day } });
      }
      return { importId, added: count, known: wanted.length - count, outside: rows.length - wanted.length, skipped: read.skipped, matched };
    });
  }
  /** Takes a file out that was read into the wrong account, as long as nobody worked on it by hand. */
  undoImport(raw: unknown) {
    whole(MANAGE);
    const { importId } = parse(z.object({ importId: z.string().uuid() }), raw);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const lines = await tx.bankLine.findMany({ where: { importId }, select: { id: true, account: true } }), ids = lines.map((l) => l.id);
      if (!lines.length) throw new NotFoundException({ code: 'LINE_NOT_FOUND', message: 'This line of the statement was not found' });
      if (await tx.booksEntry.count({ where: { bankLineId: { in: ids }, isVoided: false } })) throw new ConflictException({ code: 'IMPORT_IN_USE', message: 'Some of these lines already have entries. Undo those first.' });
      const s = await setupOf(tx), days = await tx.bankMatch.findMany({ where: { lineId: { in: ids } }, select: { line: { select: { day: true } } } });
      for (const d of days) closed(s, d.line.day);
      await tx.bankMatch.deleteMany({ where: { lineId: { in: ids } } }); await tx.bankLine.deleteMany({ where: { id: { in: ids } } });
      await this.db.audit(tx, { entity: 'bank_statement', entityId: importId, action: 'bank_statement.removed', oldValue: { account: lines[0].account, lines: lines.length } });
      return { ok: true };
    });
  }

  /** Payments to choose from by hand, also several for one line (e.g. one transfer for two bills). */
  find(id: string, raw: unknown) {
    whole(VIEW);
    const q = parse(z.object({ q: z.string().trim().max(80).default('') }), raw);
    return this.db.tenant(async (tx) => {
      const s = await setupOf(tx), line = await this.line(tx, id), paise = Number(line.paise), { free } = await this.legs(tx, s, line.account, back(line.day, 120)), words = q.q.toLowerCase();
      const near = (l: MoneyLeg) => Math.abs(Date.parse(l.day) - Date.parse(line.day));
      return free.filter((l) => Math.sign(l.paise) === Math.sign(paise) && Math.abs(l.paise) <= Math.abs(paise) && (!words || `${l.party ?? ''} ${l.text} ${l.ref} ${l.bankRef ?? ''} ${Math.abs(l.paise) / 100}`.toLowerCase().includes(words))).sort((a, b) => near(a) - near(b)).slice(0, 60).map((l) => ({ key: l.key, day: l.day, paise: l.paise, text: l.text, party: l.party, ref: l.ref, account: s.accounts.get(l.account)?.name ?? l.account }));
    });
  }
  match(id: string, body: unknown) {
    whole(MANAGE);
    const { keys } = parse(z.object({ keys: z.array(z.string().max(120)).min(1).max(50) }).strict(), body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx), line = await this.line(tx, id);
      if (line.status === 'done') throw new ConflictException({ code: 'LINE_DONE', message: 'This line is already done' });
      const { free } = await this.legs(tx, s, line.account, back(line.day, 120)), by = new Map(free.map((l) => [l.key, l])), legs = [...new Set(keys)].map((k) => by.get(k));
      if (legs.some((l) => !l)) throw new ConflictException({ code: 'PAYMENT_TAKEN', message: 'One of these payments is not there any more, or already belongs to another line' });
      if (legs.reduce((n, l) => n + l!.paise, 0) !== Number(line.paise)) refuse('SUM_DIFFERENT', 'The payments must add up to the amount of the line');
      await this.tick(tx, s, line, legs as MoneyLeg[]);
      await this.db.audit(tx, { entity: 'bank_line', entityId: id, action: 'bank_line.matched', newValue: { account: line.account, day: line.day, paise: Number(line.paise), keys } });
      return { ok: true };
    });
  }
  /** Writes the entry a line needs: bank charges, rent, money from the payment gateway less its fee, a transfer to another account. */
  file(id: string, body: unknown) {
    whole(MANAGE);
    const input = parse(File, body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx), line = await this.line(tx, id), paise = Number(line.paise);
      if (line.status === 'done') throw new ConflictException({ code: 'LINE_DONE', message: 'This line is already done' });
      if (input.account === line.account) refuse('SAME_ACCOUNT', 'Choose two different accounts');
      if (paise < 0 && input.chargesPaise + input.gstPaise >= -paise) refuse('GST_TOO_HIGH', 'The GST must be less than the whole amount');
      const lines = tidy([{ a: line.account, p: paise }, { a: 'bank_charges', p: input.chargesPaise }, { a: 'gst_in', p: input.gstPaise }, { a: input.account, p: -(paise + input.chargesPaise + input.gstPaise) }]);
      if (lines.length < 2) refuse('NOT_ENOUGH_LINES', 'An entry needs at least two accounts');
      checkEntry(s, line.day, lines);
      const money = s.accounts.get(input.account)!.money, note = input.note || line.text || 'From the bank statement';
      const entry = await tx.booksEntry.create({ data: { tenantId: tenantId(), number: await nextEntry(tx, line.day), day: line.day, kind: money ? 'move' : paise > 0 ? 'in' : 'out', lines: lines as unknown as Prisma.InputJsonValue, note: note.slice(0, 300), bankLineId: id, createdById: auth().userId } }), key = `entry:${entry.id}`;
      await tx.bankMatch.create({ data: { tenantId: tenantId(), lineId: id, legKey: `${key}@${line.account}`, postingKey: key, paise, createdById: auth().userId } });
      await tx.bankLine.update({ where: { id }, data: { status: 'done' } });
      await this.db.audit(tx, { entity: 'books_entry', entityId: entry.id, action: 'books_entry.created', newValue: { number: entry.number, day: entry.day, kind: entry.kind, lines, note: entry.note, bankLine: id } });
      return { number: entry.number };
    });
  }
  ignore(id: string) {
    whole(MANAGE);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const line = await this.line(tx, id);
      if (line.status === 'done') throw new ConflictException({ code: 'LINE_DONE', message: 'This line is already done' });
      await tx.bankLine.update({ where: { id }, data: { status: 'ignored' } });
      await this.db.audit(tx, { entity: 'bank_line', entityId: id, action: 'bank_line.ignored', newValue: { day: line.day, paise: Number(line.paise), text: line.text } });
      return { ok: true };
    });
  }
  /** Opens a line again. The entry that was written from it is cancelled. */
  reopen(id: string) {
    whole(MANAGE);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx), line = await this.line(tx, id), entry = await tx.booksEntry.findUnique({ where: { bankLineId: id } });
      if (line.status === 'open') return { ok: true };
      if (line.status === 'done') closed(s, line.day);
      if (entry) {
        const others = (await tx.bankMatch.findMany({ where: { postingKey: `entry:${entry.id}` }, select: { lineId: true } })).map((m) => m.lineId);
        await tx.bankMatch.deleteMany({ where: { lineId: { in: others } } }); await tx.bankLine.updateMany({ where: { id: { in: others } }, data: { status: 'open' } });
        await tx.booksEntry.update({ where: { id: entry.id }, data: { isVoided: true, voidReason: 'The line of the bank statement was opened again', voidedById: auth().userId, voidedAt: new Date(), bankLineId: null } });
      }
      await tx.bankMatch.deleteMany({ where: { lineId: id } });
      await tx.bankLine.update({ where: { id }, data: { status: 'open' } });
      await this.db.audit(tx, { entity: 'bank_line', entityId: id, action: 'bank_line.reopened', oldValue: { status: line.status, matches: line.matches.map((m) => m.legKey), entry: entry?.number ?? null } });
      return { ok: true };
    });
  }
}

export const BankRoutes = controller({ prefix: 'api/v1/books/bank', feature: 'svc.books', create: (get) => new BankController(get(DbService)) }, (r, c) => {
  r.get('', { perm: VIEW }, (req) => c.list(query(req)));
  r.post('import', { perm: MANAGE }, (req) => c.import(req));
  r.delete('import', { perm: MANAGE }, (req) => c.undoImport(query(req)));
  r.get('lines/:id/payments', { perm: VIEW }, (req) => c.find(param(req, 'id'), query(req)));
  r.post('lines/:id/match', { perm: MANAGE }, (req) => c.match(param(req, 'id'), req.body));
  r.post('lines/:id/file', { perm: MANAGE }, (req) => c.file(param(req, 'id'), req.body));
  r.post('lines/:id/ignore', { perm: MANAGE }, (req) => c.ignore(param(req, 'id')));
  r.post('lines/:id/reopen', { perm: MANAGE }, (req) => c.reopen(param(req, 'id')));
});
