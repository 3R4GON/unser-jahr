import { APP } from '#lib/server/version.ts';
import crypto from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { groupsOf, groupMembers } from './access';
import { config } from './config';
import { promptFor } from './prompts';
import { monthName } from '#lib/months.ts';

export const MAX_TOKENS = 5;
const PREFIX = 'uj_';
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export function listTokens(userId: string) {
	return db
		.select({ id: schema.apiTokens.id, name: schema.apiTokens.name, createdAt: schema.apiTokens.createdAt, lastUsedAt: schema.apiTokens.lastUsedAt })
		.from(schema.apiTokens)
		.where(eq(schema.apiTokens.userId, userId))
		.orderBy(asc(schema.apiTokens.createdAt))
		.all()
		// nach außen nur eine kurze Kennung – die ID ist der Hash des Tokens
		.map((t) => ({ ...t, id: t.id.slice(0, 16) }));
}

/** Erzeugt ein Token. Der Klartext wird genau einmal zurückgegeben. */
export function createToken(userId: string, name: string) {
	const token = PREFIX + crypto.randomBytes(32).toString('base64url');
	db.insert(schema.apiTokens).values({ id: sha256(token), userId, name, createdAt: new Date() }).run();
	return token;
}

export function deleteToken(userId: string, shortId: string) {
	if (!/^[0-9a-f]{16}$/.test(shortId)) return false;
	const t = db
		.select({ id: schema.apiTokens.id })
		.from(schema.apiTokens)
		.where(eq(schema.apiTokens.userId, userId))
		.all()
		.find((x) => x.id.startsWith(shortId));
	if (!t) return false;
	db.delete(schema.apiTokens).where(and(eq(schema.apiTokens.id, t.id), eq(schema.apiTokens.userId, userId))).run();
	return true;
}

/** Bearer-Token prüfen → User-ID oder null */
export function userForToken(header: string | null) {
	const m = /^Bearer\s+(uj_[A-Za-z0-9_-]{20,100})$/.exec(header?.trim() ?? '');
	if (!m) return null;
	const row = db
		.select({ id: schema.apiTokens.id, userId: schema.apiTokens.userId, lastUsedAt: schema.apiTokens.lastUsedAt, name: schema.users.name })
		.from(schema.apiTokens)
		.innerJoin(schema.users, eq(schema.users.id, schema.apiTokens.userId))
		.where(eq(schema.apiTokens.id, sha256(m[1])))
		.get();
	if (!row) return null;
	// „zuletzt benutzt“ höchstens einmal pro Minute schreiben
	if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000)
		db.update(schema.apiTokens).set({ lastUsedAt: new Date() }).where(eq(schema.apiTokens.id, row.id)).run();
	return { id: row.userId, name: row.name };
}

const now = () => (config.reminders.testNow ? new Date(config.reminders.testNow) : new Date());

/**
 * Status für Home Assistant. Enthält nur, wer hochgeladen hat – keine Titel, Notizen oder Bilder.
 * Die Felder oben beziehen sich auf eine Gruppe (Parameter `group`, sonst die älteste Mitgliedschaft).
 */
export function haStatus(user: { id: string; name: string }, groupParam: string | null, origin: string) {
	const at = now();
	const year = at.getFullYear();
	const month = at.getMonth() + 1;
	const daysLeft = new Date(year, month, 0).getDate() - at.getDate();
	const prev = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };

	const groups = groupsOf(user.id);
	const ids = groups.map((g) => g.id);
	const entries = ids.length
		? db
				.select({ groupId: schema.entries.groupId, userId: schema.entries.userId, year: schema.entries.year, month: schema.entries.month })
				.from(schema.entries)
				.where(and(inArray(schema.entries.groupId, ids), inArray(schema.entries.year, [year, prev.year])))
				.all()
		: [];
	const prompts = new Map(
		ids.length
			? db.select({ id: schema.groups.id, prompts: schema.groups.prompts }).from(schema.groups).where(inArray(schema.groups.id, ids)).all().map((g) => [g.id, g.prompts])
			: []
	);
	const has = (g: string, u: string, y: number, m: number) => entries.some((e) => e.groupId === g && e.userId === u && e.year === y && e.month === m);

	const detail = groups.map((g) => {
		const members = groupMembers(g.id);
		const others = members.filter((m) => m.id !== user.id);
		const uploaded = has(g.id, user.id, year, month);
		const othersUploaded = others.filter((m) => has(g.id, m.id, year, month)).map((m) => m.name);
		const missingMonths = Array.from({ length: month }, (_, i) => i + 1).filter((m) => !has(g.id, user.id, year, m));
		return {
			id: g.id,
			name: g.name,
			url: `${origin}/g/${g.id}/${year}/${month}`,
			uploaded,
			others_uploaded: others.length > 0 && othersUploaded.length === others.length,
			others_uploaded_names: othersUploaded,
			complete: uploaded && othersUploaded.length === others.length,
			members: members.map((m) => ({ name: m.name, uploaded: has(g.id, m.id, year, month), me: m.id === user.id })),
			year_count: month - missingMonths.length,
			year_missing_months: missingMonths,
			last_month_complete: members.every((m) => has(g.id, m.id, prev.year, prev.month)),
			prompt: prompts.get(g.id) ? promptFor(g.id, year, month) : null
		};
	});

	const selected = groupParam ? detail.find((g) => g.id === groupParam || g.name.toLowerCase() === groupParam.toLowerCase()) : detail[0];
	if (groupParam && !selected) return null;

	return {
		version: APP.version,
		user: user.name,
		user_id: user.id,
		year,
		month,
		month_name: monthName(month),
		days_left: daysLeft,
		// Kurzform für die gewählte Gruppe
		group: selected?.name ?? null,
		missing: selected ? !selected.uploaded : false,
		others_uploaded: selected?.others_uploaded ?? false,
		complete: selected?.complete ?? false,
		year_count: selected?.year_count ?? 0,
		prompt: selected?.prompt ?? null,
		url: selected?.url ?? `${origin}/`,
		// über alle Gruppen
		missing_groups: detail.filter((g) => !g.uploaded).map((g) => g.name),
		groups: detail
	};
}
