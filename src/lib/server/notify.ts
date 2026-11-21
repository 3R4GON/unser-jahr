import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import * as webpush from 'web-push';
import { and, eq } from 'drizzle-orm';
import { db, schema } from './db';
import { config } from './config';
import { isEmail } from './forms';

export type Message = { title: string; body: string; url?: string; tag?: string };

export const CHANNEL_TYPES = ['ntfy', 'gotify', 'email', 'webhook', 'webpush'] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

type NtfyCfg = { server: string; topic: string; token?: string };
type GotifyCfg = { server: string; token: string };
type EmailCfg = { to: string };
type WebhookCfg = { url: string; secret?: string };
type WebpushCfg = { endpoint: string; keys: { p256dh: string; auth: string }; device?: string };
export type ChannelConfig = NtfyCfg | GotifyCfg | EmailCfg | WebhookCfg | WebpushCfg;

export const MAX_CHANNELS = 10;

// ---------- Validierung ----------

/** Nur http(s), keine Zugangsdaten in der URL; optional auf erlaubte Hosts beschränkt. */
export function checkUrl(raw: string): URL | string {
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return 'Bitte eine vollständige Adresse mit http:// oder https:// angeben.';
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Nur http:// und https:// sind erlaubt.';
	if (u.username || u.password) return 'Bitte keine Zugangsdaten in die Adresse schreiben.';
	const allowed = config.notify.allowedHosts;
	if (allowed.length && !allowed.includes(u.hostname.toLowerCase()))
		return `Dieser Server ist nicht freigegeben (NOTIFY_ALLOWED_HOSTS).`;
	return u;
}

const trimSlash = (s: string) => s.replace(/\/+$/, '');

export function parseChannel(type: string, f: Record<string, string>): { config: ChannelConfig } | { error: string } {
	switch (type) {
		case 'ntfy': {
			const u = checkUrl(f.server || 'https://ntfy.sh');
			if (typeof u === 'string') return { error: u };
			const topic = (f.topic ?? '').trim();
			if (!/^[A-Za-z0-9_-]{1,64}$/.test(topic)) return { error: 'Das Topic darf nur Buchstaben, Ziffern, - und _ enthalten.' };
			const token = (f.token ?? '').trim().slice(0, 300);
			return { config: { server: trimSlash(u.href), topic, ...(token ? { token } : {}) } };
		}
		case 'gotify': {
			const u = checkUrl(f.server ?? '');
			if (typeof u === 'string') return { error: u };
			const token = (f.token ?? '').trim();
			if (!/^[A-Za-z0-9._-]{4,300}$/.test(token)) return { error: 'Bitte den App-Token aus Gotify eintragen.' };
			return { config: { server: trimSlash(u.href), token } };
		}
		case 'email': {
			if (!config.smtp.host) return { error: 'E-Mail ist auf diesem Server nicht eingerichtet (SMTP_HOST fehlt).' };
			const to = (f.to ?? '').trim().toLowerCase();
			if (!isEmail(to) || to.length > 200) return { error: 'Bitte eine gültige E-Mail-Adresse angeben.' };
			return { config: { to } };
		}
		case 'webhook': {
			const u = checkUrl(f.url ?? '');
			if (typeof u === 'string') return { error: u };
			const secret = (f.secret ?? '').trim().slice(0, 300);
			return { config: { url: u.href, ...(secret ? { secret } : {}) } };
		}
		default:
			return { error: 'Unbekannter Kanal.' };
	}
}

export function parsePushSubscription(body: unknown): WebpushCfg | null {
	if (!body || typeof body !== 'object') return null;
	const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; device?: unknown };
	if (typeof b.endpoint !== 'string' || b.endpoint.length > 2000) return null;
	let u: URL;
	try {
		u = new URL(b.endpoint);
	} catch {
		return null;
	}
	if (u.protocol !== 'https:') return null;
	const b64 = /^[A-Za-z0-9_-]+={0,2}$/;
	const p256dh = b.keys?.p256dh;
	const auth = b.keys?.auth;
	if (typeof p256dh !== 'string' || typeof auth !== 'string' || !b64.test(p256dh) || !b64.test(auth)) return null;
	if (p256dh.length > 200 || auth.length > 100) return null;
	const device = typeof b.device === 'string' ? b.device.slice(0, 80) : undefined;
	return { endpoint: u.href, keys: { p256dh, auth }, ...(device ? { device } : {}) };
}

/** Kurzbeschreibung für die Oberfläche – ohne Tokens/Secrets */
export function describeChannel(type: string, cfg: ChannelConfig): string {
	try {
		switch (type) {
			case 'ntfy': {
				const c = cfg as NtfyCfg;
				return `${new URL(c.server).host} · ${c.topic}${c.token ? ' · mit Token' : ''}`;
			}
			case 'gotify':
				return new URL((cfg as GotifyCfg).server).host;
			case 'email':
				return (cfg as EmailCfg).to;
			case 'webhook': {
				const u = new URL((cfg as WebhookCfg).url);
				return `${u.host}${u.pathname.length > 1 ? '/…' : ''}${(cfg as WebhookCfg).secret ? ' · signiert' : ''}`;
			}
			case 'webpush':
				return (cfg as WebpushCfg).device || new URL((cfg as WebpushCfg).endpoint).host;
		}
	} catch {
		/* kaputte Konfiguration */
	}
	return '';
}

// ---------- Web Push (VAPID) ----------

let vapid: { publicKey: string; privateKey: string } | null = null;

export function vapidKeys() {
	if (vapid) return vapid;
	if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
		vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
	} else {
		// Einmal erzeugen und im Datenordner ablegen, damit Abos Neustarts überleben
		const file = path.join(path.dirname(config.dbPath), 'vapid.json');
		try {
			vapid = JSON.parse(fs.readFileSync(file, 'utf8'));
		} catch {
			vapid = webpush.generateVAPIDKeys();
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, JSON.stringify(vapid), { mode: 0o600 });
		}
	}
	webpush.setVapidDetails(config.notify.vapidSubject, vapid!.publicKey, vapid!.privateKey);
	return vapid!;
}

// ---------- Versand ----------

let transport: Transporter | null = null;
function mailer() {
	if (!transport)
		transport = nodemailer.createTransport({
			host: config.smtp.host,
			port: config.smtp.port,
			secure: config.smtp.secure,
			auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined
		});
	return transport;
}

/** Einfache Text-Mail (z. B. Passwort zurücksetzen). Wirft, wenn SMTP fehlt oder der Versand scheitert. */
export async function sendMail(to: string, subject: string, text: string) {
	if (!config.smtp.host) throw new Error('SMTP ist nicht eingerichtet.');
	await mailer().sendMail({ from: config.smtp.from, to, subject, text });
}

export class SendError extends Error {
	constructor(
		message: string,
		public gone = false
	) {
		super(message);
	}
}

async function post(url: string, init: RequestInit) {
	let res: Response;
	try {
		res = await fetch(url, { ...init, method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000) });
	} catch (e) {
		const reason = e instanceof Error && e.name === 'TimeoutError' ? 'Zeitüberschreitung' : 'nicht erreichbar';
		throw new SendError(`Server ${reason}.`);
	}
	await res.body?.cancel().catch(() => {});
	if (res.status < 200 || res.status >= 300) throw new SendError(`Server antwortet mit HTTP ${res.status}.`);
}

// HTTP-Header dürfen nur Latin-1 enthalten – ntfy unterstützt RFC 2047 für Umlaute
const headerSafe = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

export async function sendTo(type: string, cfg: ChannelConfig, msg: Message) {
	switch (type) {
		case 'ntfy': {
			const c = cfg as NtfyCfg;
			const headers: Record<string, string> = { Title: headerSafe(msg.title), Tags: 'camera', 'Content-Type': 'text/plain; charset=utf-8' };
			if (msg.url) headers.Click = msg.url;
			if (c.token) headers.Authorization = `Bearer ${c.token}`;
			return post(`${c.server}/${encodeURIComponent(c.topic)}`, { headers, body: msg.body });
		}
		case 'gotify': {
			const c = cfg as GotifyCfg;
			return post(`${c.server}/message`, {
				headers: { 'Content-Type': 'application/json', 'X-Gotify-Key': c.token },
				body: JSON.stringify({
					title: msg.title,
					message: msg.body,
					priority: 5,
					...(msg.url ? { extras: { 'client::notification': { click: { url: msg.url } } } } : {})
				})
			});
		}
		case 'webhook': {
			const c = cfg as WebhookCfg;
			const body = JSON.stringify({ app: 'unser-jahr', event: msg.tag ?? 'notification', title: msg.title, message: msg.body, url: msg.url ?? null, sentAt: new Date().toISOString() });
			const headers: Record<string, string> = { 'Content-Type': 'application/json', 'User-Agent': 'UnserJahr/1' };
			if (c.secret) headers['X-UnserJahr-Signature'] = 'sha256=' + crypto.createHmac('sha256', c.secret).update(body).digest('hex');
			return post(c.url, { headers, body });
		}
		case 'email': {
			const c = cfg as EmailCfg;
			try {
				await mailer().sendMail({
					from: config.smtp.from,
					to: c.to,
					subject: msg.title,
					text: msg.url ? `${msg.body}\n\n${msg.url}` : msg.body
				});
			} catch (e) {
				console.error('E-Mail-Versand fehlgeschlagen', e);
				throw new SendError('E-Mail konnte nicht gesendet werden.');
			}
			return;
		}
		case 'webpush': {
			const c = cfg as WebpushCfg;
			vapidKeys();
			try {
				await webpush.sendNotification(c, JSON.stringify(msg), { TTL: 24 * 3600, timeout: 10_000 });
			} catch (e) {
				const status = (e as { statusCode?: number }).statusCode;
				if (status === 404 || status === 410) throw new SendError('Das Gerät ist nicht mehr angemeldet.', true);
				throw new SendError(status ? `Push-Dienst antwortet mit HTTP ${status}.` : 'Push-Dienst nicht erreichbar.');
			}
			return;
		}
	}
	throw new SendError('Unbekannter Kanal.');
}

/** An alle aktiven Kanäle eines Users senden. Abgemeldete Push-Geräte werden entfernt. */
export async function sendToUser(userId: string, msg: Message) {
	const channels = db
		.select()
		.from(schema.notificationChannels)
		.where(and(eq(schema.notificationChannels.userId, userId), eq(schema.notificationChannels.enabled, true)))
		.all();
	const results = await Promise.allSettled(channels.map((c) => sendTo(c.type, c.config as ChannelConfig, msg)));
	results.forEach((r, i) => {
		if (r.status === 'rejected' && r.reason instanceof SendError && r.reason.gone)
			db.delete(schema.notificationChannels).where(eq(schema.notificationChannels.id, channels[i].id)).run();
		else if (r.status === 'rejected') console.warn(`Benachrichtigung (${channels[i].type}) fehlgeschlagen:`, r.reason?.message);
	});
	return { total: channels.length, ok: results.filter((r) => r.status === 'fulfilled').length };
}
