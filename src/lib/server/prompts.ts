import crypto from 'node:crypto';

/**
 * Monatsfragen als kleine Anregung beim Hochladen. Jede Gruppe läuft die Liste in eigener Reihenfolge durch,
 * innerhalb einer Gruppe sehen alle dieselbe Frage. Wiederholung erst nach PROMPTS.length Monaten.
 */
export const PROMPTS = [
	'Was hat euch diesen Monat zum Lachen gebracht?',
	'Welcher Moment soll auf keinen Fall vergessen werden?',
	'Wo wart ihr diesen Monat am liebsten zusammen?',
	'Was habt ihr diesen Monat zum ersten Mal gemacht?',
	'Worauf hast du dich diesen Monat am meisten gefreut?',
	'Welches Essen gehört zu diesem Monat?',
	'Was war der gemütlichste Abend?',
	'Welcher Ort hat euch überrascht?',
	'Wofür bist du diesen Monat dankbar?',
	'Was war das kleine Glück im Alltag?',
	'Welches Lied passt zu diesem Monat?',
	'Welcher Tag war ganz anders als geplant?',
	'Was habt ihr gemeinsam geschafft?',
	'Wann hast du an den anderen besonders gedacht?',
	'Wie sah der Himmel an deinem Lieblingstag aus?',
	'Was hat sich diesen Monat nach Zuhause angefühlt?',
	'Welcher Ausflug, und sei er noch so klein, bleibt hängen?',
	'Wer hat euch diesen Monat besucht oder wen habt ihr besucht?',
	'Welche Gewohnheit ist neu dazugekommen?',
	'Was hat dich diesen Monat stolz gemacht?',
	'Welches Detail würdest du sonst übersehen?',
	'Was war der schönste Morgen?',
	'Wobei habt ihr die Zeit vergessen?',
	'Welches Foto erzählt diesen Monat am besten?'
] as const;

function offset(groupId: string) {
	return crypto.createHash('sha256').update(groupId).digest().readUInt32BE(0) % PROMPTS.length;
}

export function promptFor(groupId: string, year: number, month: number): string {
	return PROMPTS[(year * 12 + month - 1 + offset(groupId)) % PROMPTS.length];
}
