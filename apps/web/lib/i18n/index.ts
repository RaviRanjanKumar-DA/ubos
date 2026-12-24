import { hi } from './hi';
import { hiSurveys } from './hi-surveys';
import { hiBusiness } from './hi-business';
import { hiServices } from './hi-services';
import { hiBrand } from './hi-brand';
import { hiWebsite } from './hi-website';
import { hiReadySetup } from './hi-ready-setup';

/**
 * Screen translations (6.2). Texts are written in English in the code and looked up by that English text, so a missing
 * translation simply shows English. The language is set once before the app renders (AppShell, login page); changing
 * it reloads the page. Names, data and messages from the server stay as they are.
 */
const DICTS: Record<string, Record<string, string>> = { hi: { ...hi, ...hiSurveys, ...hiBusiness, ...hiServices } };
const DICTS: Record<string, Record<string, string>> = { hi: { ...hi, ...hiSurveys, ...hiBusiness, ...hiBrand } };
const DICTS: Record<string, Record<string, string>> = { hi: { ...hi, ...hiSurveys, ...hiBusiness, ...hiWebsite } };
const DICTS: Record<string, Record<string, string>> = { hi: { ...hi, ...hiSurveys, ...hiBusiness, ...hiReadySetup } };
const KEY = 'ubos.lang';
let current = 'en';

export function setLanguage(lang: string) {
  current = DICTS[lang] ? lang : 'en';
  if (typeof document !== 'undefined') document.documentElement.lang = current;
  try { localStorage.setItem(KEY, current); } catch { /* private window */ }
}
/** The language last used on this device (for the sign-in page). */
export function deviceLanguage() {
  try { return localStorage.getItem(KEY) ?? 'en'; } catch { return 'en'; }
}
export const language = () => current;

/** Translates an English screen text; {name} parts are filled from vars. */
export function t(text: string, vars?: Record<string, string | number>) {
  const out = DICTS[current]?.[text] ?? text;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : out;
}

/** For checks: English texts that have no translation in a language. */
export function missing(lang: string, texts: string[]) {
  const d = DICTS[lang] ?? {};
  return texts.filter((x) => !(x in d));
}
