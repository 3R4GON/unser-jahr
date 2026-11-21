import type { MonthPerson } from '#lib/server/month.ts';

export type LightboxImage = { id: string; alt: string; caption: string };

/** Alle sichtbaren Bilder eines Monats in Lesereihenfolge (Hauptbild, dann Extras je Person). */
export function monthImages(people: MonthPerson[]): LightboxImage[] {
	const out: LightboxImage[] = [];
	for (const p of people) {
		if (p.status !== 'visible' || !p.entry) continue;
		const who = p.isMe ? 'Du' : p.name;
		if (p.entry.main) out.push({ id: p.entry.main.id, alt: p.entry.title || `Bild von ${who}`, caption: p.entry.title || who });
		p.entry.extras.forEach((x, i) => out.push({ id: x.id, alt: `Extra ${i + 1} von ${who}`, caption: `${who} · Extra ${i + 1}` }));
	}
	return out;
}
