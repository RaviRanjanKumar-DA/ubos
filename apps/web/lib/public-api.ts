/** Address of the API for code that also runs on the server (lib/api is for the browser only). */
export const PUBLIC_API = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
