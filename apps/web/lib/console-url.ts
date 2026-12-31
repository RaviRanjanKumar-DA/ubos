/**
 * Where the Platform Console lives. NEXT_PUBLIC_ADMIN_URL (e.g. https://admin.ubos.in, set at build time once the
 * console app runs on its own address) moves it out of the website; until then it stays at /console here.
 */
import { ADDRESSES } from './addresses';

const ADMIN = ADDRESSES.admin;

/** A console page: consoleUrl('/login') → https://admin.ubos.in/login, or /console/login inside the website. */
export const consoleUrl = (path = '/') => (ADMIN ? `${ADMIN}${path}` : `/console${path === '/' ? '' : path}`);
