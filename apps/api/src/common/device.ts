/**
 * A short, readable name for the browser or app behind a user-agent string ("Chrome on Windows", "UBOS app on
 * Android"), used in sign-in alerts and to tell devices apart when an old session has no device id yet.
 */
export function deviceLabel(ua: string | null | undefined): string {
  const s = String(ua ?? '');
  if (!s) return 'Unknown device';
  const os = /Windows/i.test(s) ? 'Windows' : /iPhone|iPad|iOS/i.test(s) ? 'iPhone/iPad' : /Android/i.test(s) ? 'Android'
    : /Mac OS X|Macintosh/i.test(s) ? 'Mac' : /CrOS/i.test(s) ? 'Chromebook' : /Linux/i.test(s) ? 'Linux' : '';
  const app = /okhttp|UBOS-Android|Dalvik/i.test(s) ? 'UBOS app' : /UBOS-iOS|CFNetwork/i.test(s) ? 'UBOS app'
    : /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet'
    : /Firefox\//.test(s) ? 'Firefox' : /Chrome\/|CriOS/.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari'
    : /curl|node|python|axios|Go-http/i.test(s) ? 'Script or tool' : 'Browser';
  return os ? `${app} on ${os}` : app;
}
