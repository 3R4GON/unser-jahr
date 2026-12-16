// Gemeinsame Helfer für die Tests: Server mit Temp-Daten starten, HTTP-Client mit Cookies, Mini-Testframework.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

// Tests und gestarteter Server rechnen in derselben Zeitzone – auch auf CI-Runnern ohne TZ (dort sonst UTC vs. Berlin)
process.env.TZ ??= 'Europe/Berlin';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function freePort() {
	return new Promise((r) => {
		const s = net.createServer().listen(0, () => {
			const p = s.address().port;
			s.close(() => r(p));
		});
	});
}

/** Startet ./build mit eigenem Datenordner. Gibt { base, tmp, stop, log, db } zurück. */
export async function startServer(env = {}) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unser-jahr-test-'));
	const port = await freePort();
	// UJ_TEST_HOST=localhost für Passkeys (WebAuthn erlaubt keine IP-Adressen)
	const base = `http://${env.UJ_TEST_HOST ?? '127.0.0.1'}:${port}`;
	const proc = spawn(process.execPath, [path.join(root, 'build')], {
		env: {
			...process.env,
			PORT: String(port),
			HOST: '127.0.0.1',
			ORIGIN: base,
			DATA_DIR: tmp,
			MIGRATIONS_DIR: path.join(root, 'drizzle'),
			BODY_SIZE_LIMIT: '20M',
			TZ: process.env.TZ ?? 'Europe/Berlin',
			...env
		},
		stdio: ['ignore', 'pipe', 'pipe']
	});
	let log = '';
	proc.stdout.on('data', (d) => (log += d));
	proc.stderr.on('data', (d) => (log += d));
	for (let i = 0; i < 80; i++) {
		try {
			if ((await fetch(base + '/api/health')).ok) break;
		} catch {
			/* noch nicht bereit */
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	const dbPath = path.join(tmp, 'db', 'app.sqlite');
	const q = (sql, ...a) => {
		const d = new Database(dbPath);
		try {
			return d.prepare(sql).all(...a);
		} finally {
			d.close();
		}
	};
	const exec = (sql, ...a) => {
		const d = new Database(dbPath);
		try {
			return d.prepare(sql).run(...a);
		} finally {
			d.close();
		}
	};
	return {
		base,
		port,
		tmp,
		q,
		one: (sql, ...a) => q(sql, ...a)[0],
		exec,
		get log() {
			return log;
		},
		stop() {
			proc.kill();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	};
}

export class Client {
	cookies = new Map();
	constructor(base) {
		this.base = base;
	}
	header() {
		return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
	}
	store(res) {
		for (const c of res.headers.getSetCookie()) {
			const [pair, ...attrs] = c.split(';');
			const [k, v] = pair.split('=');
			const expired = attrs.some((a) => /max-age=0|expires=thu, 01 jan 1970/i.test(a.trim()));
			if (expired || v === '') this.cookies.delete(k);
			else this.cookies.set(k, v);
		}
	}
	async req(url, opts = {}) {
		const headers = { origin: this.base, ...(opts.headers ?? {}) };
		if (headers.origin === null) delete headers.origin;
		if (this.cookies.size) headers.cookie = this.header();
		const res = await fetch(this.base + url, { redirect: 'manual', ...opts, headers });
		this.store(res);
		return res;
	}
	get(url) {
		return this.req(url, { headers: { accept: 'text/html' } });
	}
	post(url, fields, headers = {}) {
		const body = fields instanceof FormData ? fields : new URLSearchParams(fields);
		return this.req(url, { method: 'POST', body, headers: { accept: 'text/html', ...headers } });
	}
	async action(url, fields, headers = {}) {
		const body = fields instanceof FormData ? fields : new URLSearchParams(fields);
		const res = await this.req(url, {
			method: 'POST',
			body,
			headers: { accept: 'application/json', 'x-sveltekit-action': 'true', ...headers }
		});
		const text = await res.text();
		try {
			const json = JSON.parse(text);
			return { http: res.status, status: json.status ?? res.status, ...json };
		} catch {
			return { http: res.status, raw: text };
		}
	}
}

/**
 * Standard-Testdaten: Chris (Instanz-Admin) und Sam in der Gruppe „Wir zwei“.
 * Mit `eve`: Eve in einer eigenen Gruppe „Andere“ – ohne Zugriff auf „Wir zwei“.
 */
export async function setupCouple(srv, { eve: withEve = false } = {}) {
	const chris = new Client(srv.base);
	const sam = new Client(srv.base);
	const eve = new Client(srv.base);
	await chris.post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' });
	const gid = srv.one('select id from groups').id;
	await chris.action(`/g/${gid}/settings?/invite`, { uses: '1' });
	await sam.post(`/invite/${srv.one('select token from invites').token}?/register`, { name: 'Sam', email: 'sam@example.com', password: 'geheimgeheim2' });
	let other;
	if (withEve) {
		await chris.post('/groups?/create', { name: 'Andere' });
		other = srv.one("select id from groups where name='Andere'").id;
		await chris.action(`/g/${other}/settings?/invite`, { uses: '1' });
		await eve.post(`/invite/${srv.one('select token from invites where group_id=? and uses=0', other).token}?/register`, { name: 'Eve', email: 'eve@example.com', password: 'geheimgeheim3' });
	}
	return { chris, sam, eve, gid, other };
}

/** Bricht mit klarer Meldung ab, wenn ein Kommandozeilen-Werkzeug fehlt (statt „spawnSync … ENOENT“ mitten im Test). */
export function requireTools(tools, hint) {
	const missing = tools.filter((t) => spawnSync(t, ['-v'], { stdio: 'ignore' }).error);
	if (missing.length) {
		console.error(`Fehlt: ${missing.join(', ')} – ${hint}`);
		process.exit(1);
	}
}

export function makeRunner() {
	let passed = 0;
	const failures = [];
	const warnings = [];
	return {
		async test(name, fn) {
			try {
				await fn();
				passed++;
				console.log(`  ✓ ${name}`);
			} catch (e) {
				failures.push({ name, e });
				console.log(`  ✗ ${name}\n      ${String(e.message).split('\n').join('\n      ')}`);
			}
		},
		warn(msg) {
			warnings.push(msg);
		},
		summary() {
			if (warnings.length) console.log(`\nHinweise (${warnings.length}):\n  - ${warnings.join('\n  - ')}`);
			console.log(`\n${passed} bestanden, ${failures.length} fehlgeschlagen`);
			return failures.length;
		}
	};
}

export function assert(cond, msg) {
	if (!cond) throw new Error(msg);
}
export const eq = (a, b, msg) =>
	assert(a === b, `${msg ?? ''} – erwartet ${JSON.stringify(b)}, bekommen ${JSON.stringify(a)}`);

export const period = (() => {
	const now = new Date();
	const Y = now.getFullYear();
	const M = now.getMonth() + 1;
	const prev = M === 1 ? { y: Y - 1, m: 12 } : { y: Y, m: M - 1 };
	return { Y, M, prev };
})();
