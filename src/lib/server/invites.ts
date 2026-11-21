import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from './db';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function findInvite(token: string, exec: typeof db | Tx = db) {
	const inv = exec
		.select({ invite: schema.invites, groupName: schema.groups.name })
		.from(schema.invites)
		.innerJoin(schema.groups, eq(schema.groups.id, schema.invites.groupId))
		.where(eq(schema.invites.token, token))
		.get();
	if (!inv) return { ok: false as const, reason: 'Diese Einladung gibt es nicht.' };
	if (inv.invite.expiresAt.getTime() < Date.now())
		return { ok: false as const, reason: 'Diese Einladung ist abgelaufen.' };
	if (inv.invite.uses >= inv.invite.maxUses)
		return { ok: false as const, reason: 'Diese Einladung wurde bereits verwendet.' };
	return { ok: true as const, invite: inv.invite, groupName: inv.groupName };
}

/** Einladung einlösen – innerhalb einer bestehenden Transaktion. */
export function redeemInTx(tx: Tx, token: string, userId: string): { groupId: string } | { error: string } {
	const found = findInvite(token, tx);
	if (!found.ok) return { error: found.reason };
	const { invite } = found;
	const already = tx
		.select()
		.from(schema.memberships)
		.where(and(eq(schema.memberships.groupId, invite.groupId), eq(schema.memberships.userId, userId)))
		.get();
	if (already) return { groupId: invite.groupId }; // verbraucht keine Nutzung
	tx.insert(schema.memberships).values({ groupId: invite.groupId, userId, role: 'member', joinedAt: new Date() }).run();
	tx.update(schema.invites)
		.set({ uses: sql`${schema.invites.uses} + 1` })
		.where(eq(schema.invites.token, token))
		.run();
	return { groupId: invite.groupId };
}

/** Tritt der Gruppe bei. Gibt die groupId zurück oder einen Fehlertext. */
export function redeemInvite(token: string, userId: string) {
	return db.transaction((tx) => redeemInTx(tx, token, userId));
}
