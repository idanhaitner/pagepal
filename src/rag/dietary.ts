// Allergy safety net. The prompt asks the model to send allergy questions to staff; this makes it deterministic:
// any answered allergy question gets one fixed "confirm with staff" note (constants only, no visitor text) and the
// email handoff, whatever the model wrote.

/** Allergy words in the premium languages and Japanese. Substring match on the lowercased question. */
const ALLERGY = /allerg|alerg|alérg|アレルギー|حساسي|anaphyla|anafila|anafyla|c(?:o|œ)?eliac|celíac|zöliak|coeliak|celiachi|intoleran|intoléran|unverträglich|epipen|peanut|cacahu|erdnuss|arachid|pinda|amendoim/u;

export const isAllergyQuestion = (question: string): boolean => ALLERGY.test(question.toLowerCase());

const NOTES: Record<string, string> = {
  en: 'Allergy safety: please confirm with our staff directly before relying on this. You can also leave your email below and the team will get back to you.',
  es: 'Alergias: confirma directamente con nuestro personal antes de fiarte de esta respuesta. También puedes dejar tu correo abajo y el equipo te responderá.',
  fr: 'Allergies : veuillez vérifier directement auprès de notre personnel avant de vous fier à cette réponse. Vous pouvez aussi laisser votre e-mail ci-dessous et l’équipe vous répondra.',
  de: 'Allergien: Bitte klären Sie das direkt mit unserem Personal, bevor Sie sich darauf verlassen. Sie können unten auch Ihre E-Mail-Adresse hinterlassen, das Team meldet sich.',
  pt: 'Alergias: confirme diretamente com a nossa equipe antes de confiar nesta resposta. Você também pode deixar seu e-mail abaixo e a equipe responderá.',
  it: 'Allergie: verifica direttamente con il nostro personale prima di fidarti di questa risposta. Puoi anche lasciare la tua email qui sotto e il team ti risponderà.',
  nl: 'Allergieën: overleg dit rechtstreeks met ons personeel voordat je hierop vertrouwt. Je kunt hieronder ook je e-mailadres achterlaten, dan reageert het team.',
  ar: 'الحساسية: يرجى التأكد مباشرة من فريق العمل قبل الاعتماد على هذه الإجابة. يمكنكم أيضا ترك بريدكم أدناه وسيتواصل معكم الفريق.',
  ja: 'アレルギーについては、必ずスタッフに直接ご確認ください。下にメールアドレスを残していただければ、スタッフからご連絡します。',
};

/** The fixed allergy note in `lang` (a visitorLang code); unknown codes get English. */
export const allergyNote = (lang: string): string => NOTES[lang] ?? NOTES.en!;
