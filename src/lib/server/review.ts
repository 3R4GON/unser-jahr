import { asc, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { displayNames, groupMembers } from './access';
import { isFuture } from './time';
import { REACTIONS } from '#lib/months.ts';
import type { SessionUser } from './auth';
import { photosOf, revealedYear } from './reveal';
import { favoritesOf } from './favorites';

/**
 * Daten für Rückblick-Story und PDF eines Jahres.
 * Sichtbarkeitsregel wie überall: Inhalte eines Monats gibt es nur, wenn ich selbst
 * für diesen Monat hochgeladen habe. Andere Monate werden nur gezählt.
 */
export function loadYearReview(group: { id: string; name: string }, year: number, me: SessionUser) {
	const members = groupMembers(group.id);

	const { entries, visible } = revealedYear(group.id, year, me.id);
	const ids = visible.map((e) => e.id);
	const photos = photosOf(visible);
	const reactions = ids.length ? db.select().from(schema.reactions).where(inArray(schema.reactions.entryId, ids)).all() : [];
	const comments = ids.length
		? db.select().from(schema.comments).where(inArray(schema.comments.entryId, ids)).orderBy(asc(schema.comments.createdAt)).all()
		: [];
	const emoji = new Map(REACTIONS.map((r) => [r.key as string, r.emoji]));
	const nameOf = displayNames([...entries.map((e) => e.userId), ...reactions.map((r) => r.userId), ...comments.map((c) => c.userId)], members);
	const who = (id: string) => (id === me.id ? 'Du' : nameOf(id));

	const months = [];
	let hiddenMonths = 0;
	for (let month = 1; month <= 12; month++) {
		if (isFuture(year, month)) break;
		const inMonth = entries.filter((e) => e.month === month);
		if (!inMonth.some((e) => e.userId === me.id)) {
			if (inMonth.length) hiddenMonths++;
			continue;
		}
		// eigener Eintrag zuerst, dann in Reihenfolge der Mitglieder
		const order = (uid: string) => (uid === me.id ? -1 : members.findIndex((m) => m.id === uid) + 1 || 999);
		const people = inMonth
			.sort((a, b) => order(a.userId) - order(b.userId))
			.map((e) => {
				const own = photos.filter((p) => p.entryId === e.id);
				const main = own.find((p) => p.position === 0);
				return {
					entryId: e.id,
					name: who(e.userId),
					isMe: e.userId === me.id,
					title: e.title,
					note: e.note,
					main: main ? { id: main.id, width: main.width, height: main.height, takenAt: main.takenAt } : null,
					extras: own.filter((p) => p.position > 0).map((p) => ({ id: p.id })),
					reactions: reactions.filter((r) => r.entryId === e.id).map((r) => ({ emoji: emoji.get(r.type) ?? '', name: who(r.userId) })),
					comments: comments.filter((c) => c.entryId === e.id).map((c) => ({ name: who(c.userId), text: c.text }))
				};
			});
		months.push({ month, prompt: inMonth.find((e) => e.prompt)?.prompt ?? '', people, missing: members.filter((m) => !inMonth.some((e) => e.userId === m.id)).map((m) => who(m.id)) });
	}

	return {
		group: { id: group.id, name: group.name },
		year,
		members: members.map((m) => ({ id: m.id, name: m.name })),
		months,
		hiddenMonths,
		// Lieblingsbilder: nur wenn ich selbst gewählt habe, nur Bilder, die ich sehen darf
		favorites: favoritesOf(group.id, year, me.id).picks.flatMap((p) =>
			p.photo ? [{ name: p.name, isMe: p.isMe, photoId: p.photo.id, month: p.month, title: p.photo.title, ownerName: p.ownerName }] : []
		),
		stats: {
			months: months.length,
			photos: months.reduce((n, m) => n + m.people.reduce((k, p) => k + (p.main ? 1 : 0) + p.extras.length, 0), 0),
			complete: months.filter((m) => m.missing.length === 0).length
		}
	};
}

export type YearReview = ReturnType<typeof loadYearReview>;
