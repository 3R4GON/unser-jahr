export const MONTHS = [
	'Januar',
	'Februar',
	'März',
	'April',
	'Mai',
	'Juni',
	'Juli',
	'August',
	'September',
	'Oktober',
	'November',
	'Dezember'
];

/**
 * Akzentfarben. Helle Töne brauchen dunkle Schrift auf Knöpfen (on) und eine dunklere Variante
 * für Text/Fokusrahmen (text), damit der Kontrast (WCAG AA) stimmt.
 */
export const ACCENTS: { value: string; label: string; on?: string; text?: string }[] = [
	{ value: '#B4532A', label: 'Rost' },
	{ value: '#DC9F96', label: 'Rosa', on: '#2b211c', text: '#845f5a' },
	{ value: '#2F5D50', label: 'Grün' },
	{ value: '#3D4F7A', label: 'Blau' }
];

export const accentOf = (value: string | null | undefined) => ACCENTS.find((a) => a.value === value) ?? ACCENTS[0];

export function monthName(m: number) {
	return MONTHS[m - 1] ?? '';
}

export function shiftMonth(year: number, month: number, delta: number) {
	const idx = year * 12 + (month - 1) + delta;
	return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

/** Festes, kleines Reaktions-Set (eine Reaktion pro Person und Eintrag) */
export const REACTIONS = [
	{ key: 'heart', emoji: '❤️', label: 'Herz' },
	{ key: 'touched', emoji: '🥹', label: 'Gerührt' },
	{ key: 'laugh', emoji: '😂', label: 'Lachen' },
	{ key: 'wow', emoji: '😮', label: 'Staunen' },
	{ key: 'thumbs', emoji: '👍', label: 'Daumen hoch' }
] as const;
export type ReactionKey = (typeof REACTIONS)[number]['key'];
export const isReactionKey = (k: string): k is ReactionKey => REACTIONS.some((r) => r.key === k);

export const COMMENT_MAX = 280;

/** „Sams Wahl“, aber „Chris’ Wahl“ (Namen auf s, ß, x, z) */
export const possessive = (name: string) => (/[sßxz]$/i.test(name) ? `${name}’` : `${name}s`);
