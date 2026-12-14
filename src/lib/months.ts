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

export const ACCENTS = [
	{ value: '#B4532A', label: 'Rost' },
	{ value: '#B04A6E', label: 'Rosa' },
	{ value: '#2F5D50', label: 'Grün' },
	{ value: '#3D4F7A', label: 'Blau' }
];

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
