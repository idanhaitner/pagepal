/** Languages the premium plan answers in. One server-side list; the widget mirrors the codes in its own `LANGS`. */
export const SUPPORTED_LANGS = ['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'ar'] as const;
export type SupportedLang = (typeof SUPPORTED_LANGS)[number];

/** English names of the supported languages, in the same order. */
export const SUPPORTED_NAMES: Record<SupportedLang, string> = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', it: 'Italian', nl: 'Dutch', ar: 'Arabic',
};

export const isSupportedLang = (code: string): code is SupportedLang => (SUPPORTED_LANGS as readonly string[]).includes(code);

/** "English, Spanish, ..., Arabic" for the prompt. */
export const supportedNamesList = (): string => SUPPORTED_LANGS.map((c) => SUPPORTED_NAMES[c]).join(', ');
