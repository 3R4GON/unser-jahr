import { real, sqliteTable, text, integer, primaryKey, uniqueIndex, index } from 'drizzle-orm/sqlite-core';

const ts = (name: string) => integer(name, { mode: 'timestamp_ms' });

export const users = sqliteTable('users', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	email: text('email').unique(),
	passwordHash: text('password_hash'),
	oidcSub: text('oidc_sub').unique(),
	isInstanceAdmin: integer('is_instance_admin', { mode: 'boolean' }).notNull().default(false),
	accent: text('accent').notNull().default('#B4532A'),
	/** Darstellung: system (folgt dem Gerät), light, dark */
	theme: text('theme').notNull().default('system'),
	/** Benachrichtigungen: Erinnerung vor Monatsende, Upload der anderen, „Vor einem Jahr“, Jahresrückblick fertig */
	notifyReminder: integer('notify_reminder', { mode: 'boolean' }).notNull().default(true),
	notifyUploads: integer('notify_uploads', { mode: 'boolean' }).notNull().default(true),
	notifyYearAgo: integer('notify_year_ago', { mode: 'boolean' }).notNull().default(false),
	notifyReview: integer('notify_review', { mode: 'boolean' }).notNull().default(true),
	createdAt: ts('created_at').notNull()
});

export const sessions = sqliteTable('sessions', {
	id: text('id').primaryKey(), // sha256(token)
	userId: text('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	expiresAt: ts('expires_at').notNull()
});

export const groups = sqliteTable('groups', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	/** Monatsfrage beim Hochladen anzeigen */
	prompts: integer('prompts', { mode: 'boolean' }).notNull().default(true),
	createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
	createdAt: ts('created_at').notNull()
});

export const memberships = sqliteTable(
	'memberships',
	{
		groupId: text('group_id')
			.notNull()
			.references(() => groups.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		role: text('role', { enum: ['admin', 'member'] }).notNull().default('member'),
		joinedAt: ts('joined_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.groupId, t.userId] })]
);

export const invites = sqliteTable('invites', {
	token: text('token').primaryKey(),
	groupId: text('group_id')
		.notNull()
		.references(() => groups.id, { onDelete: 'cascade' }),
	createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
	expiresAt: ts('expires_at').notNull(),
	maxUses: integer('max_uses').notNull().default(1),
	uses: integer('uses').notNull().default(0),
	createdAt: ts('created_at').notNull()
});

export const entries = sqliteTable(
	'entries',
	{
		id: text('id').primaryKey(),
		groupId: text('group_id')
			.notNull()
			.references(() => groups.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		year: integer('year').notNull(),
		month: integer('month').notNull(), // 1–12
		title: text('title').notNull().default(''),
		note: text('note').notNull().default(''),
		/** Monatsfrage, die beim Hochladen angezeigt wurde */
		prompt: text('prompt').notNull().default(''),
		createdAt: ts('created_at').notNull()
	},
	(t) => [
		uniqueIndex('entries_unique_slot').on(t.groupId, t.userId, t.year, t.month),
		index('entries_group_period').on(t.groupId, t.year, t.month)
	]
);

export const photos = sqliteTable(
	'photos',
	{
		id: text('id').primaryKey(),
		entryId: text('entry_id')
			.notNull()
			.references(() => entries.id, { onDelete: 'cascade' }),
		kind: text('kind', { enum: ['main', 'extra'] }).notNull(),
		position: integer('position').notNull(), // 0 = main, 1–3 = extras
		originalPath: text('original_path').notNull(), // relativ zu PHOTOS_DIR
		originalName: text('original_name').notNull().default(''),
		mime: text('mime').notNull(),
		width: integer('width').notNull(),
		height: integer('height').notNull(),
		takenAt: ts('taken_at'),
		/** Aufnahmeort aus EXIF (WGS84), null = keiner im Bild */
		lat: real('lat'),
		lng: real('lng'),
		/** Ort schon ausgelesen (für Nachtrag bei älteren Fotos) */
		geoChecked: integer('geo_checked', { mode: 'boolean' }).notNull().default(false),
		sha256: text('sha256').notNull(),
		createdAt: ts('created_at').notNull()
	},
	(t) => [uniqueIndex('photos_entry_position').on(t.entryId, t.position)]
);

export const reactions = sqliteTable(
	'reactions',
	{
		entryId: text('entry_id')
			.notNull()
			.references(() => entries.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		type: text('type').notNull(),
		createdAt: ts('created_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.entryId, t.userId] })]
);

export const comments = sqliteTable(
	'comments',
	{
		id: text('id').primaryKey(),
		entryId: text('entry_id')
			.notNull()
			.references(() => entries.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		text: text('text').notNull(),
		createdAt: ts('created_at').notNull()
	},
	(t) => [uniqueIndex('comments_entry_user').on(t.entryId, t.userId)]
);

export const notificationChannels = sqliteTable('notification_channels', {
	id: text('id').primaryKey(),
	userId: text('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	type: text('type', { enum: ['ntfy', 'gotify', 'email', 'webhook', 'webpush'] }).notNull(),
	config: text('config', { mode: 'json' }).notNull(),
	enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
	createdAt: ts('created_at').notNull()
});

export const reminderLog = sqliteTable(
	'reminder_log',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		groupId: text('group_id')
			.notNull()
			.references(() => groups.id, { onDelete: 'cascade' }),
		year: integer('year').notNull(),
		month: integer('month').notNull(),
		sentAt: ts('sent_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.groupId, t.year, t.month] })]
);

export const adminLog = sqliteTable('admin_log', {
	id: text('id').primaryKey(),
	adminId: text('admin_id').references(() => users.id, { onDelete: 'set null' }),
	action: text('action').notNull(),
	groupId: text('group_id'),
	targetUserId: text('target_user_id'),
	year: integer('year'),
	month: integer('month'),
	reason: text('reason').notNull().default(''),
	trashPath: text('trash_path'),
	createdAt: ts('created_at').notNull()
});

/** Von Admins entfernte Einträge – 30 Tage wiederherstellbar. Dateien liegen in photos/trash/<folder>. */
export const trashEntries = sqliteTable(
	'trash_entries',
	{
		id: text('id').primaryKey(),
		groupId: text('group_id')
			.notNull()
			.references(() => groups.id, { onDelete: 'cascade' }),
		userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
		year: integer('year').notNull(),
		month: integer('month').notNull(),
		removedBy: text('removed_by').references(() => users.id, { onDelete: 'set null' }),
		reason: text('reason').notNull().default(''),
		/** JSON: Eintrag, Fotos, Reaktionen, Kommentare zum Wiederherstellen */
		snapshot: text('snapshot', { mode: 'json' }).notNull(),
		folder: text('folder').notNull(), // relativ zu PHOTOS_DIR
		photoCount: integer('photo_count').notNull(),
		createdAt: ts('created_at').notNull()
	},
	(t) => [index('trash_group').on(t.groupId)]
);

export const passwordResets = sqliteTable('password_resets', {
	id: text('id').primaryKey(), // sha256(token)
	userId: text('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
	expiresAt: ts('expires_at').notNull(),
	createdAt: ts('created_at').notNull()
});

/** Versandprotokoll für einmalige Nachrichten (Vor einem Jahr, Jahresrückblick). month = 0 für jahresbezogene */
export const notificationLog = sqliteTable(
	'notification_log',
	{
		kind: text('kind').notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		groupId: text('group_id')
			.notNull()
			.references(() => groups.id, { onDelete: 'cascade' }),
		year: integer('year').notNull(),
		month: integer('month').notNull(),
		sentAt: ts('sent_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.kind, t.userId, t.groupId, t.year, t.month] })]
);

/** Lese-Tokens für Home Assistant & Co. – gespeichert nur als SHA-256 */
export const apiTokens = sqliteTable('api_tokens', {
	id: text('id').primaryKey(), // sha256(token)
	userId: text('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	name: text('name').notNull(),
	createdAt: ts('created_at').notNull(),
	lastUsedAt: ts('last_used_at')
});

/** Eigener Bildausschnitt pro Person, Foto und Seitenverhältnis (z. B. für den Bilderrahmen 1:1). Koordinaten 0–1 relativ zum gedrehten Bild. */
export const photoCrops = sqliteTable(
	'photo_crops',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		photoId: text('photo_id')
			.notNull()
			.references(() => photos.id, { onDelete: 'cascade' }),
		aspectW: integer('aspect_w').notNull(),
		aspectH: integer('aspect_h').notNull(),
		x: real('x').notNull(),
		y: real('y').notNull(),
		w: real('w').notNull(),
		h: real('h').notNull(),
		updatedAt: ts('updated_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.photoId, t.aspectW, t.aspectH] })]
);

/** Immich-API-Schlüssel pro Person – AES-256-GCM verschlüsselt (Schlüssel in data/db/secret.key), nie im Klartext an den Browser */
export const immichKeys = sqliteTable('immich_keys', {
	userId: text('user_id')
		.primaryKey()
		.references(() => users.id, { onDelete: 'cascade' }),
	keyEnc: text('key_enc').notNull(),
	/** eigene Immich-Benutzer-ID (für das Teilen des gemeinsamen Albums) */
	immichUserId: text('immich_user_id'),
	createdAt: ts('created_at').notNull()
});

/** Lieblingsbild des Jahres: pro Person, Gruppe und Jahr ein Foto (ab dem 30.12. wählbar) */
export const favorites = sqliteTable(
	'favorites',
	{
		groupId: text('group_id')
			.notNull()
			.references(() => groups.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		year: integer('year').notNull(),
		photoId: text('photo_id')
			.notNull()
			.references(() => photos.id, { onDelete: 'cascade' }),
		updatedAt: ts('updated_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.groupId, t.userId, t.year] })]
);

/** Gemeinsames Immich-Album „Unsere gemeinsamen Jahre“ – eins pro Gruppe, angelegt mit dem Schlüssel von owner */
export const immichAlbums = sqliteTable('immich_albums', {
	groupId: text('group_id')
		.primaryKey()
		.references(() => groups.id, { onDelete: 'cascade' }),
	albumId: text('album_id').notNull(),
	ownerUserId: text('owner_user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	createdAt: ts('created_at').notNull()
});

/** Wer seine Bilder automatisch ins Gruppen-Album gibt (+ Stand des letzten Abgleichs) */
export const immichAlbumMembers = sqliteTable(
	'immich_album_members',
	{
		groupId: text('group_id')
			.notNull()
			.references(() => groups.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		enabledAt: ts('enabled_at').notNull(),
		/** im Album freigegeben (bei Nicht-Besitzer) */
		sharedAt: ts('shared_at'),
		lastSyncAt: ts('last_sync_at'),
		lastError: text('last_error')
	},
	(t) => [primaryKey({ columns: [t.groupId, t.userId] })]
);

/** Zuordnung Foto → Immich-Asset (aus Immich übernommen, gefunden oder hochgeladen) und ob es im Album ist */
export const photoImmich = sqliteTable('photo_immich', {
	photoId: text('photo_id')
		.primaryKey()
		.references(() => photos.id, { onDelete: 'cascade' }),
	userId: text('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	assetId: text('asset_id').notNull(),
	inAlbum: text('in_album')
});

/** Passkeys (WebAuthn) – öffentlicher Schlüssel je Gerät, nie ein Geheimnis */
export const passkeys = sqliteTable('passkeys', {
	/** Credential-ID (base64url) */
	id: text('id').primaryKey(),
	userId: text('user_id')
		.notNull()
		.references(() => users.id, { onDelete: 'cascade' }),
	publicKey: text('public_key').notNull(),
	counter: integer('counter').notNull().default(0),
	transports: text('transports'),
	name: text('name').notNull(),
	createdAt: ts('created_at').notNull(),
	lastUsedAt: ts('last_used_at')
});
