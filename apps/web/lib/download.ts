import { api } from '@/lib/api';

/** Download a file from the API with the signed-in session (CSV exports, files). Shared by every page. */
export async function downloadFile(path: string, fileName: string, type = 'text/csv') {
  const body = await api<Blob | string>(path);
  const url = URL.createObjectURL(body instanceof Blob ? body : new Blob([body], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/** Error text from anything thrown by api(). */
export const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong');
