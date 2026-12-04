// Every user-visible widget string, in 8 languages. All values reach the DOM through textContent / attributes only.
// `from` is a template ("{name}" = the business name) so each language can order the words naturally.

export const LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'he'] as const;
export type Lang = (typeof LANGS)[number];

const KEYS = [
  'hello', 'how', 'status', 'launcher', 'open', 'close', 'suggested', 'question', 'placeholder', 'send', 'typing',
  'email', 'emailBtn', 'thanks', 'hoFail', 'unavailable', 'rate', 'short', 'generic', 'notSure', 'biz', 'from', 'offTopic',
] as const;
export type Strings = Record<(typeof KEYS)[number], string>;

// One row per language, in KEYS order (keeps the bundle small; the test checks every row is complete).
const ROWS: Record<Lang, string[]> = {
  en: [
    'Hi! Ask me anything about us.',
    "I answer from this website's own pages and link the page I used, so you can check.",
    'Answers from this website', 'Support chat', 'Open support chat', 'Close chat', 'Suggested questions',
    'Your question', 'Ask a question', 'Send', 'Typing', 'Your email', 'Email me', "Thanks — we'll email you",
    "We couldn't send that. Please check your email address and try again.",
    "Our assistant is temporarily unavailable. Leave your email and we'll get back to you.",
    "You're sending messages too fast. Please try again in a few minutes.",
    'Please shorten your message and try again.', 'Something went wrong. Please try again.',
    "I'm not sure about that one. Leave your email and we'll get back to you.", 'this business', 'From {name}',
    'I can only help with questions about this website.',
  ],
  es: [
    '¡Hola! Pregúntame lo que quieras sobre nosotros.',
    'Respondo con las páginas de este sitio y enlazo la que uso.',
    'Respuestas de este sitio web', 'Chat de soporte', 'Abrir chat de soporte', 'Cerrar chat', 'Preguntas sugeridas',
    'Tu pregunta', 'Haz una pregunta', 'Enviar', 'Escribiendo', 'Tu correo electrónico', 'Escríbeme',
    'Gracias, te escribiremos por correo',
    'No se pudo enviar. Revisa tu correo e inténtalo de nuevo.',
    'Nuestro asistente no está disponible. Déjanos tu correo y te responderemos.',
    'Envías mensajes muy rápido. Inténtalo en unos minutos.',
    'Acorta tu mensaje e inténtalo de nuevo.', 'Algo ha salido mal. Inténtalo de nuevo.',
    'No estoy seguro de esa. Déjanos tu correo y te responderemos.', 'este negocio', 'De {name}',
    'Solo respondo preguntas sobre este sitio.',
  ],
  fr: [
    'Bonjour ! Posez-moi vos questions sur nous.',
    'Je réponds d’après les pages de ce site et j’indique la page utilisée.',
    'Réponses de ce site web', 'Chat d’assistance', 'Ouvrir le chat d’assistance', 'Fermer le chat',
    'Questions suggérées', 'Votre question', 'Posez une question', 'Envoyer', 'En train d’écrire',
    'Votre e-mail', 'Écrivez-moi', 'Merci, nous vous répondrons par e-mail',
    'Envoi impossible. Vérifiez votre adresse e-mail et réessayez.',
    'Assistant indisponible. Laissez votre e-mail et nous vous répondrons.',
    'Vous écrivez trop vite. Réessayez dans quelques minutes.',
    'Raccourcissez votre message et réessayez.', 'Une erreur s’est produite. Veuillez réessayer.',
    'Je ne suis pas sûr de cette réponse. Laissez votre e-mail et nous vous répondrons.', 'cette entreprise',
    'De {name}',
    'Je ne peux répondre qu’aux questions sur ce site.',
  ],
  de: [
    'Hallo! Fragen Sie mich alles über uns.',
    'Ich antworte anhand dieser Website und verlinke die genutzte Seite.',
    'Antworten von dieser Website', 'Support-Chat', 'Support-Chat öffnen', 'Chat schließen', 'Vorgeschlagene Fragen',
    'Ihre Frage', 'Stellen Sie eine Frage', 'Senden', 'Schreibt gerade', 'Ihre E-Mail-Adresse', 'Schreiben Sie mir',
    'Danke, wir melden uns per E-Mail',
    'Senden fehlgeschlagen. Prüfen Sie Ihre E-Mail-Adresse und versuchen Sie es erneut.',
    'Assistent derzeit nicht erreichbar. Hinterlassen Sie Ihre E-Mail, wir melden uns.',
    'Zu viele Nachrichten. Versuchen Sie es in ein paar Minuten erneut.',
    'Bitte kürzen Sie Ihre Nachricht und versuchen Sie es erneut.',
    'Etwas ist schiefgelaufen. Bitte versuchen Sie es erneut.',
    'Da bin ich mir nicht sicher. Hinterlassen Sie Ihre E-Mail, wir melden uns.', 'dieses Unternehmen', 'Von {name}',
    'Ich kann nur Fragen zu dieser Website beantworten.',
  ],
  it: [
    'Ciao! Chiedimi pure qualsiasi cosa su di noi.',
    'Rispondo con le pagine di questo sito e indico quella usata.',
    'Risposte da questo sito', 'Chat di assistenza', 'Apri la chat di assistenza', 'Chiudi la chat',
    'Domande suggerite', 'La tua domanda', 'Fai una domanda', 'Invia', 'Sta scrivendo', 'La tua email',
    'Scrivimi', 'Grazie, ti scriveremo via email',
    'Non siamo riusciti a inviarlo. Controlla il tuo indirizzo email e riprova.',
    'Assistente non disponibile. Lascia la tua email e ti risponderemo.',
    'Troppi messaggi. Riprova tra qualche minuto.',
    'Accorcia il messaggio e riprova.', 'Qualcosa è andato storto. Riprova.',
    'Non ne sono sicuro. Lascia la tua email e ti risponderemo.', 'questa attività', 'Da {name}',
    'Posso rispondere solo a domande su questo sito.',
  ],
  pt: [
    'Olá! Pergunte-me o que quiser sobre nós.',
    'Respondo com as páginas deste site e indico a que usei.',
    'Respostas deste site', 'Chat de suporte', 'Abrir chat de suporte', 'Fechar chat', 'Perguntas sugeridas',
    'Sua pergunta', 'Faça uma pergunta', 'Enviar', 'Digitando', 'Seu e-mail', 'Envie-me um e-mail',
    'Obrigado, responderemos por e-mail',
    'Não foi possível enviar. Confira seu e-mail e tente de novo.',
    'Assistente indisponível. Deixe seu e-mail e retornaremos.',
    'Mensagens demais. Tente novamente em alguns minutos.',
    'Encurte sua mensagem e tente novamente.', 'Algo deu errado. Tente novamente.',
    'Não tenho certeza sobre essa. Deixe seu e-mail e retornaremos.', 'esta empresa', 'De {name}',
    'Só respondo perguntas sobre este site.',
  ],
  nl: [
    'Hoi! Vraag me gerust alles over ons.',
    'Ik antwoord met de pagina’s van deze site en link naar mijn bron.',
    'Antwoorden van deze website', 'Supportchat', 'Supportchat openen', 'Chat sluiten', 'Voorgestelde vragen',
    'Je vraag', 'Stel een vraag', 'Verstuur', 'Typt', 'Je e-mailadres', 'Mail mij', 'Bedankt, we mailen je',
    'Verzenden mislukt. Controleer je e-mailadres en probeer het opnieuw.',
    'Assistent niet beschikbaar. Laat je e-mailadres achter, we reageren zo snel mogelijk.',
    'Te veel berichten. Probeer het over een paar minuten opnieuw.',
    'Maak je bericht korter en probeer het opnieuw.', 'Er ging iets mis. Probeer het opnieuw.',
    'Dat weet ik niet zeker. Laat je e-mailadres achter, we reageren zo snel mogelijk.', 'dit bedrijf', 'Van {name}',
    'Ik beantwoord alleen vragen over deze website.',
  ],
  he: [
    'שלום! אפשר לשאול אותי כל דבר עלינו.',
    'התשובות מבוססות על דפי האתר, עם קישור לדף המקור.',
    'תשובות מתוך האתר', 'צ׳אט תמיכה', 'פתיחת צ׳אט תמיכה', 'סגירת הצ׳אט', 'שאלות מוצעות', 'השאלה שלכם',
    'כתבו שאלה', 'שליחה', 'התשובה בדרך', 'האימייל שלכם', 'שלחו לי מייל', 'תודה, נחזור אליכם במייל',
    'לא הצלחנו לשלוח. בדקו את כתובת האימייל ונסו שוב.',
    'העוזר שלנו אינו זמין כרגע. השאירו אימייל ונחזור אליכם.',
    'נשלחו יותר מדי הודעות. נסו שוב בעוד כמה דקות.', 'קצרו את ההודעה ונסו שוב.', 'משהו השתבש. נסו שוב.',
    'אין לי תשובה בטוחה לזה. השאירו אימייל ונחזור אליכם.', 'העסק', 'מאת {name}',
    'אפשר לשאול אותי רק על האתר הזה.',
  ],
};

export const STRINGS = Object.fromEntries(
  LANGS.map((l) => [l, Object.fromEntries(KEYS.map((k, i) => [k, ROWS[l][i]!]))]),
) as Record<Lang, Strings>;

const isLang = (s: string): s is Lang => (LANGS as readonly string[]).includes(s);

/** Primary subtag of a BCP 47 tag ("pt-BR" -> "pt"), with the legacy Hebrew code "iw" mapped to "he". */
const primary = (tag: unknown): string => {
  const p = String(tag ?? '').trim().toLowerCase().split(/[-_]/)[0]!;
  return p === 'iw' ? 'he' : p;
};

/** `data-lang` if supported (a region tag like "pt-BR" counts); else the first supported language in `navigator.languages`; else English. */
export function pickLang(attr: string | null, navLangs: readonly string[] = []): Lang {
  const a = primary(attr);
  if (isLang(a)) return a;
  for (const n of navLangs) {
    const p = primary(n);
    if (isLang(p)) return p;
  }
  return 'en';
}

export const isRtl = (l: Lang): boolean => l === 'he';

/** Fill "{name}" without treating the name as a replacement pattern. */
export const fromBusiness = (t: Strings, name: string): string => t.from.replace('{name}', () => name);
