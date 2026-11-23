import path from 'node:path';

const env = process.env;

function parseSize(v: string) {
	const m = /^(\d+(?:\.\d+)?)\s*([KMG]?)/i.exec(v.trim());
	if (!m) return Infinity;
	const mult = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 }[m[2].toUpperCase() as '' | 'K' | 'M' | 'G'];
	return Number(m[1]) * mult;
}

const dataDir = env.DATA_DIR ?? path.resolve('data');

export const config = {
	dbPath: env.DB_PATH ?? path.join(dataDir, 'db', 'app.sqlite'),
	photosDir: env.PHOTOS_DIR ?? path.join(dataDir, 'photos'),
	maxUploadMb: Number(env.MAX_UPLOAD_MB ?? 60),
	/** Gesamtgröße eines Requests (adapter-node BODY_SIZE_LIMIT, z. B. "250M") in MB */
	maxRequestMb: parseSize(env.BODY_SIZE_LIMIT ?? '512K') / 1024 / 1024,
	trashRetentionDays: Number(env.TRASH_RETENTION_DAYS ?? 30),
	inviteValidDays: Number(env.INVITE_VALID_DAYS ?? 7),
	allowLocalLogin: (env.ALLOW_LOCAL_LOGIN ?? 'true') !== 'false',
	oidc: {
		issuer: env.OIDC_ISSUER ?? '',
		clientId: env.OIDC_CLIENT_ID ?? '',
		clientSecret: env.OIDC_CLIENT_SECRET ?? '',
		buttonLabel: env.OIDC_BUTTON_LABEL ?? 'Mit SSO anmelden',
		autoRegister: (env.OIDC_AUTO_REGISTER ?? 'false') === 'true',
		allowHttp: (env.OIDC_ALLOW_HTTP ?? 'false') === 'true'
	},
	smtp: {
		host: env.SMTP_HOST ?? '',
		port: Number(env.SMTP_PORT ?? 587),
		secure: (env.SMTP_SECURE ?? 'false') === 'true',
		user: env.SMTP_USER ?? '',
		pass: env.SMTP_PASS ?? '',
		from: env.SMTP_FROM ?? 'Unser Jahr <unser-jahr@localhost>'
	},
	notify: {
		/** Optional: nur diese Hosts für ntfy/Gotify/Webhook erlauben (kommagetrennt) */
		allowedHosts: (env.NOTIFY_ALLOWED_HOSTS ?? '')
			.split(',')
			.map((h) => h.trim().toLowerCase())
			.filter(Boolean),
		vapidSubject: env.VAPID_SUBJECT ?? (env.ORIGIN?.startsWith('https://') ? env.ORIGIN : 'mailto:admin@localhost')
	},
	reminders: {
		daysBefore: Number(env.REMINDER_DAYS_BEFORE ?? 7),
		hour: Number(env.REMINDER_HOUR ?? 18),
		checkSeconds: Number(env.REMINDER_CHECK_SECONDS ?? 600),
		/** nur für Tests: feste „jetzt“-Zeit für den Erinnerungslauf */
		testNow: env.UJ_TEST_NOW ?? ''
	},
	map: {
		/** Kachel-Server, vom Container abgerufen und zwischengespeichert. „off“ = Karte ohne Hintergrund */
		tileUrl: (env.MAP_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png').trim(),
		attribution: env.MAP_ATTRIBUTION ?? '© OpenStreetMap-Mitwirkende',
		cacheDir: path.join(dataDir, 'tiles'),
		cacheMb: Number(env.MAP_TILE_CACHE_MB ?? 300),
		maxZoom: 18
	},
	couples: {
		/** Wartezeit, bevor „… hat hochgeladen“ verschickt wird (bündelt nachgetragene Monate) */
		uploadDelaySeconds: Number(env.UPLOAD_NOTIFY_DELAY_SECONDS ?? 120)
	},
	publicOrigin: env.ORIGIN ?? '',
	get oidcEnabled() {
		return Boolean(this.oidc.issuer && this.oidc.clientId);
	}
};
