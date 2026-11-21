import crypto from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import { db, schema } from './db';
import { randomToken } from './auth';

const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
export const RESET_MAIL_TTL = 60 * 60 * 1000; // 1 Stunde für Links per E-Mail
export const RESET_ADMIN_TTL = 24 * 60 * 60 * 1000; // 24 Stunden für Links vom Admin

/** Erstellt einen einmaligen Reset-Token. Ältere Tokens der Person werden ungültig. */
export function createReset(userId: string, createdBy: string | null, ttl: number) {
	const token = randomToken(32);
	const now = Date.now();
	db.transaction((tx) => {
		tx.delete(schema.passwordResets).where(eq(schema.passwordResets.userId, userId)).run();
		tx.insert(schema.passwordResets)
			.values({ id: hash(token), userId, createdBy, expiresAt: new Date(now + ttl), createdAt: new Date(now) })
			.run();
	});
	return token;
}

/** Gültigen Reset nachschlagen (ohne ihn zu verbrauchen) */
export function findReset(token: string) {
	if (!token || token.length > 100) return null;
	const row = db
		.select({ r: schema.passwordResets, name: schema.users.name, email: schema.users.email })
		.from(schema.passwordResets)
		.innerJoin(schema.users, eq(schema.users.id, schema.passwordResets.userId))
		.where(eq(schema.passwordResets.id, hash(token)))
		.get();
	if (!row || row.r.expiresAt.getTime() < Date.now()) return null;
	return { userId: row.r.userId, name: row.name, email: row.email };
}

/** Token verbrauchen: liefert die userId genau einmal */
export function consumeReset(token: string) {
	const found = findReset(token);
	if (!found) return null;
	const res = db.delete(schema.passwordResets).where(eq(schema.passwordResets.id, hash(token))).run();
	return res.changes === 1 ? found.userId : null;
}

export function purgeExpiredResets() {
	db.delete(schema.passwordResets).where(lt(schema.passwordResets.expiresAt, new Date())).run();
}
