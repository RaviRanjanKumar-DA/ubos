/** Date and time in India, or null. */
export const istDateTime = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : null);

export const minutesText = (used: number, limit: number | null) => (limit === null ? `${used} (no limit)` : `${used} of ${limit}`);

/** "0120…, 0124…" (commas, spaces between numbers on new lines) → the list of numbers. */
export const splitNumbers = (text: string) => text.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
