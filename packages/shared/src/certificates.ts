/** Certificates (8.4): how one looks, its number, and who has finished a course. */

export const CERTIFICATE_STYLES = { classic: 'Classic (double border)', modern: 'Modern (colour band)', simple: 'Simple (thin border)' } as const;
export type CertificateStyle = keyof typeof CERTIFICATE_STYLES;

export interface CertificateLook {
  style: CertificateStyle; color: string; showLogo: boolean;
  heading: string; intro: string; line: string;
  signer1: string | null; signer1Title: string | null; signer2: string | null; signer2Title: string | null;
}
export const DEFAULT_LOOK: CertificateLook = {
  style: 'classic', color: '#0f5c4c', showLogo: true, heading: 'Certificate of Completion', intro: 'This is to certify that', line: 'has successfully completed',
  signer1: null, signer1Title: null, signer2: null, signer2Title: null,
};

export const certificateNumber = (seq: number) => `C-${String(seq).padStart(5, '0')}`;

/** Letters and digits that are not mistaken for each other when typed from paper. */
export const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** A code as people type it: lower case, spaces and dashes are fine. Null when it cannot be a code. */
export function cleanCertificateCode(raw: string): string | null {
  const c = raw.toUpperCase().replace(/[\s-]/g, '');
  return c.length === 12 && [...c].every((x) => CODE_LETTERS.includes(x)) ? c : null;
}
export const showCertificateCode = (c: string) => c.replace(/(.{4})(?=.)/g, '$1-');

/** Progress in a course: a video counts when it was watched to the end. A course without videos is never "finished" by itself. */
export function courseProgress(videoIds: string[], completed: string[]) {
  const done = videoIds.filter((id) => completed.includes(id)).length;
  return { done, of: videoIds.length, finished: videoIds.length > 0 && done === videoIds.length };
}
