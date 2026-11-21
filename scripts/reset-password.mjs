// Notfall-Reset ohne E-Mail, z. B. wenn der Admin sein Passwort vergessen hat:
//
//   docker exec unser-jahr node scripts/reset-password.mjs chris@example.lan
//
// Gibt einen einmaligen Link aus (24 Stunden gültig). Läuft direkt gegen die Datenbank.
import crypto from 'node:crypto';
import path from 'node:path';
import Database from 'better-sqlite3';

const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!email) {
	console.error('Aufruf: node scripts/reset-password.mjs <E-Mail-Adresse>');
	process.exit(2);
}
const dbPath = process.env.DB_PATH ?? path.join(process.env.DATA_DIR ?? path.resolve('data'), 'db', 'app.sqlite');
const db = new Database(dbPath, { fileMustExist: true });
db.pragma('foreign_keys = ON');
const user = db.prepare('select id, name from users where email = ?').get(email);
if (!user) {
	console.error(`Kein Account mit der E-Mail ${email}.`);
	process.exit(1);
}
const token = crypto.randomBytes(32).toString('base64url');
const hash = crypto.createHash('sha256').update(token).digest('hex');
const now = Date.now();
db.transaction(() => {
	db.prepare('delete from password_resets where user_id = ?').run(user.id);
	db.prepare('insert into password_resets (id, user_id, created_by, expires_at, created_at) values (?, ?, null, ?, ?)').run(hash, user.id, now + 24 * 3600e3, now);
})();
const origin = (process.env.ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
console.log(`Link für ${user.name} (24 Stunden gültig, einmalig):\n${origin}/passwort/neu/${token}`);
