import { error, fail, redirect } from '@sveltejs/kit';
import { and, eq, gt, desc } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { newId, randomToken } from '#lib/server/auth.ts';
import { adminCount, displayNames, groupMembers, membership, requireGroup } from '#lib/server/access.ts';
import { deleteEntriesPermanently, deleteGroupFiles, purgeTrashEntry, restoreEntry, trashEntry } from '#lib/server/entries.ts';
import { createReset, RESET_ADMIN_TTL } from '#lib/server/password-reset.ts';
import { config } from '#lib/server/config.ts';
import { str } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals, url }) => {
	const { group, canModerate } = requireGroup(params.gid, locals.user!);
	const invites = canModerate
		? db
				.select()
				.from(schema.invites)
				.where(and(eq(schema.invites.groupId, group.id), gt(schema.invites.expiresAt, new Date())))
				.orderBy(desc(schema.invites.createdAt))
				.all()
				.filter((i) => i.uses < i.maxUses)
		: [];
	const members = groupMembers(group.id);
	const trashRows = canModerate
		? db.select().from(schema.trashEntries).where(eq(schema.trashEntries.groupId, group.id)).orderBy(desc(schema.trashEntries.createdAt)).all()
		: [];
	const name = displayNames(trashRows.flatMap((t) => [t.userId, t.removedBy].filter((x): x is string => !!x)), members);
	const trash = trashRows.map((t) => ({
		id: t.id,
		who: t.userId ? name(t.userId) : 'Gelöschter Account',
		removedBy: t.removedBy ? name(t.removedBy) : '–',
		year: t.year,
		month: t.month,
		reason: t.reason,
		photoCount: t.photoCount,
		removedAt: t.createdAt,
		expiresAt: new Date(t.createdAt.getTime() + config.trashRetentionDays * 864e5)
	}));
	return {
		group,
		canModerate,
		me: locals.user!.id,
		isInstanceAdmin: locals.user!.isInstanceAdmin,
		members,
		admins: members.filter((m) => m.role === 'admin').length,
		trash,
		invites,
		origin: url.origin,
		inviteValidDays: config.inviteValidDays,
		welcome: url.searchParams.has('welcome'),
		joined: url.searchParams.has('joined')
	};
};

export const actions: Actions = {
	rename: async ({ params, locals, request }) => {
		const { canModerate } = requireGroup(params.gid, locals.user!);
		if (!canModerate) error(403, 'Nur Admins dürfen das.');
		const name = str(await request.formData(), 'name', 60);
		if (!name) return fail(400, { error: 'Bitte einen Namen angeben.' });
		db.update(schema.groups).set({ name }).where(eq(schema.groups.id, params.gid)).run();
		return { renamed: true };
	},
	setPrompts: async ({ params, locals, request }) => {
		const { canModerate } = requireGroup(params.gid, locals.user!);
		if (!canModerate) error(403, 'Nur Admins dürfen das.');
		const on = (await request.formData()).get('prompts') === 'on';
		db.update(schema.groups).set({ prompts: on }).where(eq(schema.groups.id, params.gid)).run();
		return { promptsSaved: true };
	},
	invite: async ({ params, locals, request }) => {
		const { canModerate } = requireGroup(params.gid, locals.user!);
		if (!canModerate) error(403, 'Nur Admins dürfen einladen.');
		const fd = await request.formData();
		const maxUses = Math.min(Math.max(Number(str(fd, 'uses', 3)) || 1, 1), 50);
		const token = randomToken(18);
		const now = new Date();
		db.insert(schema.invites)
			.values({
				token,
				groupId: params.gid,
				createdBy: locals.user!.id,
				maxUses,
				expiresAt: new Date(now.getTime() + config.inviteValidDays * 864e5),
				createdAt: now
			})
			.run();
		return { created: token };
	},
	setRole: async ({ params, locals, request }) => {
		const { canModerate } = requireGroup(params.gid, locals.user!);
		if (!canModerate) error(403, 'Nur Admins dürfen Rollen ändern.');
		const fd = await request.formData();
		const userId = str(fd, 'userId', 64);
		const role = str(fd, 'role', 10);
		if (role !== 'admin' && role !== 'member') return fail(400, { memberError: 'Unbekannte Rolle.' });
		const m = membership(params.gid, userId);
		if (!m) return fail(404, { memberError: 'Mitglied nicht gefunden.' });
		if (m.role === 'admin' && role === 'member' && adminCount(params.gid) <= 1)
			return fail(400, { memberError: 'Die Gruppe braucht mindestens einen Admin. Mache zuerst jemand anderen zum Admin.' });
		db.update(schema.memberships)
			.set({ role })
			.where(and(eq(schema.memberships.groupId, params.gid), eq(schema.memberships.userId, userId)))
			.run();
		logAdmin(locals.user!.id, params.gid, userId, role === 'admin' ? 'make_admin' : 'remove_admin');
		return { roleChanged: true };
	},

	removeMember: async ({ params, locals, request }) => {
		const me = locals.user!;
		const { canModerate } = requireGroup(params.gid, me);
		if (!canModerate) error(403, 'Nur Admins dürfen Mitglieder entfernen.');
		const fd = await request.formData();
		const userId = str(fd, 'userId', 64);
		if (userId === me.id) return fail(400, { memberError: 'Um selbst zu gehen, nutze „Gruppe verlassen“.' });
		const m = membership(params.gid, userId);
		if (!m) return fail(404, { memberError: 'Mitglied nicht gefunden.' });
		if (m.role === 'admin' && adminCount(params.gid) <= 1) return fail(400, { memberError: 'Der letzte Admin kann nicht entfernt werden.' });
		const removeEntries = fd.get('removeEntries') === 'on';
		db.delete(schema.memberships).where(and(eq(schema.memberships.groupId, params.gid), eq(schema.memberships.userId, userId))).run();
		logAdmin(me.id, params.gid, userId, 'remove_member');
		if (removeEntries) {
			// vom Admin entfernt → in den Papierkorb (30 Tage wiederherstellbar, solange die Person wieder Mitglied wird)
			const entries = db.select({ id: schema.entries.id }).from(schema.entries).where(and(eq(schema.entries.groupId, params.gid), eq(schema.entries.userId, userId))).all();
			for (const e of entries) await trashEntry(e.id, { removedBy: me.id, reason: 'Mitglied entfernt' });
		}
		const removed = db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, userId)).get();
		return { memberRemoved: removed?.name ?? 'Mitglied' };
	},

	leave: async ({ params, locals, request }) => {
		const me = locals.user!;
		const { role } = requireGroup(params.gid, me);
		const members = groupMembers(params.gid);
		if (members.length === 1) return fail(400, { leaveError: 'Du bist das letzte Mitglied. Lösche die Gruppe stattdessen.' });
		if (role === 'admin' && adminCount(params.gid) <= 1)
			return fail(400, { leaveError: 'Du bist der einzige Admin. Mache zuerst jemand anderen zum Admin.' });
		const fd = await request.formData();
		const deleteMine = fd.get('deleteMine') === 'on';
		db.delete(schema.memberships).where(and(eq(schema.memberships.groupId, params.gid), eq(schema.memberships.userId, me.id))).run();
		if (deleteMine) {
			// auf eigenen Wunsch → sofort endgültig
			const entries = db.select({ id: schema.entries.id }).from(schema.entries).where(and(eq(schema.entries.groupId, params.gid), eq(schema.entries.userId, me.id))).all();
			await deleteEntriesPermanently(entries.map((e) => e.id));
		}
		redirect(303, '/groups?left=1');
	},

	deleteGroup: async ({ params, locals, request }) => {
		const { group, canModerate } = requireGroup(params.gid, locals.user!);
		if (!canModerate) error(403, 'Nur Admins dürfen die Gruppe löschen.');
		const confirmName = str(await request.formData(), 'confirmName', 100);
		if (confirmName !== group.name) return fail(400, { deleteError: 'Der eingegebene Name stimmt nicht mit dem Gruppennamen überein.' });
		await deleteGroupFiles(group.id);
		db.delete(schema.groups).where(eq(schema.groups.id, group.id)).run(); // Einträge, Fotos, Einladungen usw. per Cascade
		redirect(303, '/groups?deleted=1');
	},

	restore: async ({ params, locals, request }) => {
		const { canModerate } = requireGroup(params.gid, locals.user!);
		if (!canModerate) error(403, 'Nur Admins dürfen den Papierkorb verwalten.');
		const r = await restoreEntry(str(await request.formData(), 'trashId', 64), params.gid, locals.user!.id);
		if (!r.ok) return fail(400, { trashError: r.reason });
		return { restored: true };
	},

	purge: async ({ params, locals, request }) => {
		const { canModerate } = requireGroup(params.gid, locals.user!);
		if (!canModerate) error(403, 'Nur Admins dürfen den Papierkorb verwalten.');
		const ok = await purgeTrashEntry(str(await request.formData(), 'trashId', 64), params.gid);
		if (!ok) return fail(404, { trashError: 'Nicht mehr im Papierkorb.' });
		return { purged: true };
	},

	resetLink: async ({ params, locals, request, url }) => {
		const me = locals.user!;
		requireGroup(params.gid, me);
		// Nur der Instanz-Admin: sonst könnten Gruppen-Admins die Accounts anderer übernehmen
		if (!me.isInstanceAdmin) error(403, 'Nur der Instanz-Admin kann Passwort-Links erstellen.');
		const userId = str(await request.formData(), 'userId', 64);
		if (userId === me.id) return fail(400, { memberError: 'Dein eigenes Passwort änderst du unter „Konto“.' });
		if (!membership(params.gid, userId)) return fail(404, { memberError: 'Mitglied nicht gefunden.' });
		const token = createReset(userId, me.id, RESET_ADMIN_TTL);
		logAdmin(me.id, params.gid, userId, 'reset_link');
		return { resetLink: { userId, url: `${url.origin}/passwort/neu/${token}` } };
	},
	revoke: async ({ params, locals, request }) => {
		const { canModerate } = requireGroup(params.gid, locals.user!);
		if (!canModerate) error(403, 'Nur Admins dürfen das.');
		const token = str(await request.formData(), 'token', 100);
		db.delete(schema.invites)
			.where(and(eq(schema.invites.token, token), eq(schema.invites.groupId, params.gid)))
			.run();
		return { revoked: true };
	}
};

function logAdmin(adminId: string, groupId: string, targetUserId: string, action: string) {
	db.insert(schema.adminLog).values({ id: newId(), adminId, action, groupId, targetUserId, createdAt: new Date() }).run();
}
