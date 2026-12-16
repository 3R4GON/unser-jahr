import { fail, redirect } from '@sveltejs/kit';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { destroySession, endOtherSessions, hashPassword, newId, validatePassword, verifyPassword } from '#lib/server/auth.ts';
import { deleteEntriesPermanently, deleteGroupFiles, deleteUserTrash } from '#lib/server/entries.ts';
import { config } from '#lib/server/config.ts';
import {
	MAX_CHANNELS,
	SendError,
	sendMail,
	describeChannel,
	parseChannel,
	sendTo,
	vapidKeys,
	type ChannelConfig
} from '#lib/server/notify.ts';
import { isEmail, str } from '#lib/server/forms.ts';
import { ACCENTS } from '#lib/months.ts';
import { recordAttempt, tooManyAttempts } from '#lib/server/ratelimit.ts';
import { MAX_TOKENS, createToken, deleteToken, listTokens } from '#lib/server/api-tokens.ts';
import { ImmichError, hasKey, immichBase, looksLikeKey, removeKey, saveKey, verifyKey } from '#lib/server/immich.ts';
import { APP } from '#lib/server/version.ts';
import { deletePasskey, passkeysEnabled, passkeysOf } from '#lib/server/passkeys.ts';
import { requireGroup } from '#lib/server/access.ts';
import { ALBUM_NAME, albumStatus, disableAlbum, enableAlbum, queueAlbumSync } from '#lib/server/immich-album.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const channels = db
		.select()
		.from(schema.notificationChannels)
		.where(eq(schema.notificationChannels.userId, locals.user!.id))
		.orderBy(asc(schema.notificationChannels.createdAt))
		.all()
		.map((c) => ({
			id: c.id,
			type: c.type,
			enabled: c.enabled,
			summary: describeChannel(c.type, c.config as ChannelConfig),
			// nur zum Wiedererkennen des eigenen Geräts – das Push-Endpoint ist kein Geheimnis gegenüber dem eigenen Account
			endpoint: c.type === 'webpush' ? (c.config as { endpoint: string }).endpoint : null
		}));
	const prefs = db
		.select({
			reminder: schema.users.notifyReminder,
			uploads: schema.users.notifyUploads,
			yearAgo: schema.users.notifyYearAgo,
			review: schema.users.notifyReview
		})
		.from(schema.users)
		.where(eq(schema.users.id, locals.user!.id))
		.get()!;
	return {
		channels,
		prefs,
		tokens: listTokens(locals.user!.id),
		maxTokens: MAX_TOKENS,
		origin: url.origin,
		smtpEnabled: Boolean(config.smtp.host),
		vapidPublicKey: vapidKeys().publicKey,
		reminder: { daysBefore: config.reminders.daysBefore, hour: config.reminders.hour },
		// Version nur für Angemeldete (nicht im öffentlichen JS-Bundle)
		about: APP,
		albumName: ALBUM_NAME,
		passkeys: passkeysEnabled() ? passkeysOf(locals.user!.id).map((p) => ({ ...p, createdAt: p.createdAt.toISOString(), lastUsedAt: p.lastUsedAt?.toISOString() ?? null })) : null,
		// Export: alle Gruppen mit Jahren, in denen es Einträge gibt
		exports: db
			.selectDistinct({ groupId: schema.groups.id, group: schema.groups.name, year: schema.entries.year })
			.from(schema.memberships)
			.innerJoin(schema.groups, eq(schema.groups.id, schema.memberships.groupId))
			.innerJoin(schema.entries, eq(schema.entries.groupId, schema.groups.id))
			.where(eq(schema.memberships.userId, locals.user!.id))
			.orderBy(asc(schema.groups.name), desc(schema.entries.year))
			.all(),
		immich: immichBase
			? {
					url: immichBase,
					connected: hasKey(locals.user!.id),
					// gemeinsames Album je Gruppe
					albums: hasKey(locals.user!.id)
						? db
								.select({ id: schema.groups.id, name: schema.groups.name })
								.from(schema.memberships)
								.innerJoin(schema.groups, eq(schema.groups.id, schema.memberships.groupId))
								.where(eq(schema.memberships.userId, locals.user!.id))
								.orderBy(asc(schema.groups.name))
								.all()
								.map((g) => ({ ...g, ...albumStatus(g.id, locals.user!.id) }))
						: []
				}
			: null
	};
};

function ownChannel(id: string, userId: string) {
	return db
		.select()
		.from(schema.notificationChannels)
		.where(and(eq(schema.notificationChannels.id, id), eq(schema.notificationChannels.userId, userId)))
		.get();
}

export const actions: Actions = {
	notifyPrefs: async ({ request, locals }) => {
		const fd = await request.formData();
		const on = (k: string) => fd.get(k) === 'on';
		db.update(schema.users)
			.set({ notifyReminder: on('reminder'), notifyUploads: on('uploads'), notifyYearAgo: on('yearAgo'), notifyReview: on('review') })
			.where(eq(schema.users.id, locals.user!.id))
			.run();
		return { prefsSaved: true };
	},
	createToken: async ({ request, locals }) => {
		const me = locals.user!;
		const name = str(await request.formData(), 'name', 40) || 'Home Assistant';
		if (listTokens(me.id).length >= MAX_TOKENS) return fail(400, { tokenError: `Höchstens ${MAX_TOKENS} Tokens.` });
		return { newToken: { name, token: createToken(me.id, name) } };
	},
	deleteToken: async ({ request, locals }) => {
		if (!deleteToken(locals.user!.id, str(await request.formData(), 'id', 20))) return fail(404, { tokenError: 'Token nicht gefunden.' });
		return { tokenDeleted: true };
	},
	immichSave: async ({ request, locals }) => {
		const me = locals.user!;
		if (!immichBase) return fail(404, { immichError: 'Immich ist nicht eingerichtet.' });
		const rl = `immich-key:${me.id}`;
		if (tooManyAttempts(rl, 10)) return fail(429, { immichError: 'Zu viele Versuche. Bitte später erneut probieren.' });
		recordAttempt(rl);
		const key = str(await request.formData(), 'key', 300);
		if (!looksLikeKey(key)) return fail(400, { immichError: 'Das sieht nicht nach einem Immich-API-Schlüssel aus.' });
		try {
			await verifyKey(key);
		} catch (e) {
			if (e instanceof ImmichError) return fail(400, { immichError: e.message });
			throw e;
		}
		saveKey(me.id, key);
		return { immichSaved: true };
	},
	immichRemove: async ({ locals }) => {
		removeKey(locals.user!.id);
		return { immichRemoved: true };
	},
	albumEnable: async ({ request, locals }) => {
		const me = locals.user!;
		const { group } = requireGroup(str(await request.formData(), 'groupId', 64), me);
		if (!immichBase || !hasKey(me.id)) return fail(400, { albumError: 'Bitte zuerst mit Immich verbinden.' });
		const rl = `album:${me.id}`;
		if (tooManyAttempts(rl, 20, 10 * 60_000)) return fail(429, { albumError: 'Bitte ein paar Minuten warten.' });
		recordAttempt(rl);
		// läuft im Hintergrund weiter; die Seite zeigt den Fortschritt
		void enableAlbum(group.id, me.id);
		return { albumStarted: group.id };
	},
	albumSync: async ({ request, locals }) => {
		const me = locals.user!;
		const { group } = requireGroup(str(await request.formData(), 'groupId', 64), me);
		const rl = `album:${me.id}`;
		if (tooManyAttempts(rl, 20, 10 * 60_000)) return fail(429, { albumError: 'Bitte ein paar Minuten warten.' });
		recordAttempt(rl);
		void queueAlbumSync(group.id, me.id);
		return { albumStarted: group.id };
	},
	albumDisable: async ({ request, locals }) => {
		const me = locals.user!;
		const { group } = requireGroup(str(await request.formData(), 'groupId', 64), me);
		disableAlbum(group.id, me.id);
		return { albumStopped: group.id };
	},
	deleteAccount: async ({ request, locals, cookies }) => {
		const me = locals.user!;
		const fd = await request.formData();
		const u = db.select().from(schema.users).where(eq(schema.users.id, me.id)).get()!;
		const key = `delete:${me.id}`;
		if (tooManyAttempts(key, 5)) return fail(429, { deleteError: 'Zu viele Versuche. Bitte später erneut probieren.' });
		if (u.passwordHash) {
			if (!(await verifyPassword(str(fd, 'password', 200), u.passwordHash))) {
				recordAttempt(key);
				return fail(400, { deleteError: 'Das Passwort stimmt nicht.' });
			}
		} else if (str(fd, 'confirm', 20) !== 'LÖSCHEN') {
			return fail(400, { deleteError: 'Bitte zur Bestätigung LÖSCHEN eingeben.' });
		}
		const others = db.select({ id: schema.users.id }).from(schema.users).all().filter((x) => x.id !== me.id);
		if (u.isInstanceAdmin && others.length)
			return fail(400, { deleteError: 'Als Instanz-Admin kannst du deinen Account nicht löschen, solange es andere Accounts gibt.' });

		// Gruppen aufräumen: letzte Mitglieder → Gruppe weg; einziger Admin → ältestes anderes Mitglied wird Admin
		const mine = db.select().from(schema.memberships).where(eq(schema.memberships.userId, me.id)).all();
		for (const m of mine) {
			const members = db.select().from(schema.memberships).where(eq(schema.memberships.groupId, m.groupId)).orderBy(asc(schema.memberships.joinedAt)).all();
			const rest = members.filter((x) => x.userId !== me.id);
			if (!rest.length) {
				await deleteGroupFiles(m.groupId);
				db.delete(schema.groups).where(eq(schema.groups.id, m.groupId)).run();
			} else if (m.role === 'admin' && !rest.some((x) => x.role === 'admin')) {
				db.update(schema.memberships)
					.set({ role: 'admin' })
					.where(and(eq(schema.memberships.groupId, m.groupId), eq(schema.memberships.userId, rest[0].userId)))
					.run();
			}
		}
		// Eigene Bilder und Papierkorb-Inhalte endgültig löschen, dann den Account (Rest per Cascade)
		const entries = db.select({ id: schema.entries.id }).from(schema.entries).where(eq(schema.entries.userId, me.id)).all();
		await deleteEntriesPermanently(entries.map((e) => e.id));
		await deleteUserTrash(me.id);
		db.delete(schema.users).where(eq(schema.users.id, me.id)).run();
		destroySession(cookies);
		redirect(303, '/login?deleted=1');
	},

	addChannel: async ({ request, locals }) => {
		const fd = await request.formData();
		const type = str(fd, 'type', 20);
		const fields = Object.fromEntries(['server', 'topic', 'token', 'to', 'url', 'secret'].map((k) => [k, str(fd, k, 2000)]));
		const count = db.select().from(schema.notificationChannels).where(eq(schema.notificationChannels.userId, locals.user!.id)).all().length;
		if (count >= MAX_CHANNELS) return fail(400, { channelError: `Höchstens ${MAX_CHANNELS} Kanäle.`, type });
		const parsed = parseChannel(type, fields);
		if ('error' in parsed) return fail(400, { channelError: parsed.error, type, fields: { ...fields, token: '', secret: '' } });
		db.insert(schema.notificationChannels)
			.values({ id: newId(), userId: locals.user!.id, type: type as 'ntfy', config: parsed.config, enabled: true, createdAt: new Date() })
			.run();
		return { channelAdded: true };
	},
	toggleChannel: async ({ request, locals }) => {
		const c = ownChannel(str(await request.formData(), 'id', 64), locals.user!.id);
		if (!c) return fail(404, { channelError: 'Kanal nicht gefunden.' });
		db.update(schema.notificationChannels).set({ enabled: !c.enabled }).where(eq(schema.notificationChannels.id, c.id)).run();
		return { channelToggled: true };
	},
	deleteChannel: async ({ request, locals }) => {
		const c = ownChannel(str(await request.formData(), 'id', 64), locals.user!.id);
		if (!c) return fail(404, { channelError: 'Kanal nicht gefunden.' });
		db.delete(schema.notificationChannels).where(eq(schema.notificationChannels.id, c.id)).run();
		return { channelDeleted: true };
	},
	testChannel: async ({ request, locals }) => {
		const c = ownChannel(str(await request.formData(), 'id', 64), locals.user!.id);
		if (!c) return fail(404, { channelError: 'Kanal nicht gefunden.' });
		const key = `notifytest:${locals.user!.id}`;
		if (tooManyAttempts(key, 10)) return fail(429, { testResult: { id: c.id, ok: false, message: 'Zu viele Tests – bitte kurz warten.' } });
		recordAttempt(key);
		try {
			await sendTo(c.type, c.config as ChannelConfig, {
				title: 'Unser Jahr: Test',
				body: 'Wenn du das liest, kommen Erinnerungen bei dir an.',
				url: config.publicOrigin ? `${config.publicOrigin}/settings` : undefined,
				tag: 'test'
			});
			return { testResult: { id: c.id, ok: true, message: 'Gesendet – kam es an?' } };
		} catch (e) {
			const message = e instanceof SendError ? e.message : 'Unbekannter Fehler.';
			if (e instanceof SendError && e.gone) db.delete(schema.notificationChannels).where(eq(schema.notificationChannels.id, c.id)).run();
			return fail(400, { testResult: { id: c.id, ok: false, message } });
		}
	},
	profile: async ({ request, locals }) => {
		const fd = await request.formData();
		const name = str(fd, 'name', 60);
		const accent = str(fd, 'accent', 10);
		if (!name) return fail(400, { profileError: 'Bitte einen Namen angeben.' });
		const valid = ACCENTS.some((a) => a.value === accent);
		const theme = str(fd, 'theme', 10);
		db.update(schema.users)
			.set({ name, ...(valid ? { accent } : {}), ...(['system', 'light', 'dark'].includes(theme) ? { theme } : {}) })
			.where(eq(schema.users.id, locals.user!.id))
			.run();
		return { profileSaved: true };
	},
	password: async ({ request, locals, cookies }) => {
		const fd = await request.formData();
		const current = str(fd, 'current', 200);
		const next = str(fd, 'next', 200);
		const u = db.select().from(schema.users).where(eq(schema.users.id, locals.user!.id)).get()!;
		const key = `pwchange:${u.id}`;
		if (tooManyAttempts(key, 8)) return fail(429, { pwError: 'Zu viele Versuche. Bitte später erneut probieren.' });
		if (u.passwordHash && !(await verifyPassword(current, u.passwordHash))) {
			recordAttempt(key);
			return fail(400, { pwError: 'Das aktuelle Passwort stimmt nicht.' });
		}
		const err = validatePassword(next);
		if (err) return fail(400, { pwError: err });
		db.update(schema.users).set({ passwordHash: await hashPassword(next) }).where(eq(schema.users.id, u.id)).run();
		// wer das alte Passwort kannte, fliegt raus – nur dieses Gerät bleibt angemeldet
		endOtherSessions(cookies, u.id);
		return { pwSaved: true };
	},
	email: async ({ request, locals }) => {
		const fd = await request.formData();
		const email = str(fd, 'email', 200).toLowerCase();
		const u = db.select().from(schema.users).where(eq(schema.users.id, locals.user!.id)).get()!;
		const key = `emailchange:${u.id}`;
		if (tooManyAttempts(key, 8)) return fail(429, { mailError: 'Zu viele Versuche. Bitte später erneut probieren.', email });
		if (!isEmail(email)) return fail(400, { mailError: 'Bitte eine gültige E-Mail-Adresse angeben.', email });
		if (email === u.email) return fail(400, { mailError: 'Das ist schon deine E-Mail-Adresse.', email });
		// wer nur eine fremde Sitzung hat, soll die Adresse (und damit „Passwort vergessen“) nicht übernehmen können
		if (u.passwordHash && !(await verifyPassword(str(fd, 'password', 200), u.passwordHash))) {
			recordAttempt(key);
			return fail(400, { mailError: 'Das Passwort stimmt nicht.', email });
		}
		recordAttempt(key);
		const taken = db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).get();
		if (taken) return fail(400, { mailError: 'Diese E-Mail-Adresse kann nicht verwendet werden.', email });
		try {
			db.update(schema.users).set({ email }).where(eq(schema.users.id, u.id)).run();
		} catch {
			// gleichzeitig vergeben (UNIQUE)
			return fail(400, { mailError: 'Diese E-Mail-Adresse kann nicht verwendet werden.', email });
		}
		if (u.email && config.smtp.host) {
			sendMail(
				u.email,
				'Unser Jahr: E-Mail-Adresse geändert',
				`Hallo ${u.name},\n\ndie E-Mail-Adresse deines Accounts bei Unser Jahr wurde gerade auf ${email} geändert.\n\nWarst du das nicht, melde dich bitte bei der Person, die Unser Jahr betreibt.`
			).catch((e) => console.error('Hinweis-Mail fehlgeschlagen', e));
		}
		return { mailSaved: true };
	},
	passkeyDelete: async ({ request, locals }) => {
		const ok = deletePasskey(locals.user!.id, str(await request.formData(), 'id', 1400));
		return ok ? { passkeyDeleted: true } : fail(404, { passkeyError: 'Diesen Passkey gibt es nicht.' });
	},
	logoutOthers: async ({ locals, cookies }) => {
		return { othersEnded: endOtherSessions(cookies, locals.user!.id) };
	}
};
