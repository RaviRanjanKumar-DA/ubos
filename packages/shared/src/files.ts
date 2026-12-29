/** Shared files and folders (8.29): who may do what, names, and which files stay out. */

export const FOLDER_LEVELS = { view: 'Can look and download', edit: 'Can add and change', manage: 'Can also share' } as const;
export type FolderLevel = keyof typeof FOLDER_LEVELS;
const RANK: Record<FolderLevel, number> = { view: 1, edit: 2, manage: 3 };
export const atLeast = (have: FolderLevel | null, need: FolderLevel) => !!have && RANK[have] >= RANK[need];

export const FILES = {
  maxBytes: 200 * 1024 * 1024, chunkBytes: 4 * 1024 * 1024, versions: 10, binDays: 30, depth: 10, linkDays: 7, maxLinkDays: 365, passwordTries: 20,
  /** New files are refused when the server itself has less room than this. */
  keepFree: 1024 * 1024 * 1024,
} as const;

export interface FolderShare { kind: 'user' | 'team' | 'role'; refId: string; level: FolderLevel }
export interface FolderViewer { userId: string; teamId: string | null; roleIds: string[] }
/** The right of a person in a top folder; everything below follows it. The owner can always do everything. */
export function folderLevel(f: { ownerId: string; everyone: string | null }, shares: FolderShare[], me: FolderViewer): FolderLevel | null {
  if (f.ownerId === me.userId) return 'manage';
  const hits = shares.filter((s) => (s.kind === 'user' ? s.refId === me.userId : s.kind === 'team' ? s.refId === me.teamId : me.roleIds.includes(s.refId))).map((s) => s.level);
  if (f.everyone === 'view' || f.everyone === 'edit') hits.push(f.everyone);
  return hits.reduce<FolderLevel | null>((best, l) => (!best || RANK[l] > RANK[best] ? l : best), null);
}

/** Keeps Hindi and other letters; takes out what breaks on a computer or tricks the eye (invisible and right-to-left marks). */
export function safeItemName(name: string): string {
  const s = name.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (s.length <= 150) return s;
  const ext = s.match(/\.[A-Za-z0-9]{1,8}$/)?.[0] ?? '';
  return s.slice(0, 150 - ext.length).trimEnd() + ext;
}
/** "offer.pdf" next to another "offer.pdf" becomes "offer (2).pdf". Upper and lower case count as the same, as on a computer. */
export function freeName(name: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const ext = name.match(/\.[A-Za-z0-9]{1,8}$/)?.[0] ?? '', base = name.slice(0, name.length - ext.length);
  for (let i = 2; ; i++) { const n = `${base} (${i})${ext}`; if (!used.has(n.toLowerCase())) return n; }
}

// Programs and scripts: nobody shares an offer letter as .exe, but viruses travel that way.
const PROGRAMS = new Set('exe msi msix bat cmd com scr pif cpl dll sys lnk reg vbs vbe js jse mjs wsf wsh hta ps1 psm1 jar apk aab ipa dmg pkg deb rpm sh app iso img vhd vhdx html htm xhtml shtml svg mht mhtml swf chm docm xlsm pptm dotm xltm one url scf'.split(' '));
export const fileExt = (name: string) => name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1].toLowerCase() ?? '';
/** Why this file is refused, or null. `head` is the beginning of the file: a program renamed to .pdf stays a program. */
export function fileRefused(name: string, head?: Uint8Array): string | null {
  const program = 'Programs, scripts and web pages cannot be shared here. Put them in a ZIP file if you must.';
  if (PROGRAMS.has(fileExt(name))) return program;
  if (!head?.length) return null;
  const is = (...b: number[]) => b.every((v, i) => head[i] === v);
  return is(0x4d, 0x5a) || is(0x7f, 0x45, 0x4c, 0x46) || is(0x23, 0x21) || is(0xca, 0xfe, 0xba, 0xbe) || is(0xcf, 0xfa, 0xed, 0xfe) || is(0x4c, 0, 0, 0, 1, 0x14, 2, 0) ? program : null;
}

const KINDS: Record<string, string> = { pdf: 'PDF', doc: 'Document', docx: 'Document', odt: 'Document', txt: 'Text', rtf: 'Document', xls: 'Table', xlsx: 'Table', ods: 'Table', csv: 'Table', ppt: 'Slides', pptx: 'Slides', odp: 'Slides', jpg: 'Picture', jpeg: 'Picture', png: 'Picture', webp: 'Picture', gif: 'Picture', heic: 'Picture', psd: 'Picture', ai: 'Picture', mp4: 'Video', mov: 'Video', webm: 'Video', mp3: 'Sound', wav: 'Sound', m4a: 'Sound', zip: 'ZIP', rar: 'ZIP', '7z': 'ZIP' };
export const fileKind = (name: string) => KINDS[fileExt(name)] ?? 'File';
/** What a browser may show by itself. Nothing in this list can run a script. */
const SHOW: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', txt: 'text/plain;charset=utf-8' };
export const previewType = (name: string): string | null => SHOW[fileExt(name)] ?? null;

/** "12 KB", "3.4 MB", "1.2 GB". */
export function bytesText(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(n > 0 ? 1 : 0, Math.round(n / 1024))} KB`;
  const unit = n >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2, v = n / unit;
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${unit === 1024 ** 3 ? 'GB' : 'MB'}`;
}
