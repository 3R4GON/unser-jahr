import { error } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import type { SessionUser } from './auth';

export function requireUser(user: SessionUser | null): SessionUser {
	if (!user) error(401, 'Bitte anmelden.');
	return user;
}

export function groupsOf(userId: string) {
	return db
		.select({ id: schema.groups.id, name: schema.groups.name, role: schema.memberships.role })
		.from(schema.memberships)
		.innerJoin(schema.groups, eq(schema.groups.id, schema.memberships.groupId))
		.where(eq(schema.memberships.userId, userId))
		.orderBy(asc(schema.memberships.joinedAt))
		.all();
}

export function membership(groupId: string, userId: string) {
	return db
		.select()
		.from(schema.memberships)
		.where(and(eq(schema.memberships.groupId, groupId), eq(schema.memberships.userId, userId)))
		.get();
}

/** Lädt Gruppe + Mitgliedschaft oder wirft 404 (auch wenn man kein Mitglied ist). */
export function requireGroup(groupId: string, user: SessionUser) {
	const group = db.select().from(schema.groups).where(eq(schema.groups.id, groupId)).get();
	const m = group ? membership(groupId, user.id) : undefined;
	if (!group || !m) error(404, 'Gruppe nicht gefunden.');
	return { group, role: m.role, canModerate: m.role === 'admin' || user.isInstanceAdmin };
}

export function groupMembers(groupId: string) {
	return db
		.select({
			id: schema.users.id,
			name: schema.users.name,
			role: schema.memberships.role,
			joinedAt: schema.memberships.joinedAt
		})
		.from(schema.memberships)
		.innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
		.where(eq(schema.memberships.groupId, groupId))
		.orderBy(asc(schema.memberships.joinedAt))
		.all();
}

export function hasEntry(groupId: string, userId: string, year: number, month: number) {
	return Boolean(
		db
			.select({ id: schema.entries.id })
			.from(schema.entries)
			.where(
				and(
					eq(schema.entries.groupId, groupId),
					eq(schema.entries.userId, userId),
					eq(schema.entries.year, year),
					eq(schema.entries.month, month)
				)
			)
			.get()
	);
}

/**
 * Sichtbarkeitsregel: Einträge anderer Mitglieder eines Monats sind nur sichtbar,
 * wenn man selbst für diesen Monat in dieser Gruppe hochgeladen hat.
 */
export function canSeeEntry(
	viewerId: string,
	entry: { groupId: string; userId: string; year: number; month: number }
) {
	if (!membership(entry.groupId, viewerId)) return false;
	if (entry.userId === viewerId) return true;
	return hasEntry(entry.groupId, viewerId, entry.year, entry.month);
}

export function photoWithEntry(photoId: string) {
	return db
		.select({ photo: schema.photos, entry: schema.entries })
		.from(schema.photos)
		.innerJoin(schema.entries, eq(schema.entries.id, schema.photos.entryId))
		.where(eq(schema.photos.id, photoId))
		.get();
}

/**
 * Anzeigenamen für beliebige User-IDs einer Gruppe: aktuelle Mitglieder mit Namen,
 * ehemalige Mitglieder mit „(ehemalig)“, gelöschte Accounts als „Ehemaliges Mitglied“.
 */
export function displayNames(userIds: Iterable<string>, members: { id: string; name: string }[]) {
	const map = new Map(members.map((m) => [m.id, m.name]));
	const missing = [...new Set(userIds)].filter((id) => !map.has(id));
	if (missing.length) {
		for (const u of db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, missing)).all())
			map.set(u.id, `${u.name} (ehemalig)`);
	}
	return (id: string) => map.get(id) ?? 'Ehemaliges Mitglied';
}

/** Anzahl Admins einer Gruppe */
export function adminCount(groupId: string) {
	return db
		.select({ id: schema.memberships.userId })
		.from(schema.memberships)
		.where(and(eq(schema.memberships.groupId, groupId), eq(schema.memberships.role, 'admin')))
		.all().length;
}
