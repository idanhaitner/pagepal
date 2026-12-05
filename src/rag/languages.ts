/** Languages the premium plan answers in. One server-side list; the widget mirrors the codes in its own `LANGS`. */
export const SUPPORTED_LANGS = ['en', 'es', 'fr', 'de', 'pt', 'it', 'nl', 'ar'] as const;
export type SupportedLang = (typeof SUPPORTED_LANGS)[number];

/** English names of the supported languages, in the same order. */
export const SUPPORTED_NAMES: Record<SupportedLang, string> = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', it: 'Italian', nl: 'Dutch', ar: 'Arabic',
};

/** "English, Spanish, ..., Arabic" for the prompt. */
export const supportedNamesList = (): string => SUPPORTED_LANGS.map((c) => SUPPORTED_NAMES[c]).join(', ');

/** Each supported language's own-language names of the supported languages, in SUPPORTED_LANGS order. */
const LOCAL_NAMES: Record<SupportedLang, string[]> = {
  en: ['English', 'Spanish', 'French', 'German', 'Portuguese', 'Italian', 'Dutch', 'Arabic'],
  es: ['inglés', 'español', 'francés', 'alemán', 'portugués', 'italiano', 'neerlandés', 'árabe'],
  fr: ['anglais', 'espagnol', 'français', 'allemand', 'portugais', 'italien', 'néerlandais', 'arabe'],
  de: ['Englisch', 'Spanisch', 'Französisch', 'Deutsch', 'Portugiesisch', 'Italienisch', 'Niederländisch', 'Arabisch'],
  pt: ['inglês', 'espanhol', 'francês', 'alemão', 'português', 'italiano', 'holandês', 'árabe'],
  it: ['inglese', 'spagnolo', 'francese', 'tedesco', 'portoghese', 'italiano', 'olandese', 'arabo'],
  nl: ['Engels', 'Spaans', 'Frans', 'Duits', 'Portugees', 'Italiaans', 'Nederlands', 'Arabisch'],
  ar: ['الإنجليزية', 'الإسبانية', 'الفرنسية', 'الألمانية', 'البرتغالية', 'الإيطالية', 'الهولندية', 'العربية'],
};
const SENTENCE: Record<SupportedLang, (head: string, last: string) => string> = {
  en: (h, l) => `I can answer in ${h} and ${l}.`,
  es: (h, l) => `Puedo responder en ${h} y ${l}.`,
  fr: (h, l) => `Je peux répondre en ${h} et ${l}.`,
  de: (h, l) => `Ich kann auf ${h} und ${l} antworten.`,
  pt: (h, l) => `Posso responder em ${h} e ${l}.`,
  it: (h, l) => `Posso rispondere in ${h} e ${l}.`,
  nl: (h, l) => `Ik kan antwoorden in ${h} en ${l}.`,
  ar: (h, l) => `يمكنني الإجابة بـ${h} و${l}.`,
};

/** The language names of `site` (a code; unknown codes fall back to English), in SUPPORTED_LANGS order. */
export const localizedNames = (site: string): string[] => LOCAL_NAMES[(SUPPORTED_LANGS as readonly string[]).includes(site) ? (site as SupportedLang) : 'en'];

/** One fixed sentence in the site language naming every supported language. Built only from constants: no visitor text. */
export function supportedLanguagesSentence(site: string): string {
  const code = ((SUPPORTED_LANGS as readonly string[]).includes(site) ? site : 'en') as SupportedLang;
  const names = LOCAL_NAMES[code];
  const sep = code === 'ar' ? '، ' : ', ';
  return SENTENCE[code](names.slice(0, -1).join(sep), names[names.length - 1]!);
}
