/** Gesetzliche Feiertage in Deutschland, bundesweit und je Bundesland. */

export const STATES: Record<string, string> = {
	DE: 'Nur bundesweite Feiertage',
	BW: 'Baden-Württemberg',
	BY: 'Bayern',
	BE: 'Berlin',
	BB: 'Brandenburg',
	HB: 'Bremen',
	HH: 'Hamburg',
	HE: 'Hessen',
	MV: 'Mecklenburg-Vorpommern',
	NI: 'Niedersachsen',
	NW: 'Nordrhein-Westfalen',
	RP: 'Rheinland-Pfalz',
	SL: 'Saarland',
	SN: 'Sachsen',
	ST: 'Sachsen-Anhalt',
	SH: 'Schleswig-Holstein',
	TH: 'Thüringen'
};

/** Ostersonntag (gregorianisch, Algorithmus nach Meeus/Jones/Butcher) */
export function easter(year: number) {
	const a = year % 19;
	const b = Math.floor(year / 100);
	const c = year % 100;
	const d = Math.floor(b / 4);
	const e = b % 4;
	const f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3);
	const h = (19 * a + b - d - g + 15) % 30;
	const i = Math.floor(c / 4);
	const k = c % 4;
	const l = (32 + 2 * e + 2 * i - h - k) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31);
	const day = ((h + l - 7 * m + 114) % 31) + 1;
	return new Date(Date.UTC(year, month - 1, day));
}

const key = (d: Date) => `${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
const plus = (d: Date, days: number) => new Date(d.getTime() + days * 864e5);

/** Map „Monat-Tag“ → Name */
export function holidays(year: number, state: string): Map<string, string> {
	const out = new Map<string, string>();
	const add = (d: Date, name: string, states?: string[]) => {
		if (!states || states.includes(state)) out.set(key(d), name);
	};
	const fixed = (m: number, day: number) => new Date(Date.UTC(year, m - 1, day));
	const e = easter(year);

	add(fixed(1, 1), 'Neujahr');
	add(fixed(1, 6), 'Heilige Drei Könige', ['BW', 'BY', 'ST']);
	add(fixed(3, 8), 'Frauentag', ['BE', 'MV']);
	add(plus(e, -2), 'Karfreitag');
	add(e, 'Ostersonntag', ['BB']);
	add(plus(e, 1), 'Ostermontag');
	add(fixed(5, 1), 'Tag der Arbeit');
	add(plus(e, 39), 'Christi Himmelfahrt');
	add(plus(e, 49), 'Pfingstsonntag', ['BB']);
	add(plus(e, 50), 'Pfingstmontag');
	add(plus(e, 60), 'Fronleichnam', ['BW', 'BY', 'HE', 'NW', 'RP', 'SL']);
	add(fixed(8, 15), 'Mariä Himmelfahrt', ['SL']);
	add(fixed(9, 20), 'Weltkindertag', ['TH']);
	add(fixed(10, 3), 'Tag der Deutschen Einheit');
	add(fixed(10, 31), 'Reformationstag', ['BB', 'HB', 'HH', 'MV', 'NI', 'SN', 'ST', 'SH', 'TH']);
	add(fixed(11, 1), 'Allerheiligen', ['BW', 'BY', 'NW', 'RP', 'SL']);
	// Buß- und Bettag: Mittwoch vor dem 23. November
	const nov22 = fixed(11, 22);
	add(plus(nov22, -((nov22.getUTCDay() + 4) % 7)), 'Buß- und Bettag', ['SN']);
	add(fixed(12, 25), '1. Weihnachtstag');
	add(fixed(12, 26), '2. Weihnachtstag');
	return out;
}

/** ISO-Kalenderwoche */
export function isoWeek(d: Date) {
	const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
	const day = t.getUTCDay() || 7;
	t.setUTCDate(t.getUTCDate() + 4 - day);
	const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
	return Math.ceil(((t.getTime() - start.getTime()) / 864e5 + 1) / 7);
}

/** Besondere Tage aus Freitext: je Zeile „TT.MM. Text“ (max. 30 Zeilen, Text max. 40 Zeichen) */
export function parseSpecialDays(input: string) {
	const out: { month: number; day: number; text: string }[] = [];
	const errors: string[] = [];
	for (const raw of input.split(/\r?\n/).slice(0, 60)) {
		const line = raw.trim();
		if (!line) continue;
		const m = /^(\d{1,2})\.(\d{1,2})\.?\s+(.{1,40})$/u.exec(line);
		const d = m ? new Date(Date.UTC(2024, Number(m[2]) - 1, Number(m[1]))) : null; // 2024 = Schaltjahr, 29.02. erlaubt
		if (!m || !d || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[1])) {
			errors.push(line.slice(0, 40));
			continue;
		}
		if (out.length >= 30) {
			errors.push('höchstens 30 besondere Tage');
			break;
		}
		out.push({ month: Number(m[2]), day: Number(m[1]), text: m[3].trim() });
	}
	return { days: out, errors };
}
