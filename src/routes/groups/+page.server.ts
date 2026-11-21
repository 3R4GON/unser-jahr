import { fail, redirect } from '@sveltejs/kit';
import { db, schema } from '$lib/server/db';
import { newId } from '$lib/server/auth';
import { str } from '$lib/server/forms';
import type { Actions } from './$types';

export const actions: Actions = {
	create: async ({ request, locals }) => {
		const fd = await request.formData();
		const name = str(fd, 'name', 60);
		if (!name) return fail(400, { error: 'Bitte einen Gruppennamen angeben.' });
		const id = newId();
		const now = new Date();
		db.transaction((tx) => {
			tx.insert(schema.groups).values({ id, name, createdBy: locals.user!.id, createdAt: now }).run();
			tx.insert(schema.memberships).values({ groupId: id, userId: locals.user!.id, role: 'admin', joinedAt: now }).run();
		});
		redirect(303, `/g/${id}/settings?welcome=1`);
	}
};
