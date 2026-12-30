import { z } from 'zod';
import {
  balancesOf, balanceSheet, BOOK_ACCOUNTS, BOOK_GROUP_KEYS, BOOK_GROUPS, BOOK_LIMITS, BOOK_MODES, byDay, carryOver, dayBefore, ENTRY_KINDS, fyStart, ledger, ownCode, POSTING_KINDS, profitLoss, tidy, toCsv, outBy,
  type Balances, type BookGroup, type BookLine, type Posting,
} from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { auth, tenantId } from '../../common/context';
import { DbService } from '../../common/db.service';
import { parse } from '../../common/errors';
import { BadRequestException, ConflictException, NotFoundException } from '../../http/exceptions';
import { controller, param, query } from '../../http/router';
import { booksFrom, checkEntry, closed, lastClose, lockBooks, MANAGE, nextEntry, postings, refuse, setupOf, today, toMap, VIEW, whole, type Setup } from './books-core';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Choose a day');
const Paise = z.number().int().positive('Enter an amount').max(BOOK_LIMITS.maxPaise), Code = z.string().min(1).max(80), Note = z.string().trim().min(2, 'Write what this is for').max(300), Reason = z.object({ reason: z.string().trim().min(3, 'Write a reason').max(300) });
const Range = z.object({ from: Day, to: Day });
const Setting = z.object({ startsOn: Day, modes: z.partialRecord(z.enum(BOOK_MODES), Code), categories: z.record(z.string().uuid(), Code), payroll: z.boolean() }).partial().strict();
const Account = z.object({ name: z.string().trim().min(2, 'Enter a name').max(80), group: z.enum(BOOK_GROUP_KEYS as [BookGroup, ...BookGroup[]]), last4: z.string().trim().regex(/^\d{4}$/, 'Enter the last 4 digits').nullable().optional() }).strict();
const Entry = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['in', 'out']), day: Day, note: Note, money: Code, account: Code, paise: Paise, gstPaise: z.number().int().min(0).default(0) }).strict(),
  z.object({ kind: z.literal('move'), day: Day, note: Note, from: Code, to: Code, paise: Paise }).strict(),
  z.object({ kind: z.literal('journal'), day: Day, note: Note, lines: z.array(z.object({ a: Code, p: z.number().int() }).strict()).min(2).max(BOOK_LIMITS.lines) }).strict(),
  z.object({ kind: z.literal('stock'), day: Day, note: Note, paise: z.number().int().min(0).max(BOOK_LIMITS.maxPaise) }).strict(),
]);
const Opening = z.object({ lines: z.array(z.object({ a: Code, p: z.number().int() }).strict()).max(BOOK_LIMITS.accounts) }).strict();
const ROWS = 1000, CSV_ROWS = 50_000;
const rupees = (p: number) => (p / 100).toFixed(2);

/** The books (8.34): ledger, trial balance, profit and loss and balance sheet, worked out from the papers in UBOS. */
export class BooksController {
  constructor(private db: DbService) {}

  start() {
    whole(VIEW);
    return this.db.tenant(async (tx) => {
      const categories = await tx.expenseCategory.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }), mayManage = auth().permissions[MANAGE] === 'ORGANIZATION';
      if (!(await tx.booksSetting.findUnique({ where: { tenantId: tenantId() } }))) return { started: false as const, mayManage, today: today(), startsOn: fyStart(today()) };
      const s = await setupOf(tx), { start, list } = await booksFrom(tx, s, today(), today()), now = balancesOf(list, null, today(), start);
      const [closes, opening, entries] = await Promise.all([tx.booksClose.findMany({ where: { reopenedAt: null }, orderBy: { closesOn: 'desc' }, select: { id: true, closesOn: true, createdAt: true } }), tx.booksEntry.count({ where: { kind: 'opening', isVoided: false } }), tx.booksEntry.count({ where: { isVoided: false } })]);
      const canClose = this.nextClose(s);
      return {
        started: true as const, mayManage, today: today(), startsOn: s.setting.startsOn, modes: Object.fromEntries(BOOK_MODES.map((m) => [m, s.map.mode(m)])), categories: categories.map((c) => ({ ...c, account: s.map.category(c.id) })), payroll: s.setting.payroll,
        accounts: [...s.accounts.values()].map((a) => ({ ...a, paise: now.get(a.code) ?? 0 })), closes, closedOn: s.closedOn, canClose: canClose <= today() ? canClose : null, hasOpening: opening > 0, entries,
      };
    });
  }

  begin(body: unknown) {
    whole(MANAGE);
    const input = parse(z.object({ startsOn: Day }).strict(), body);
    if (input.startsOn > today()) refuse('FUTURE_DATE', 'The date cannot be in the future');
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      if (await tx.booksSetting.findUnique({ where: { tenantId: tenantId() } })) throw new ConflictException({ code: 'ALREADY_STARTED', message: 'The books have already been started' });
      await tx.booksSetting.create({ data: { tenantId: tenantId(), startsOn: input.startsOn, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'books', entityId: tenantId(), action: 'books.started', newValue: input });
      return { ok: true };
    });
  }

  saveSetting(body: unknown) {
    whole(MANAGE);
    const input = parse(Setting, body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx), old = s.setting;
      if (input.startsOn && input.startsOn !== old.startsOn) {
        if (input.startsOn > today()) refuse('FUTURE_DATE', 'The date cannot be in the future');
        if (await tx.booksEntry.count({ where: { isVoided: false } }) || s.closedOn) throw new ConflictException({ code: 'BOOKS_IN_USE', message: 'The first day can only be changed while there are no entries and no closed year' });
      }
      const money = (code: string) => { const a = s.accounts.get(code); if (!a?.money || a.archived) refuse('NOT_MONEY', 'Choose an account where money lies'); };
      Object.values(input.modes ?? {}).forEach((c) => money(c as string));
      for (const [id, code] of Object.entries(input.categories ?? {})) if (!s.accounts.has(`cat:${id}`) || !s.accounts.has(code) || s.accounts.get(code)!.archived || code === 'earlier' || code === 'stock') refuse('ACCOUNT_NOT_FOUND', 'Choose an account from the list');
      await tx.booksSetting.update({ where: { tenantId: tenantId() }, data: { ...(input.startsOn ? { startsOn: input.startsOn } : {}), ...(input.payroll === undefined ? {} : { payroll: input.payroll }), ...(input.modes ? { modes: { ...(old.modes as object), ...input.modes } } : {}), ...(input.categories ? { categories: { ...(old.categories as object), ...input.categories } } : {}) } });
      await this.db.audit(tx, { entity: 'books', entityId: tenantId(), action: 'books.settings', oldValue: { startsOn: old.startsOn, modes: old.modes, categories: old.categories, payroll: old.payroll }, newValue: input });
      return { ok: true };
    });
  }

  addAccount(body: unknown) {
    whole(MANAGE);
    const input = parse(Account, body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx); await setupOf(tx);
      if (await tx.booksAccount.count() >= BOOK_LIMITS.accounts) refuse('TOO_MANY_ACCOUNTS', `At most ${BOOK_LIMITS.accounts} accounts of your own`);
      await this.free(tx, input.name);
      const row = await tx.booksAccount.create({ data: { tenantId: tenantId(), name: input.name, group: input.group, last4: input.group === 'bank' ? input.last4 ?? null : null, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'books_account', entityId: row.id, action: 'books_account.created', newValue: input });
      return { code: ownCode(row.id) };
    });
  }
  /** The group stays: closed years were worked out with it. */
  editAccount(id: string, body: unknown) {
    whole(MANAGE);
    const input = parse(z.object({ name: Account.shape.name, last4: Account.shape.last4, isArchived: z.boolean() }).partial().strict(), body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const old = z.string().uuid().safeParse(id).success ? await tx.booksAccount.findUnique({ where: { id } }) : null;
      if (!old) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND', message: 'Choose an account from the list' });
      if (input.name && input.name !== old.name) await this.free(tx, input.name, id);
      if (input.isArchived && !old.isArchived) {
        const s = await setupOf(tx), { start, list } = await booksFrom(tx, s, today(), today());
        if (balancesOf(list, null, today(), start).get(ownCode(id))) throw new ConflictException({ code: 'ACCOUNT_NOT_EMPTY', message: 'There is still an amount in this account. Move it to another account first.' });
        if ([...Object.values(s.setting.modes as object), ...Object.values(s.setting.categories as object)].includes(ownCode(id))) throw new ConflictException({ code: 'ACCOUNT_IN_USE', message: 'This account is chosen in the settings of the books. Choose another one there first.' });
      }
      await tx.booksAccount.update({ where: { id }, data: { ...input, ...(old.group === 'bank' ? {} : { last4: null }) } });
      await this.db.audit(tx, { entity: 'books_account', entityId: id, action: 'books_account.updated', oldValue: { name: old.name, last4: old.last4, isArchived: old.isArchived }, newValue: input });
      return { ok: true };
    });
  }
  private async free(tx: Tx, name: string, not?: string) {
    const same = (n: string) => n.toLowerCase() === name.toLowerCase();
    if (Object.values(BOOK_ACCOUNTS).some((a) => same(a.name)) || (await tx.booksAccount.findMany({ select: { id: true, name: true } })).some((a) => a.id !== not && same(a.name))) throw new ConflictException({ code: 'NAME_TAKEN', message: 'There is already an account with this name' });
  }

  // ── Entries ──

  entries(raw: unknown) {
    whole(VIEW);
    const q = parse(z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) }), raw), size = 50;
    return this.db.tenant(async (tx) => {
      const [rows, total] = await Promise.all([tx.booksEntry.findMany({ orderBy: [{ day: 'desc' }, { createdAt: 'desc' }], skip: (q.page - 1) * size, take: size }), tx.booksEntry.count()]);
      const people = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.createdById, r.voidedById ?? '']))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return { total, pages: Math.max(1, Math.ceil(total / size)), rows: rows.map((r) => ({ id: r.id, number: r.number, day: r.day, kind: r.kind, note: r.note, lines: r.lines as unknown as BookLine[], stockPaise: r.stockPaise === null ? null : Number(r.stockPaise), fromBank: !!r.bankLineId, isVoided: r.isVoided, voidReason: r.voidReason, voidedBy: r.voidedById ? people.get(r.voidedById) ?? null : null, createdBy: people.get(r.createdById) ?? null, createdAt: r.createdAt })) };
    });
  }

  addEntry(body: unknown) {
    whole(MANAGE);
    const input = parse(Entry, body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx);
      let lines: BookLine[] = [];
      if (input.kind === 'in' || input.kind === 'out') {
        if (!s.accounts.get(input.money)?.money) refuse('NOT_MONEY', 'Choose an account where money lies');
        if (s.accounts.get(input.account)?.money) refuse('USE_MOVE', 'Both are accounts where money lies. Choose “Moved between own accounts”.');
        if (input.gstPaise >= input.paise) refuse('GST_TOO_HIGH', 'The GST must be less than the whole amount');
        const sign = input.kind === 'in' ? 1 : -1;
        lines = [{ a: input.money, p: sign * input.paise }, { a: input.account, p: -sign * (input.paise - input.gstPaise) }, { a: input.kind === 'in' ? 'gst_out' : 'gst_in', p: -sign * input.gstPaise }];
      } else if (input.kind === 'move') {
        for (const a of [input.from, input.to]) if (!s.accounts.get(a)?.money) refuse('NOT_MONEY', 'Choose an account where money lies');
        if (input.from === input.to) refuse('SAME_ACCOUNT', 'Choose two different accounts');
        lines = [{ a: input.to, p: input.paise }, { a: input.from, p: -input.paise }];
      } else if (input.kind === 'journal') lines = input.lines;
      checkEntry(s, input.day, lines);
      lines = tidy(lines);
      if (input.kind !== 'stock' && lines.length < 2) refuse('NOT_ENOUGH_LINES', 'An entry needs at least two accounts');
      if (outBy(lines)) refuse('NOT_EQUAL', 'Debit and credit must be the same');
      if (input.kind === 'stock' && await tx.booksEntry.count({ where: { kind: 'stock', day: input.day, isVoided: false } })) throw new ConflictException({ code: 'STOCK_ALREADY', message: 'The value of the stock is already written down for this day. Cancel that entry first.' });
      const row = await tx.booksEntry.create({ data: { tenantId: tenantId(), number: await nextEntry(tx, input.day), day: input.day, kind: input.kind, lines: lines as unknown as Prisma.InputJsonValue, stockPaise: input.kind === 'stock' ? input.paise : null, note: input.note, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'books_entry', entityId: row.id, action: 'books_entry.created', newValue: { number: row.number, day: row.day, kind: row.kind, lines, stockPaise: input.kind === 'stock' ? input.paise : null, note: row.note } });
      return { id: row.id, number: row.number };
    });
  }

  /** An entry is never deleted or changed: it is cancelled with a reason and stays in the list. */
  voidEntry(id: string, body: unknown) {
    whole(MANAGE);
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx), row = z.string().uuid().safeParse(id).success ? await tx.booksEntry.findUnique({ where: { id } }) : null;
      if (!row) throw new NotFoundException({ code: 'ENTRY_NOT_FOUND', message: 'Entry not found' });
      if (row.isVoided) throw new ConflictException({ code: 'ALREADY_VOID', message: 'This entry is already cancelled' });
      closed(s, row.day);
      await this.cancel(tx, id, reason);
      await this.db.audit(tx, { entity: 'books_entry', entityId: id, action: 'books_entry.voided', oldValue: { number: row.number, day: row.day, kind: row.kind, lines: row.lines }, newValue: { reason } });
      return { ok: true };
    });
  }
  private async cancel(tx: Tx, id: string, reason: string) {
    // Lines of the statement that were ticked off with this entry are open again.
    const matches = await tx.bankMatch.findMany({ where: { postingKey: `entry:${id}` }, select: { lineId: true } }), lines = matches.map((m) => m.lineId);
    await tx.bankMatch.deleteMany({ where: { lineId: { in: lines } } });
    await tx.bankLine.updateMany({ where: { id: { in: lines } }, data: { status: 'open' } });
    await tx.booksEntry.update({ where: { id }, data: { isVoided: true, voidReason: reason, voidedById: auth().userId, voidedAt: new Date(), bankLineId: null } });
  }

  /** What UBOS knows of the time before the books start. Money in the bank and the owner's capital it cannot know. */
  openingHint() {
    whole(VIEW);
    return this.db.tenant(async (tx) => {
      const s = await setupOf(tx), before = balancesOf(await postings(tx, s, '2000-01-01', dayBefore(s.setting.startsOn)), null, '9999-12-31');
      const now = await tx.booksEntry.findFirst({ where: { kind: 'opening', isVoided: false } });
      return { startsOn: s.setting.startsOn, closed: !!s.closedOn, lines: (now?.lines as unknown as BookLine[]) ?? null, number: now?.number ?? null, known: ['debtors', 'suppliers', 'customer_advance', 'tds_suppliers', 'salary_due', 'staff_dues', 'commission_due'].map((a) => ({ a, p: before.get(a) ?? 0 })).filter((l) => l.p) };
    });
  }
  saveOpening(body: unknown) {
    whole(MANAGE);
    const input = parse(Opening, body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx), day = s.setting.startsOn;
      let lines = tidy(input.lines);
      checkEntry(s, day, lines, { stock: true });
      lines = tidy([...lines, { a: 'capital', p: -outBy(lines) }]); // what is left over is what the owner has in the business
      if (Math.abs(outBy(lines.filter((l) => l.p > 0))) > BOOK_LIMITS.maxPaise) refuse('AMOUNT', 'That amount is too large');
      const old = await tx.booksEntry.findFirst({ where: { kind: 'opening', isVoided: false } });
      if (old) await this.cancel(tx, old.id, 'Opening balances entered again');
      if (!lines.length) return { ok: true };
      const row = await tx.booksEntry.create({ data: { tenantId: tenantId(), number: await nextEntry(tx, day), day, kind: 'opening', lines: lines as unknown as Prisma.InputJsonValue, note: ENTRY_KINDS.opening, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'books_entry', entityId: row.id, action: 'books_entry.opening', oldValue: old ? { number: old.number, lines: old.lines } : undefined, newValue: { number: row.number, day, lines } });
      return { ok: true };
    });
  }

  /** Pieces in stock at the price they were last bought for, without GST. A suggestion only. */
  stockValue() {
    whole(VIEW);
    return this.db.tenant(async (tx) => {
      const levels = await tx.stockLevel.groupBy({ by: ['packageId'], where: { onHand: { gt: 0 } }, _sum: { onHand: true } }), ids = levels.map((l) => l.packageId);
      const bought = await tx.purchaseBillItem.findMany({ where: { packageId: { in: ids }, bill: { status: 'open' }, qty: { gt: 0 } }, orderBy: [{ packageId: 'asc' }, { bill: { billedOn: 'desc' } }], distinct: ['packageId'], select: { packageId: true, taxablePaise: true, qty: true } }), price = new Map(bought.map((b) => [b.packageId, b.taxablePaise / b.qty]));
      return { paise: levels.reduce((n, l) => n + Math.round((l._sum.onHand ?? 0) * (price.get(l.packageId) ?? 0)), 0), products: levels.length, withoutPrice: levels.filter((l) => !price.has(l.packageId)).length };
    });
  }

  // ── Reports ──

  private range(s: Setup, raw: unknown) {
    const q = parse(Range, raw);
    if (q.from > q.to) refuse('PERIOD', 'The first day must be before the last day');
    if (q.to < s.setting.startsOn) refuse('BEFORE_START', `The books start on ${s.setting.startsOn}`);
    return { from: q.from < s.setting.startsOn ? s.setting.startsOn : q.from, to: q.to > today() ? today() : q.to };
  }
  /** Balances at the end of a day, with the profit of finished years moved to the owner's side. */
  private at(s: Setup, list: Posting[], start: Balances, day: string) { const fy = fyStart(day); return balancesOf(list, fy, day, carryOver(balancesOf(list, null, dayBefore(fy), start), s.accounts)); }

  report(raw: unknown) {
    whole(VIEW);
    return this.db.tenant(async (tx) => {
      const s = await setupOf(tx), { from, to } = this.range(s, raw), early = fyStart(to) < from ? fyStart(to) : from, { start, list } = await booksFrom(tx, s, early, to), fy = fyStart(to);
      const sheet = balanceSheet(balancesOf(list, null, to, start), balancesOf(list, fy, to), s.accounts), pl = profitLoss(balancesOf(list, from, to), s.accounts);
      const opening = this.at(s, list, start, dayBefore(from)), base = fyStart(from) === from ? carryOver(opening, s.accounts) : opening, side = (sign: number) => { const m: Balances = new Map(); for (const x of list) if (x.day >= from && x.day <= to) for (const l of x.lines) if (Math.sign(l.p) === sign) m.set(l.a, (m.get(l.a) ?? 0) + Math.abs(l.p)); return m; };
      const debit = side(1), credit = side(-1), codes = new Set([...base.keys(), ...debit.keys(), ...credit.keys()]);
      const trial = [...codes].map((code) => { const a = s.accounts.get(code)!, o = base.get(code) ?? 0, d = debit.get(code) ?? 0, c = credit.get(code) ?? 0; return { code, name: a.name, group: a.group, openingPaise: o, debitPaise: d, creditPaise: c, closingPaise: o + d - c }; }).filter((r) => r.openingPaise || r.debitPaise || r.creditPaise).sort((a, b) => BOOK_GROUP_KEYS.indexOf(a.group) - BOOK_GROUP_KEYS.indexOf(b.group) || a.name.localeCompare(b.name));
      return { from, to, sheet, pl, trial };
    });
  }
  ledger(raw: unknown, most = ROWS) {
    whole(VIEW);
    const { account } = parse(z.object({ account: Code }), raw);
    return this.db.tenant(async (tx) => {
      const s = await setupOf(tx), { from, to } = this.range(s, raw), a = s.accounts.get(account);
      if (!a) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND', message: 'Choose an account from the list' });
      const { start, list } = await booksFrom(tx, s, from, to), profit = BOOK_GROUPS[a.group].side === 'income' || BOOK_GROUPS[a.group].side === 'expense';
      // Income and costs start again from zero every financial year.
      const l = profit ? ledger(list.filter((x) => x.day >= fyStart(from)), account, from, to) : ledger(list, account, from, to, start.get(account) ?? 0);
      return { account: a, from, to, ...l, more: l.rows.length > most, rows: l.rows.slice(0, most).map((r) => ({ ...r, other: r.other.map((c) => s.accounts.get(c)?.name ?? c) })) };
    });
  }
  daybook(raw: unknown, most = ROWS) {
    whole(VIEW);
    return this.db.tenant(async (tx) => {
      const s = await setupOf(tx), { from, to } = this.range(s, raw), { list } = await booksFrom(tx, s, from, to), rows = list.filter((x) => x.day >= from && x.day <= to).sort(byDay).reverse();
      return { from, to, total: rows.length, more: rows.length > most, rows: rows.slice(0, most).map((x) => ({ key: x.key, day: x.day, kind: x.kind, ref: x.ref, text: x.text, party: x.party ?? null, link: x.link ?? null, lines: x.lines.map((l) => ({ code: l.a, name: s.accounts.get(l.a)?.name ?? l.a, paise: l.p })) })) };
    });
  }

  async csv(kind: string, raw: unknown) {
    if (kind === 'ledger') {
      const l = await this.ledger(raw, CSV_ROWS);
      return toCsv([[l.account.name, `${l.from} to ${l.to}`], ['Date', 'What', 'Number', 'Who', 'Details', 'Other account', 'Debit', 'Credit', 'Balance'], [l.from, 'Opening balance', '', '', '', '', '', '', rupees(l.openingPaise)], ...l.rows.map((r) => [r.day, POSTING_KINDS[r.kind], r.ref, r.party, r.text, r.other.join(', '), r.paise > 0 ? rupees(r.paise) : '', r.paise < 0 ? rupees(-r.paise) : '', rupees(r.balancePaise)]), [l.to, 'Closing balance', '', '', '', '', '', '', rupees(l.closingPaise)]]);
    }
    if (kind === 'daybook') {
      const d = await this.daybook(raw, CSV_ROWS);
      return toCsv([['Date', 'What', 'Number', 'Who', 'Details', 'Account', 'Debit', 'Credit'], ...d.rows.flatMap((x) => x.lines.map((l) => [x.day, POSTING_KINDS[x.kind], x.ref, x.party, x.text, l.name, l.paise > 0 ? rupees(l.paise) : '', l.paise < 0 ? rupees(-l.paise) : '']))]);
    }
    const r = await this.report(raw), parts = (l: typeof r.sheet.assets) => l.flatMap((g) => [[g.label, '', rupees(g.paise)], ...g.rows.map((x) => ['', x.name, rupees(x.paise)])]);
    if (kind === 'trial') return toCsv([['Group', 'Account', 'Opening', 'Debit', 'Credit', 'Closing'], ...r.trial.map((x) => [BOOK_GROUPS[x.group].label, x.name, rupees(x.openingPaise), rupees(x.debitPaise), rupees(x.creditPaise), rupees(x.closingPaise)])]);
    if (kind === 'pl') return toCsv([['Profit and loss', `${r.from} to ${r.to}`], ['Income'], ...parts(r.pl.income), ['Income in all', '', rupees(r.pl.incomePaise)], ['Costs'], ...parts(r.pl.expense), ['Costs in all', '', rupees(r.pl.expensePaise)], [r.pl.profitPaise < 0 ? 'Loss' : 'Profit', '', rupees(Math.abs(r.pl.profitPaise))]]);
    if (kind === 'sheet') return toCsv([['Balance sheet', r.to], ['What the business has'], ...parts(r.sheet.assets), ['In all', '', rupees(r.sheet.assetsPaise)], ['Where it came from'], ...parts(r.sheet.liabilities), ['In all', '', rupees(r.sheet.liabilitiesPaise)]]);
    throw new NotFoundException({ code: 'REPORT_NOT_FOUND', message: 'Report not found' });
  }

  // ── Look at this first ──

  checks() {
    whole(VIEW);
    return this.db.tenant(async (tx) => {
      const s = await setupOf(tx), { start, list } = await booksFrom(tx, s, today(), today()), now = balancesOf(list, null, today(), start), out: { key: string; paise?: number; count?: number; name?: string; day?: string }[] = [];
      if (!(await tx.booksEntry.count({ where: { kind: 'opening', isVoided: false } }))) out.push({ key: 'opening' });
      for (const [code, a] of s.accounts) if (a.money && (now.get(code) ?? 0) < 0) out.push({ key: 'negative', name: a.name, paise: now.get(code)! });
      const advance = -(now.get('customer_advance') ?? 0); if (advance > 0) out.push({ key: 'advance', paise: advance });
      const open = await tx.bankLine.count({ where: { status: 'open' } }); if (open) out.push({ key: 'bank', count: open });
      const stock = await tx.stockLevel.count({ where: { onHand: { gt: 0 } } }), month = dayBefore(`${today().slice(0, 7)}-01`);
      if (stock && !(await tx.booksEntry.count({ where: { isVoided: false, kind: { in: ['stock', 'opening'] }, day: { gte: `${dayBefore(`${month.slice(0, 7)}-01`).slice(0, 7)}-01` } } }))) out.push({ key: 'stock', count: stock });
      if (s.setting.payroll && (await tx.payrollRun.count({ where: { status: { in: ['approved', 'paid'] } } }))) for (const c of await tx.expenseCategory.findMany({ where: { name: { contains: 'salar', mode: 'insensitive' } }, select: { id: true, name: true } })) if (s.map.category(c.id) === `cat:${c.id}` && list.some((x) => x.kind === 'expense' && x.lines.some((l) => l.a === `cat:${c.id}`))) out.push({ key: 'salaries', name: c.name });
      const next = this.nextClose(s); if (next < today()) out.push({ key: 'close', day: next });
      for (const c of await tx.booksClose.findMany({ where: { reopenedAt: null }, orderBy: { closesOn: 'asc' } })) if ((await this.drift(tx, s, c)).length) { out.push({ key: 'changed', day: c.closesOn }); break; }
      return out;
    });
  }
  private async drift(tx: Tx, s: Setup, c: { closesOn: string; balances: Prisma.JsonValue }) {
    const { start, list } = await booksFrom(tx, s, c.closesOn, c.closesOn), now = carryOver(balancesOf(list, null, c.closesOn, start), s.accounts), then = toMap(c.balances);
    return [...new Set([...now.keys(), ...then.keys()])].filter((a) => (now.get(a) ?? 0) !== (then.get(a) ?? 0)).map((a) => ({ name: s.accounts.get(a)?.name ?? a, thenPaise: then.get(a) ?? 0, nowPaise: now.get(a) ?? 0 }));
  }

  // ── Closing a year ──

  /** 31 March of the first year that is still open. */
  private nextClose(s: Setup) { const first = s.closedOn ? new Date(Date.parse(s.closedOn) + 86_400_000).toISOString().slice(0, 10) : s.setting.startsOn; return `${Number(fyStart(first).slice(0, 4)) + 1}-03-31`; }
  years() {
    whole(VIEW);
    return this.db.tenant(async (tx) => {
      const s = await setupOf(tx), rows = await tx.booksClose.findMany({ orderBy: [{ closesOn: 'desc' }, { createdAt: 'desc' }] }), next = this.nextClose(s), people = new Map((await tx.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.createdById, r.reopenedById ?? '']) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const closes = [];
      for (const r of rows) closes.push({ id: r.id, closesOn: r.closesOn, createdAt: r.createdAt, createdBy: people.get(r.createdById) ?? null, reopenedAt: r.reopenedAt, reopenedBy: r.reopenedById ? people.get(r.reopenedById) ?? null : null, changed: r.reopenedAt ? [] : await this.drift(tx, s, r) });
      if (next >= today()) return { closes, next: { closesOn: next, ready: false as const } };
      const { start, list } = await booksFrom(tx, s, next, next), all = balancesOf(list, null, next, start), year = balancesOf(list, fyStart(next), next);
      return { closes, next: { closesOn: next, ready: true as const, profitPaise: balanceSheet(all, year, s.accounts).profitPaise, openLines: await tx.bankLine.count({ where: { status: 'open', day: { lte: next } } }), stockWritten: !!(await tx.booksEntry.count({ where: { kind: 'stock', day: next, isVoided: false } })), hasStock: (await tx.stockLevel.count({ where: { onHand: { gt: 0 } } })) > 0, hasOpening: (await tx.booksEntry.count({ where: { kind: 'opening', isVoided: false } })) > 0 } };
    });
  }
  close(body: unknown) {
    whole(MANAGE);
    const { closesOn } = parse(z.object({ closesOn: Day }).strict(), body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const s = await setupOf(tx);
      if (closesOn !== this.nextClose(s)) throw new ConflictException({ code: 'NOT_THE_NEXT_YEAR', message: 'Years are closed one after the other' });
      if (closesOn >= today()) refuse('YEAR_NOT_OVER', 'This year is not over yet');
      const { start, list } = await booksFrom(tx, s, closesOn, closesOn), balances = Object.fromEntries(carryOver(balancesOf(list, null, closesOn, start), s.accounts));
      if (Object.values(balances).reduce((n, p) => n + p, 0)) throw new BadRequestException({ code: 'NOT_EQUAL', message: 'Debit and credit must be the same' });
      const row = await tx.booksClose.create({ data: { tenantId: tenantId(), closesOn, balances, createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'books_close', entityId: row.id, action: 'books_close.closed', newValue: { closesOn, balances } });
      return { ok: true };
    });
  }
  reopen(body: unknown) {
    whole(MANAGE);
    const { reason } = parse(Reason, body);
    return this.db.tenant(async (tx) => {
      await lockBooks(tx);
      const row = await lastClose(tx, '9999');
      if (!row) throw new NotFoundException({ code: 'NO_CLOSED_YEAR', message: 'No year is closed' });
      await tx.booksClose.update({ where: { id: row.id }, data: { reopenedAt: new Date(), reopenedById: auth().userId } });
      await this.db.audit(tx, { entity: 'books_close', entityId: row.id, action: 'books_close.reopened', oldValue: { closesOn: row.closesOn, balances: row.balances }, newValue: { reason } });
      return { ok: true };
    });
  }
}

const file = (name: string) => ({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
export const BooksRoutes = controller({ prefix: 'api/v1/books', feature: 'svc.books', create: (get) => new BooksController(get(DbService)) }, (r, c) => {
  r.get('', { perm: VIEW }, () => c.start());
  r.post('start', { perm: MANAGE }, (req) => c.begin(req.body));
  r.put('settings', { perm: MANAGE }, (req) => c.saveSetting(req.body));
  r.get('checks', { perm: VIEW }, () => c.checks());
  r.post('accounts', { perm: MANAGE }, (req) => c.addAccount(req.body));
  r.patch('accounts/:id', { perm: MANAGE }, (req) => c.editAccount(param(req, 'id'), req.body));
  r.get('entries', { perm: VIEW }, (req) => c.entries(query(req)));
  r.post('entries', { perm: MANAGE }, (req) => c.addEntry(req.body));
  r.post('entries/:id/void', { perm: MANAGE }, (req) => c.voidEntry(param(req, 'id'), req.body));
  r.get('opening', { perm: VIEW }, () => c.openingHint());
  r.put('opening', { perm: MANAGE }, (req) => c.saveOpening(req.body));
  r.get('stock-value', { perm: VIEW }, () => c.stockValue());
  r.get('report', { perm: VIEW }, (req) => c.report(query(req)));
  r.get('ledger', { perm: VIEW }, (req) => c.ledger(query(req)));
  r.get('daybook', { perm: VIEW }, (req) => c.daybook(query(req)));
  r.get('years', { perm: VIEW }, () => c.years());
  r.post('close', { perm: MANAGE }, (req) => c.close(req.body));
  r.post('reopen', { perm: MANAGE }, (req) => c.reopen(req.body));
  for (const kind of ['ledger', 'daybook', 'trial', 'pl', 'sheet']) r.get(`${kind}.csv`, { perm: VIEW, headers: file(`${kind}.csv`) }, (req) => c.csv(kind, query(req)));
});
