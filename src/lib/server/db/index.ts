import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { building } from '$app/environment';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { config } from '../config';
import * as schema from './schema';

if (!building) fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

// Beim Build (Analyse der Routen) nur eine In-Memory-DB öffnen
const sqlite = new Database(building ? ':memory:' : config.dbPath);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

export const db = drizzle(sqlite, { schema });
export { schema };

function findMigrations() {
	const candidates = [
		process.env.MIGRATIONS_DIR,
		path.resolve('drizzle'),
		path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../../drizzle')
	].filter(Boolean) as string[];
	for (const dir of candidates) {
		if (fs.existsSync(path.join(dir, 'meta', '_journal.json'))) return dir;
	}
	throw new Error('Migrationsordner "drizzle" nicht gefunden (MIGRATIONS_DIR setzen).');
}

migrate(db, { migrationsFolder: findMigrations() });
