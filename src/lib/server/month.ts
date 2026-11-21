import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { groupMembers } from './access';
import { isFuture } from './time';
import { shiftMonth } from '#lib/months.ts';
import type { SessionUser } from './auth';

/** Alles, was die Monatsansicht (Seite und Overlay) braucht – Sichtbarkeitsregel inklusive. */
export function loadMonth(
	group: { id: string; name: string },
	year: number,
	month: number,
	me: SessionUser,
	canModerate: boolean
) {
	const members = groupMembers(group.id);
	const where = and(eq(schema.entries.groupId, group.id), eq(schema.entries.year, year), eq(schema.entries.month, month));
	const entries = db.select().from(schema.entries).where(where).all();
	const photos = entries.length
		? db
				.select({ p: schema.photos })
				.from(schema.photos)
				.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
				.where(where)
				.orderBy(asc(schema.photos.position))
				.all()
				.map((r) => r.p)
		: [];

	const unlocked = entries.some((e) => e.userId === me.id);
	// Reaktionen/Kommentare nur für Einträge laden, die ich sehen darf
	const visibleIds = entries.filter((e) => e.userId === me.id || unlocked).map((e) => e.id);
	const nameOf = new Map(members.map((m) => [m.id, m.name]));
	const reactions = visibleIds.length
		? db.select().from(schema.reactions).where(inArray(schema.reactions.entryId, visibleIds)).all()
		: [];
	const comments = visibleIds.length
		? db
				.select()
				.from(schema.comments)
				.where(inArray(schema.comments.entryId, visibleIds))
				.orderBy(asc(schema.comments.createdAt))
				.all()
		: [];

	const people = members.map((m) => {
		const e = entries.find((x) => x.userId === m.id);
		const own = photos.filter((p) => p.entryId === e?.id);
		const main = own.find((p) => p.position === 0);
		const visible = Boolean(e) && (m.id === me.id || unlocked);
		return {
			userId: m.id,
			name: m.name,
			isMe: m.id === me.id,
			status: !e ? ('missing' as const) : visible ? ('visible' as const) : ('locked' as const),
			entry:
				e && visible
					? {
							id: e.id,
							title: e.title,
							note: e.note,
							main: main ? { id: main.id, takenAt: main.takenAt, width: main.width, height: main.height } : null,
							extras: own.filter((p) => p.position > 0).map((p) => ({ id: p.id })),
							reactions: reactions
								.filter((r) => r.entryId === e.id)
								.map((r) => ({ type: r.type, name: r.userId === me.id ? 'Du' : (nameOf.get(r.userId) ?? 'Ehemaliges Mitglied'), mine: r.userId === me.id })),
							comments: comments
								.filter((c) => c.entryId === e.id)
								.map((c) => ({
									id: c.id,
									name: c.userId === me.id ? 'Du' : (nameOf.get(c.userId) ?? 'Ehemaliges Mitglied'),
									text: c.text,
									mine: c.userId === me.id,
									createdAt: c.createdAt
								}))
						}
					: null,
			// Nur die Foto-ID der verschwommenen Vorschau – Titel/Notiz bleiben verborgen
			lockedPreview: e && !visible && main ? main.id : null,
			entryIdForAdmin: canModerate && e ? e.id : null
		};
	});
	people.sort((a, b) => Number(b.isMe) - Number(a.isMe));

	const prev = shiftMonth(year, month, -1);
	const next = shiftMonth(year, month, 1);
	return {
		group: { id: group.id, name: group.name },
		year,
		month,
		people,
		hasMine: unlocked,
		canModerate,
		prev,
		next: isFuture(next.year, next.month) ? null : next
	};
}

export type MonthData = ReturnType<typeof loadMonth>;
export type MonthPerson = MonthData['people'][number];
