'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { askConfirm, askText } from '@/components/Dialogs';
import { Icon } from '@/components/Icon';
import { useShell } from '@/components/AppShell';
import { api, ApiError } from '@/lib/api';
import { cellToFieldValue, groupRows, matchOption, parsePasted, placePaste, toPasteText } from '@ubos/shared';

type Entity = 'lead' | 'customer';
interface Opt { value: string; label: string; pipelineId?: string }
interface Col { key: string; label: string; type: string; editable: boolean; why?: string; options?: Opt[] }
type Row = Record<string, any> & { id: string };
interface GridLayout { frozen: number; groupBy: string | null; widths: Record<string, number> }
interface View { id: string; name: string; isMine: boolean; owner: string | null; workspaceId: string | null; layout: string; entity: Entity; columns: string[]; grid: GridLayout | null; query: { q?: string; sort?: string; listId?: string } }
interface ListRow { id: string; name: string; isArchived: boolean }
type CellState = { saving?: boolean; error?: string };
type Pos = { r: number; c: number };

const SORTS: [string, string][] = [['created_desc', 'Newest first'], ['created_asc', 'Oldest first'], ['activity_desc', 'Recently worked'], ['followup_asc', 'Next follow-up'], ['score_desc', 'Highest score']];
const DEFAULT_LEAD_COLS = ['customerCode', 'name', 'mobile', 'stageId', 'status', 'ownerId', 'city', 'nextFollowUpAt'];
const DEFAULT_CUSTOMER_COLS = ['code', 'name', 'mobile', 'email', 'city', 'workspaces', 'leadCount', 'primaryRm'];
const NUM_W = 46;
const widthOf = (c: Col, widths: Record<string, number>) => widths[c.key] ?? (c.key === 'name' ? 200 : c.type === 'datetime' ? 170 : c.type === 'number' ? 100 : 160);
const istStamp = (v: string) => new Date(v).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** The stored value of a cell. */
function rawOf(row: Row, c: Col): unknown {
  if (c.key.startsWith('cf:')) return row.customFields?.[c.key.slice(3)];
  return row[c.key];
}
/** What the cell shows (and what is copied). */
function textOf(row: Row, c: Col): string {
  if (c.key === 'stageId') return row.stage ?? '';
  if (c.key === 'ownerId') return row.owner ?? '';
  const v = rawOf(row, c);
  if (v === null || v === undefined || v === '') return '';
  if (c.key === 'status') return c.options?.find((o) => o.value === v)?.label ?? String(v);
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (c.type === 'datetime') return istStamp(String(v));
  if (c.type === 'date') { const [y, m, d] = String(v).split('-'); return d ? `${d}/${m}/${y}` : String(v); }
  if (c.type === 'currency' && typeof v === 'number') return `₹${v.toLocaleString('en-IN')}`;
  return String(v);
}

export default function GridRoute() {
  return <Suspense fallback={null}><GridPage /></Suspense>;
}

function GridPage() {
  const params = useSearchParams();
  const router = useRouter();
  const { me, can, version } = useShell();
  const entity: Entity = params.get('entity') === 'customer' ? 'customer' : 'lead';
  const [cols, setCols] = useState<Col[]>([]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [shownKeys, setShownKeys] = useState<string[]>([]);
  const [layout, setLayout] = useState<GridLayout>({ frozen: 2, groupBy: null, widths: {} });
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('created_desc');
  const [listId, setListId] = useState(params.get('listId') ?? '');
  const [lists, setLists] = useState<ListRow[]>([]);
  const [views, setViews] = useState<View[]>([]);
  const [activeView, setActiveView] = useState('');
  const [anchor, setAnchor] = useState<Pos | null>(null);
  const [focus, setFocus] = useState<Pos | null>(null);
  const [editing, setEditing] = useState<{ r: number; c: number; text: string } | null>(null);
  const [cells, setCells] = useState<Record<string, CellState>>({});
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [showCols, setShowCols] = useState(false);
  const [extra, setExtra] = useState<{ rows: string[][]; startCol: number } | null>(null);
  const [msg, setMsg] = useState<{ type: 'error' | 'notice'; text: string } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const lastReq = useRef(0);

  const shown = useMemo(() => shownKeys.map((k) => cols.find((c) => c.key === k)).filter(Boolean) as Col[], [shownKeys, cols]);

  // Columns: what exists and what this person may change.
  useEffect(() => {
    setRows(null); setCells({}); setAnchor(null); setFocus(null); setEditing(null); setActiveView(''); setExtra(null);
    api<{ columns: Col[] }>(`/api/v1/grid/${entity === 'lead' ? 'leads' : 'customers'}/columns`)
      .then((r) => {
        setCols(r.columns);
        const def = entity === 'lead' ? DEFAULT_LEAD_COLS : DEFAULT_CUSTOMER_COLS;
        setShownKeys([...def.filter((k) => r.columns.some((c) => c.key === k)), ...(entity === 'lead' ? r.columns.filter((c) => c.key.startsWith('cf:')).slice(0, 4).map((c) => c.key) : [])]);
        setLayout({ frozen: typeof window !== 'undefined' && window.innerWidth < 640 ? 1 : 2, groupBy: null, widths: {} });
      })
      .catch((e) => setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }));
    api<View[]>(`/api/v1/views?entity=${entity}`).then((v) => setViews(v.filter((x) => x.layout === 'grid'))).catch(() => setViews([]));
    if (entity === 'lead') api<{ lists: ListRow[] }>('/api/v1/lists').then((r) => setLists(r.lists.filter((l) => !l.isArchived))).catch(() => setLists([]));
  }, [entity, version]);

  const load = useCallback(() => {
    const req = ++lastReq.current;
    let count = 0;
    const qs = new URLSearchParams([...(q ? [['q', q]] : []), ...(entity === 'lead' ? [['sort', sort], ...(listId ? [['listId', listId]] : [])] : [])] as [string, string][]).toString();
    api<Row[]>(entity === 'lead' ? `/api/v1/leads?${qs}` : `/api/v1/customers?${qs}`, { onHeaders: (h) => { count = Number(h.get('X-Total-Count') ?? 0); } })
      .then((r) => { if (req !== lastReq.current) return; setRows(r); setTotal(count || r.length); })
      .catch((e) => { if (req === lastReq.current) setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); });
  }, [entity, q, sort, listId]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load, version]);

  // Grouping and the flat list of visible rows (selection works on this list).
  const groupCol = shown.find((c) => c.key === layout.groupBy) ?? null;
  const groups = useMemo(() => (rows && groupCol ? groupRows(rows, (r) => textOf(r, groupCol)) : null), [rows, groupCol]);
  const flat = useMemo(() => (groups ? groups.flatMap((g) => (collapsed.has(g.group) ? [] : g.rows)) : rows ?? []), [groups, rows, collapsed]);

  const range = anchor && focus ? { r1: Math.min(anchor.r, focus.r), r2: Math.max(anchor.r, focus.r), c1: Math.min(anchor.c, focus.c), c2: Math.max(anchor.c, focus.c) } : null;
  const inRange = (r: number, c: number) => !!range && r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;
  const cellKey = (id: string, key: string) => `${id}|${key}`;

  /** Sends cell edits; values are checked here first, the server checks everything again. */
  async function save(edits: { row: Row; col: Col; text: string }[]) {
    const out: { id: string; field: string; value: unknown }[] = [];
    const local: Record<string, CellState> = {};
    for (const e of edits) {
      const k = cellKey(e.row.id, e.col.key);
      if (!e.col.editable) { local[k] = { error: e.col.why ?? 'Read-only' }; continue; }
      let value: unknown = e.text;
      if (e.col.key.startsWith('cf:')) {
        const r = cellToFieldValue({ type: e.col.type, options: (e.col.options ?? []).map((o) => o.value), label: e.col.label }, e.text);
        if ('error' in r) { local[k] = { error: r.error }; continue; }
        value = r.value;
      } else if (e.col.key === 'stageId') {
        value = e.col.options?.find((o) => o.pipelineId === e.row.pipelineId && (o.value === e.text || o.label.toLowerCase() === e.text.trim().toLowerCase()))?.value ?? e.text;
      } else if (e.col.options) {
        value = matchOption(e.col.options, e.text) ?? e.text;
      }
      local[k] = { saving: true };
      out.push({ id: e.row.id, field: e.col.key, value });
    }
    setCells((s) => ({ ...s, ...local }));
    if (!out.length) return;
    try {
      const res = await api<{ saved: number; failed: number; results: { id: string; field: string; ok: boolean; error?: string }[] }>(
        `/api/v1/grid/${entity === 'lead' ? 'leads' : 'customers'}/cells`, { method: 'POST', body: { edits: out } },
      );
      setCells((s) => {
        const n = { ...s };
        for (const r of res.results) n[cellKey(r.id, r.field)] = r.ok ? {} : { error: r.error };
        return n;
      });
      if (out.length > 1) setMsg({ type: res.failed ? 'error' : 'notice', text: `${res.saved} cell(s) saved${res.failed ? `, ${res.failed} refused (red cells; point at one to see why)` : ''}.` });
      else if (res.failed) setMsg({ type: 'error', text: res.results[0].error ?? 'Not saved' });
      load();
    } catch (e) {
      setCells((s) => { const n = { ...s }; for (const o of out) n[cellKey(o.id, o.field)] = { error: e instanceof ApiError ? e.message : 'Not saved' }; return n; });
    }
  }

  function startEdit(r: number, c: number, initial?: string) {
    const col = shown[c];
    const row = flat[r];
    if (!col || !row) return;
    if (!col.editable) { setMsg({ type: 'error', text: `${col.label}: ${col.why ?? 'read-only'}` }); return; }
    const current = col.key === 'stageId' ? row.stageId : col.key === 'ownerId' ? row.ownerId ?? '' : col.key === 'status' ? row.status ?? '' : col.type === 'date' ? String(rawOf(row, col) ?? '') : textOf(row, col);
    setEditing({ r, c, text: initial ?? current });
  }
  function commit(text: string, move: 'down' | 'right' | null = 'down') {
    if (!editing) return;
    const row = flat[editing.r];
    const col = shown[editing.c];
    const before = col.key === 'stageId' ? row.stageId : col.key === 'ownerId' ? row.ownerId ?? '' : col.key === 'status' ? row.status ?? '' : col.type === 'date' ? String(rawOf(row, col) ?? '') : textOf(row, col);
    setEditing(null);
    if (text !== before) save([{ row, col, text }]);
    if (move) moveTo({ r: Math.min(flat.length - 1, editing.r + (move === 'down' ? 1 : 0)), c: Math.min(shown.length - 1, editing.c + (move === 'right' ? 1 : 0)) }, false);
    gridRef.current?.focus();
  }
  function moveTo(p: Pos, extend: boolean) {
    const r = Math.max(0, Math.min(flat.length - 1, p.r));
    const c = Math.max(0, Math.min(shown.length - 1, p.c));
    setFocus({ r, c });
    if (!extend) setAnchor({ r, c });
    document.getElementById(`g-${r}-${c}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function onKey(e: React.KeyboardEvent) {
    if (editing || !focus) return;
    const { r, c } = focus;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      moveTo({ r: r + (k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0), c: c + (k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0) }, e.shiftKey);
    } else if (k === 'Tab') { e.preventDefault(); moveTo({ r, c: c + (e.shiftKey ? -1 : 1) }, false); }
    else if (k === 'Enter' || k === 'F2') { e.preventDefault(); startEdit(r, c); }
    else if ((k === 'Delete' || k === 'Backspace') && range) {
      e.preventDefault();
      const edits: { row: Row; col: Col; text: string }[] = [];
      for (let i = range.r1; i <= range.r2; i++) for (let j = range.c1; j <= range.c2; j++) if (shown[j].editable && textOf(flat[i], shown[j])) edits.push({ row: flat[i], col: shown[j], text: '' });
      if (edits.length) save(edits);
    } else if (k === 'Escape') { setAnchor(focus); }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const col = shown[c];
      if (col && !col.options && col.type !== 'checkbox' && col.type !== 'date') { e.preventDefault(); startEdit(r, c, k); }
    }
  }

  function onCopy(e: React.ClipboardEvent) {
    if (editing || !range) return;
    const out: string[][] = [];
    for (let i = range.r1; i <= range.r2; i++) {
      const line: string[] = [];
      for (let j = range.c1; j <= range.c2; j++) line.push(textOf(flat[i], shown[j]));
      out.push(line);
    }
    e.clipboardData.setData('text/plain', toPasteText(out));
    e.preventDefault();
  }

  function onPaste(e: React.ClipboardEvent) {
    if (editing || !focus) return;
    e.preventDefault();
    const block = parsePasted(e.clipboardData.getData('text/plain'));
    if (!block.length) return;
    const start = range ? { row: range.r1, col: range.c1 } : { row: focus.r, col: focus.c };
    // One copied cell pasted onto a selected range fills the whole range.
    const fill = block.length === 1 && block[0].length === 1 && range && (range.r2 > range.r1 || range.c2 > range.c1);
    const src = fill ? Array.from({ length: range!.r2 - range!.r1 + 1 }, () => Array.from({ length: range!.c2 - range!.c1 + 1 }, () => block[0][0])) : block;
    const placed = placePaste(src, start, { rows: flat.length, cols: shown.length }, (ci) => shown[ci].editable);
    if (placed.cells.length > 500) { setMsg({ type: 'error', text: 'Paste up to 500 cells at a time.' }); return; }
    save(placed.cells.map((x) => ({ row: flat[x.rowIndex], col: shown[x.colIndex], text: x.text })));
    if (placed.skipped) setMsg({ type: 'notice', text: `${placed.skipped} pasted cell(s) fell on read-only columns or past the last column and were left out.` });
    if (placed.extraRows.length && entity === 'lead' && can('crm.lead.import') && me.currentWorkspaceId) setExtra({ rows: placed.extraRows, startCol: start.col });
  }

  // ── column widths (drag the edge of a header) ──
  function resize(e: React.MouseEvent, col: Col) {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX;
    const startW = widthOf(col, layout.widths);
    const mv = (ev: MouseEvent) => setLayout((l) => ({ ...l, widths: { ...l.widths, [col.key]: Math.max(60, Math.min(600, startW + ev.clientX - startX)) } }));
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  }
  const lefts = useMemo(() => {
    const out: number[] = [];
    let x = NUM_W;
    shown.forEach((c, i) => { out.push(x); if (i < layout.frozen) x += widthOf(c, layout.widths); });
    return out;
  }, [shown, layout]);

  // ── views ──
  function applyView(v: View | null) {
    setActiveView(v?.id ?? '');
    if (!v) return;
    setShownKeys(v.columns.filter((k) => cols.some((c) => c.key === k)));
    setLayout({ frozen: v.grid?.frozen ?? 0, groupBy: v.grid?.groupBy ?? null, widths: v.grid?.widths ?? {} });
    setQ(v.query.q ?? ''); setSort(v.query.sort ?? 'created_desc'); setListId(v.query.listId ?? '');
  }
  async function saveView(existing?: View) {
    const name = existing ? existing.name : await askText('Name this grid view, e.g. "Follow-ups this week"');
    if (!name) return;
    const body = {
      name, entity, layout: 'grid', columns: shownKeys, grid: layout,
      workspaceId: entity === 'lead' ? me.currentWorkspaceId : null,
      query: entity === 'lead' ? { q, sort, ...(listId ? { listId } : {}) } : { q },
    };
    try {
      const v = await api<View>(existing ? `/api/v1/views/${existing.id}` : '/api/v1/views', { method: existing ? 'PATCH' : 'POST', body: existing ? { columns: body.columns, grid: body.grid, query: body.query } : body });
      const list = await api<View[]>(`/api/v1/views?entity=${entity}`);
      setViews(list.filter((x) => x.layout === 'grid'));
      setActiveView(v.id);
      setMsg({ type: 'notice', text: existing ? 'View updated.' : `Saved “${name}”.` });
    } catch (e) { setMsg({ type: 'error', text: e instanceof ApiError ? e.message : 'Failed' }); }
  }
  async function deleteView(v: View) {
    if (!(await askConfirm(`Remove the view “${v.name}”? The leads are not touched.`))) return;
    await api(`/api/v1/views/${v.id}`, { method: 'DELETE' }).catch(() => null);
    setViews((x) => x.filter((y) => y.id !== v.id));
    setActiveView('');
  }
  const view = views.find((v) => v.id === activeView);

  const moveCol = (k: string, d: -1 | 1) => setShownKeys((s) => {
    const i = s.indexOf(k); const j = i + d;
    if (i < 0 || j < 0 || j >= s.length) return s;
    const n = [...s]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });

  const renderRow = (row: Row, r: number) => (
    <tr key={row.id}>
      <td className="g-num g-frozen" style={{ left: 0 }}>
        <Link href={entity === 'lead' ? `/app/leads/${row.id}` : `/app/customers/${row.id}`} title="Open">{r + 1}</Link>
      </td>
      {shown.map((col, c) => {
        const st = cells[cellKey(row.id, col.key)];
        const isEditing = editing?.r === r && editing?.c === c;
        const frozen = c < layout.frozen;
        const cls = ['g-cell', inRange(r, c) ? 'sel' : '', focus?.r === r && focus?.c === c ? 'focus' : '', col.editable ? '' : 'ro', st?.error ? 'bad' : '', st?.saving ? 'saving' : '', frozen ? 'g-frozen' : '', frozen && c === layout.frozen - 1 ? 'g-edge' : ''].join(' ');
        return (
          <td key={col.key} id={`g-${r}-${c}`} className={cls} style={{ width: widthOf(col, layout.widths), maxWidth: widthOf(col, layout.widths), ...(frozen ? { left: lefts[c] } : {}) }}
            title={st?.error ?? (!col.editable ? col.why : undefined)}
            onMouseDown={(e) => { if (isEditing) return; if (e.shiftKey && anchor) setFocus({ r, c }); else { setAnchor({ r, c }); setFocus({ r, c }); } }}
            onMouseEnter={(e) => { if (e.buttons === 1 && anchor && !editing) setFocus({ r, c }); }}
            onDoubleClick={() => startEdit(r, c)}>
            {isEditing ? <Editor col={col} row={row} text={editing!.text} onDone={commit} onCancel={() => { setEditing(null); gridRef.current?.focus(); }} /> : <span className="g-text">{textOf(row, col)}</span>}
          </td>
        );
      })}
    </tr>
  );

  let rowIndex = 0;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Spreadsheet view</h1>
          <p className="muted small page-note">
            Work on {entity === 'lead' ? 'leads' : 'customers'} like a sheet: double-click or start typing to edit, Enter to save, arrows to move, Shift to select, Ctrl+C / Ctrl+V to copy and paste from Excel or Google Sheets.
            Every change follows the same rules and permissions as the {entity === 'lead' ? 'lead' : 'customer'} page.
          </p>
        </div>
        <div className="row">
          {can('crm.customer.view') && (
            <div className="chips">
              <button className={`chip ${entity === 'lead' ? 'on' : ''}`} onClick={() => router.replace('/app/grid')}>Leads</button>
              <button className={`chip ${entity === 'customer' ? 'on' : ''}`} onClick={() => router.replace('/app/grid?entity=customer')}>Customers</button>
            </div>
          )}
        </div>
      </div>
      {msg && <div className={msg.type} role="status" onClick={() => setMsg(null)}>{msg.text}</div>}
      {entity === 'lead' && !me.currentWorkspaceId && <div className="notice small">Showing all business lines: stage, status, owner and custom fields can be changed after you pick one business line at the top.</div>}

      <div className="g-toolbar">
        <select className="input" aria-label="Saved grid view" value={activeView} onChange={(e) => applyView(views.find((v) => v.id === e.target.value) ?? null)}>
          <option value="">{views.length ? 'Saved views…' : 'No saved views yet'}</option>
          {views.map((v) => <option key={v.id} value={v.id}>{v.name}{v.isMine ? '' : ` (by ${v.owner ?? '?'})`}</option>)}
        </select>
        <input className="input" placeholder={entity === 'lead' ? 'Search name, mobile, email…' : 'Search customers…'} value={q} onChange={(e) => setQ(e.target.value)} />
        {entity === 'lead' && <>
          <select className="input" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          {!!lists.length && <select className="input" aria-label="Lead list" value={listId} onChange={(e) => setListId(e.target.value)}>
            <option value="">All leads</option>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>}
        </>}
        <select className="input" aria-label="Group by" value={layout.groupBy ?? ''} onChange={(e) => { setCollapsed(new Set()); setLayout((l) => ({ ...l, groupBy: e.target.value || null })); }}>
          <option value="">No grouping</option>{shown.map((c) => <option key={c.key} value={c.key}>Group by {c.label}</option>)}
        </select>
        <select className="input" aria-label="Freeze columns" value={layout.frozen} onChange={(e) => setLayout((l) => ({ ...l, frozen: Number(e.target.value) }))}>
          {[0, 1, 2, 3, 4, 5].filter((n) => n <= shown.length).map((n) => <option key={n} value={n}>{n ? `Freeze ${n} column${n > 1 ? 's' : ''}` : 'No frozen columns'}</option>)}
        </select>
        <button className="btn outline sm" onClick={() => setShowCols((s) => !s)} aria-expanded={showCols}><Icon name="list" className="ic" /> Columns</button>
        {view?.isMine && <button className="btn ghost sm" onClick={() => saveView(view)}>Update view</button>}
        <button className="btn ghost sm" onClick={() => saveView()}>Save as view</button>
        {view?.isMine && <button className="btn ghost sm" onClick={() => deleteView(view)} aria-label="Remove view"><Icon name="trash" /></button>}
      </div>

      {showCols && (
        <div className="card g-cols">
          <div className="small muted" style={{ marginBottom: 8 }}>Tick the columns to show; arrows change the order. Locked columns (🔒) can be seen but not changed by you.</div>
          <div className="g-col-list">
            {[...shown, ...cols.filter((c) => !shownKeys.includes(c.key))].map((c) => {
              const on = shownKeys.includes(c.key);
              return (
                <div key={c.key} className="g-col-item">
                  <label><input type="checkbox" checked={on} onChange={() => setShownKeys((s) => (on ? s.filter((k) => k !== c.key) : [...s, c.key]))} /> {c.label}{!c.editable && <span title={c.why}> 🔒</span>}</label>
                  {on && <span className="row" style={{ gap: 2 }}>
                    <button className="btn ghost sm" aria-label={`Move ${c.label} left`} onClick={() => moveCol(c.key, -1)}><Icon name="up" /></button>
                    <button className="btn ghost sm" aria-label={`Move ${c.label} right`} onClick={() => moveCol(c.key, 1)}><Icon name="down" /></button>
                  </span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {extra && (
        <PasteNewRows rows={extra.rows} cols={shown.slice(extra.startCol)} onClose={() => setExtra(null)} onDone={(text) => { setExtra(null); setMsg({ type: 'notice', text }); load(); }} />
      )}

      {!rows ? <div className="card muted">Loading…</div> : !rows.length ? (
        <div className="card empty">{q || listId ? 'Nothing matches.' : entity === 'lead' ? 'No leads in this business line yet.' : 'No customers yet.'}</div>
      ) : (
        <>
          <div className="small muted" style={{ margin: '4px 0 6px' }}>
            {total > rows.length ? `Showing the first ${rows.length} of ${total.toLocaleString('en-IN')}. Search or pick a list to narrow down.` : `${rows.length} ${entity === 'lead' ? 'lead' : 'customer'}${rows.length === 1 ? '' : 's'}`}
            {range && (range.r2 > range.r1 || range.c2 > range.c1) && ` · ${(range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1)} cells selected`}
          </div>
          <div className="g-wrap" ref={gridRef} tabIndex={0} onKeyDown={onKey} onCopy={onCopy} onPaste={onPaste} role="grid" aria-label={`${entity === 'lead' ? 'Leads' : 'Customers'} spreadsheet`}>
            <table className="g-table">
              <thead>
                <tr>
                  <th className="g-num g-frozen" style={{ left: 0 }}>#</th>
                  {shown.map((c, i) => (
                    <th key={c.key} className={`${i < layout.frozen ? 'g-frozen' : ''} ${i === layout.frozen - 1 ? 'g-edge' : ''}`} style={{ width: widthOf(c, layout.widths), ...(i < layout.frozen ? { left: lefts[i] } : {}) }} title={c.why}>
                      {c.label}{!c.editable && <span className="g-lock" aria-label="read-only"> 🔒</span>}
                      <span className="g-resize" onMouseDown={(e) => resize(e, c)} aria-hidden="true" />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups ? groups.map((g) => {
                  const closed = collapsed.has(g.group);
                  const body = closed ? null : g.rows.map((row) => renderRow(row, rowIndex++));
                  return [
                    <tr key={`g:${g.group}`} className="g-group">
                      <td colSpan={shown.length + 1}>
                        <button className="btn ghost sm" onClick={() => setCollapsed((s) => { const n = new Set(s); if (closed) n.delete(g.group); else n.add(g.group); return n; })} aria-expanded={!closed}>
                          {closed ? '▸' : '▾'} {groupCol!.label}: <b>{g.group}</b> <span className="badge grey">{g.rows.length}</span>
                        </button>
                      </td>
                    </tr>,
                    body,
                  ];
                }) : flat.map((row, r) => renderRow(row, r))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

/** The editor inside a cell: a pick list for choices, a date box for dates, otherwise a text box. */
function Editor({ col, row, text, onDone, onCancel }: { col: Col; row: Row; text: string; onDone: (t: string, move?: 'down' | 'right' | null) => void; onCancel: () => void }) {
  const [v, setV] = useState(text);
  const ref = useRef<HTMLInputElement>(null);
  const sel = useRef<HTMLSelectElement>(null);
  useEffect(() => { sel.current?.focus(); const i = ref.current; if (i) { i.focus(); if (i.type === 'text') i.setSelectionRange(v.length, v.length); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
    else if (e.key === 'Enter') { e.preventDefault(); onDone(v, 'down'); }
    else if (e.key === 'Tab') { e.preventDefault(); onDone(v, 'right'); }
    e.stopPropagation();
  };
  let opts: Opt[] | null = null;
  if (col.key === 'stageId') opts = (col.options ?? []).filter((o) => o.pipelineId === row.pipelineId);
  else if (col.type === 'checkbox') opts = [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }];
  else if (col.type === 'dropdown' || col.key === 'status' || col.key === 'ownerId') opts = col.options ?? [];
  if (opts) {
    return (
      <select ref={sel} className="g-editor" value={v} aria-label={col.label} onKeyDown={keys} onBlur={() => onDone(v, null)} onChange={(e) => { setV(e.target.value); onDone(e.target.value, null); }}>
        {col.key !== 'stageId' && col.key !== 'ownerId' && <option value="">—</option>}
        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }
  return (
    <input ref={ref} className="g-editor" aria-label={col.label} type={col.type === 'date' ? 'date' : 'text'} value={v}
      placeholder={col.type === 'multiselect' ? (col.options ?? []).map((o) => o.value).join(', ') : undefined}
      onChange={(e) => setV(e.target.value)} onKeyDown={keys} onBlur={() => onDone(v, null)} />
  );
}

const IMPORT_KEY: Record<string, string> = { name: 'name', mobile: 'mobile', email: 'email', city: 'city', status: 'status', stageId: 'stage' };

/** Rows pasted below the last row become new leads through the normal import (preview first, same checks). */
function PasteNewRows({ rows, cols, onClose, onDone }: { rows: string[][]; cols: Col[]; onClose: () => void; onDone: (text: string) => void }) {
  const { me } = useShell();
  const [settings, setSettings] = useState<{ pipelines: { id: string; name: string }[]; sources: { value?: string; label: string }[] } | null>(null);
  const [source, setSource] = useState('');
  const [preview, setPreview] = useState<{ summary: { total: number; new: number; linked: number; duplicates: number; errors: number; willImport: number }; rows: { row: number; status: string; message?: string }[] } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!me.currentWorkspaceId) return;
    api(`/api/v1/workspaces/${me.currentWorkspaceId}/settings`).then((s) => { setSettings(s); setSource(s.sources.find((x: { value?: string }) => x.value === 'manual')?.value ?? s.sources[0]?.value ?? ''); }).catch((e) => setErr(e.message));
  }, [me.currentWorkspaceId]);
  const keyOf = (c: Col) => (c.key.startsWith('cf:') ? c.key : IMPORT_KEY[c.key]);
  const mapped = cols.map((c) => ({ col: c, key: keyOf(c) }));
  const records = rows.map((r) => {
    const o: Record<string, string> = {};
    mapped.forEach((m, i) => {
      if (!m.key || r[i] === undefined) return;
      // Stage and status are matched by name; the pasted text is what the grid showed.
      o[m.key] = r[i];
    });
    return o;
  });
  const body = () => ({ fileName: 'pasted into spreadsheet view', pipelineId: settings!.pipelines[0].id, defaultSource: source, assign: { mode: 'me', userIds: [] }, skipDuplicates: true, rows: records });
  const run = async (step: 'preview' | 'commit') => {
    setBusy(true); setErr('');
    try {
      if (step === 'preview') setPreview(await api(`/api/v1/leads/import/preview`, { method: 'POST', body: body() }));
      else {
        const r = await api<{ created: number; linked: number; skipped: number; failed: number }>(`/api/v1/leads/import/commit`, { method: 'POST', body: body() });
        onDone(`${r.created + r.linked} new lead(s) added from the paste${r.skipped ? `, ${r.skipped} duplicate(s) skipped` : ''}${r.failed ? `, ${r.failed} with errors` : ''}.`);
      }
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
    setBusy(false);
  };
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <b>{rows.length} pasted row(s) go past the last row.</b> Add them as new leads in this business line, owned by you?
      <div className="small muted" style={{ margin: '6px 0' }}>
        Columns used: {mapped.filter((m) => m.key).map((m) => m.col.label).join(', ') || 'none'}{mapped.some((m) => !m.key) && ` · ignored: ${mapped.filter((m) => !m.key).map((m) => m.col.label).join(', ')}`}
      </div>
      {err && <div className="error">{err}</div>}
      {settings && (
        <div className="row">
          <label className="small">Source <select className="input" style={{ width: 'auto' }} value={source} onChange={(e) => { setSource(e.target.value); setPreview(null); }}>{settings.sources.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
          {!preview && <button className="btn sm" disabled={busy || !source} onClick={() => run('preview')}>Check rows</button>}
          {preview && <>
            <span className="small">{preview.summary.willImport} ready · {preview.summary.duplicates} duplicate · {preview.summary.errors} with errors</span>
            <button className="btn sm" disabled={busy || !preview.summary.willImport} onClick={() => run('commit')}>Add {preview.summary.willImport} lead(s)</button>
          </>}
          <button className="btn ghost sm" onClick={onClose}>Cancel</button>
        </div>
      )}
      {preview && preview.rows.some((r) => r.status === 'error') && (
        <ul className="small" style={{ margin: '8px 0 0' }}>{preview.rows.filter((r) => r.status === 'error').slice(0, 10).map((r) => <li key={r.row}>Row {r.row - 1}: {r.message}</li>)}</ul>
      )}
    </div>
  );
}
