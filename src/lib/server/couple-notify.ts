import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from './db';
import { config } from './config';
import { sendToUser } from './notify';
import { monthName } from '#lib/months.ts';

/**
 * Nachrichten, die vor allem für Pärchen gedacht sind:
 * - „Sam hat hochgeladen“ (gebündelt, wenn jemand mehrere Monate nachträgt)
 * - „Vor einem Jahr“ zu Monatsbeginn
 * - „Euer Jahr ist fertig“ im Januar
 * Inhalte (Titel, Notizen) werden nur verschickt, wenn sie der Empfängerin ohnehin gehören.
 */

const link = (p: string) => (config.publicOrigin ? `${config.publicOrigin}${p}` : undefined);

function joinList(items: string[]) {
	return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} und ${items.at(-1)}`;
}

// ---------- „… hat hochgeladen“ ----------

type Pending = { groupId: string; uploaderId: string; periods: Set<string>; timer: NodeJS.Timeout };
const pending = new Map<string, Pending>();

/** Nach einem Upload aufrufen. Wartet kurz, damit mehrere nachgetragene Monate in einer Nachricht landen. */
export function queueUploadNotice(groupId: string, uploaderId: string, year: number, month: number) {
	const key = `${groupId}:${uploaderId}`;
	const p = pending.get(key);
	if (p) clearTimeout(p.timer);
	const entry: Pending = p ?? { groupId, uploaderId, periods: new Set(), timer: undefined as unknown as NodeJS.Timeout };
	entry.periods.add(`${year}-${month}`);
	entry.timer = setTimeout(() => {
		pending.delete(key);
		sendUploadNotice(entry).catch((e) => console.error('Upload-Benachrichtigung fehlgeschlagen', e));
	}, config.couples.uploadDelaySeconds * 1000);
	entry.timer.unref();
	pending.set(key, entry);
}

async function sendUploadNotice({ groupId, uploaderId, periods }: Pending) {
	const group = db.select().from(schema.groups).where(eq(schema.groups.id, groupId)).get();
	const uploader = db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, uploaderId)).get();
	if (!group || !uploader) return;
	const all = db
		.select({ userId: schema.entries.userId, year: schema.entries.year, month: schema.entries.month })
		.from(schema.entries)
		.where(eq(schema.entries.groupId, groupId))
		.all();
	// nur Monate, deren Eintrag noch existiert (könnte inzwischen entfernt worden sein)
	const months = [...periods]
		.map((k) => k.split('-').map(Number) as [number, number])
		.filter(([y, m]) => all.some((e) => e.userId === uploaderId && e.year === y && e.month === m))
		.sort((a, b) => a[0] * 12 + a[1] - (b[0] * 12 + b[1]));
	if (!months.length) return;

	const recipients = db
		.select({ id: schema.users.id })
		.from(schema.memberships)
		.innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
		.where(and(eq(schema.memberships.groupId, groupId), eq(schema.users.notifyUploads, true)))
		.all()
		.filter((u) => u.id !== uploaderId);

	const thisYear = new Date().getFullYear();
	const label = ([y, m]: [number, number]) => (y === thisYear ? monthName(m) : `${monthName(m)} ${y}`);

	for (const r of recipients) {
		const has = ([y, m]: [number, number]) => all.some((e) => e.userId === r.id && e.year === y && e.month === m);
		const open = months.filter((p) => !has(p));
		let title: string;
		let body: string;
		let url: string | undefined;
		if (months.length === 1) {
			const [y, m] = months[0];
			title = `${uploader.name} hat das Bild für ${label(months[0])} hochgeladen`;
			body = open.length
				? `Lade deins hoch, dann siehst du es. (${group.name})`
				: `Ihr habt beide hochgeladen – schau es dir an. (${group.name})`;
			url = link(`/g/${groupId}/${y}/${m}`);
		} else {
			title = `${uploader.name} hat ${months.length} Monate nachgetragen`;
			body = open.length
				? `${joinList(months.map(label))}. Bei ${joinList(open.map(label))} fehlt noch dein Bild. (${group.name})`
				: `${joinList(months.map(label))} – alles aufgedeckt. (${group.name})`;
			url = link(`/g/${groupId}/${months.at(-1)![0]}`);
		}
		await sendToUser(r.id, { title, body, url, tag: 'upload' });
	}
}

// ---------- Protokoll für einmalige Nachrichten ----------

function alreadySent(kind: string, userId: string, groupId: string, year: number, month: number) {
	return Boolean(
		db
			.select({ k: schema.notificationLog.kind })
			.from(schema.notificationLog)
			.where(
				and(
					eq(schema.notificationLog.kind, kind),
					eq(schema.notificationLog.userId, userId),
					eq(schema.notificationLog.groupId, groupId),
					eq(schema.notificationLog.year, year),
					eq(schema.notificationLog.month, month)
				)
			)
			.get()
	);
}
function markSent(kind: string, userId: string, groupId: string, year: number, month: number) {
	db.insert(schema.notificationLog).values({ kind, userId, groupId, year, month, sentAt: new Date() }).onConflictDoNothing().run();
}

const afterHour = (at: Date) => at.getHours() >= config.reminders.hour;

// ---------- „Vor einem Jahr“ ----------

/** In den ersten 7 Tagen eines Monats (ab REMINDER_HOUR am 1.): Erinnerung an denselben Monat im Vorjahr. */
export async function runYearAgo(at: Date) {
	const day = at.getDate();
	if (day > 7 || (day === 1 && !afterHour(at))) return 0;
	const year = at.getFullYear() - 1;
	const month = at.getMonth() + 1;
	// eigene Einträge im Vorjahresmonat von Leuten, die das wollen und noch Mitglied sind
	const rows = db
		.select({ userId: schema.entries.userId, groupId: schema.entries.groupId, title: schema.entries.title, groupName: schema.groups.name })
		.from(schema.entries)
		.innerJoin(schema.users, eq(schema.users.id, schema.entries.userId))
		.innerJoin(schema.groups, eq(schema.groups.id, schema.entries.groupId))
		.innerJoin(
			schema.memberships,
			and(eq(schema.memberships.groupId, schema.entries.groupId), eq(schema.memberships.userId, schema.entries.userId))
		)
		.where(and(eq(schema.entries.year, year), eq(schema.entries.month, month), eq(schema.users.notifyYearAgo, true)))
		.all();
	let sent = 0;
	for (const r of rows) {
		if (alreadySent('year_ago', r.userId, r.groupId, year, month)) continue;
		const { total, ok } = await sendToUser(r.userId, {
			title: `Vor einem Jahr: ${monthName(month)} ${year}`,
			body: r.title ? `„${r.title}“ – schau dir an, was ihr damals erlebt habt. (${r.groupName})` : `Schau dir an, was ihr damals erlebt habt. (${r.groupName})`,
			url: link(`/g/${r.groupId}/${year}/${month}`),
			tag: 'year_ago'
		});
		if (total > 0 && ok > 0) {
			markSent('year_ago', r.userId, r.groupId, year, month);
			sent++;
		}
	}
	return sent;
}

// ---------- „Euer Jahr ist fertig“ ----------

/** Rückblick-Tag: Wann im Januar spätestens verschickt wird, auch wenn der Dezember noch nicht komplett ist. */
const REVIEW_LATEST_DAY = 15;

/**
 * Im Januar: sobald alle aktuellen Mitglieder einer Gruppe ihr Dezember-Bild haben (frühestens am 1. ab REMINDER_HOUR),
 * spätestens am 15. – an alle, die im Vorjahr etwas hochgeladen haben.
 */
export async function runYearReview(at: Date) {
	if (at.getMonth() !== 0) return 0;
	if (at.getDate() === 1 && !afterHour(at)) return 0;
	const year = at.getFullYear() - 1;
	const late = at.getDate() >= REVIEW_LATEST_DAY;
	const groups = db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups).all();
	let sent = 0;
	for (const g of groups) {
		const members = db
			.select({ id: schema.users.id, notify: schema.users.notifyReview })
			.from(schema.memberships)
			.innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
			.where(eq(schema.memberships.groupId, g.id))
			.all();
		if (!members.length) continue;
		const entries = db
			.select({ userId: schema.entries.userId, month: schema.entries.month })
			.from(schema.entries)
			.where(and(eq(schema.entries.groupId, g.id), eq(schema.entries.year, year), inArray(schema.entries.userId, members.map((m) => m.id))))
			.all();
		const decemberDone = members.every((m) => entries.some((e) => e.userId === m.id && e.month === 12));
		if (!decemberDone && !late) continue;
		for (const m of members) {
			if (!m.notify || !entries.some((e) => e.userId === m.id) || alreadySent('review', m.id, g.id, year, 0)) continue;
			const mine = entries.filter((e) => e.userId === m.id).length;
			const couple = members.length > 1;
			const { total, ok } = await sendToUser(m.id, {
				title: `${couple ? 'Euer' : 'Dein'} Jahr ${year} ist fertig`,
				body: `${mine} von 12 Monaten in „${g.name}“. Zeit für den Rückblick!`,
				url: link(`/g/${g.id}/${year}/rueckblick`),
				tag: 'review'
			});
			if (total > 0 && ok > 0) {
				markSent('review', m.id, g.id, year, 0);
				sent++;
			}
		}
	}
	return sent;
}
