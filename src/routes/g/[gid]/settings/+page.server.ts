import { error, fail } from '@sveltejs/kit';
import { and, eq, gt, desc } from 'drizzle-orm';
import { db, schema } from '#lib/server/db/index.ts';
import { randomToken } from '#lib/server/auth.ts';
import { groupMembers, requireGroup } from '#lib/server/access.ts';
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
	return {
		group,
		canModerate,
		members: groupMembers(group.id),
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
