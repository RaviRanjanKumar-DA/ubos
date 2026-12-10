/**
 * Languages (slice 6.2). Screens: each person picks a language, else the organization's default. Messages: a customer
 * can have a preferred language; when a template is sent, the version of that template (same channel and name) in the
 * customer's language is used if one exists.
 */

export const LANGUAGES = {
  en: { name: 'English', native: 'English' },
  hi: { name: 'Hindi', native: 'हिन्दी' },
  mr: { name: 'Marathi', native: 'मराठी' },
  gu: { name: 'Gujarati', native: 'ગુજરાતી' },
  bn: { name: 'Bengali', native: 'বাংলা' },
  ta: { name: 'Tamil', native: 'தமிழ்' },
  te: { name: 'Telugu', native: 'తెలుగు' },
  kn: { name: 'Kannada', native: 'ಕನ್ನಡ' },
  ml: { name: 'Malayalam', native: 'മലയാളം' },
  pa: { name: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
} as const;
export type LanguageCode = keyof typeof LANGUAGES;
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as LanguageCode[];
/** Languages whose screens are translated so far; the others can still be set for customers and templates. */
export const SCREEN_LANGUAGES: LanguageCode[] = ['en', 'hi'];

export const isLanguage = (v: unknown): v is LanguageCode => typeof v === 'string' && v in LANGUAGES;

/** Base language of a template language code: "en_US" → "en", "hi" → "hi". */
export const baseLanguage = (code: string) => code.split(/[_-]/)[0].toLowerCase();

/** The screen language for a person: their own choice, else the organization's, else English. */
export function screenLanguage(user: string | null | undefined, org: string | null | undefined): LanguageCode {
  for (const l of [user, org]) if (l && SCREEN_LANGUAGES.includes(l as LanguageCode)) return l as LanguageCode;
  return 'en';
}

/**
 * Which version of a template to send. `chosen` is the template picked; `versions` are active templates with the same
 * channel and name. With a customer language, the exact version wins, then one with the same base language
 * (en_US for en); otherwise the chosen one is sent.
 */
export function pickTemplateVersion<T extends { id: string; language: string }>(chosen: T, versions: T[], customerLanguage: string | null | undefined): T {
  if (!customerLanguage) return chosen;
  const want = customerLanguage.toLowerCase();
  if (baseLanguage(chosen.language) === baseLanguage(want)) return chosen;
  return versions.find((v) => v.language.toLowerCase() === want) ?? versions.find((v) => baseLanguage(v.language) === baseLanguage(want)) ?? chosen;
}
