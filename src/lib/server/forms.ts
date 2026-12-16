export function str(fd: FormData, key: string, max = 500) {
	const v = fd.get(key);
	return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/**
 * Nur relative Pfade derselben Seite zulassen. Verhindert Open Redirects über
 * "//evil", "/\\evil", Steuerzeichen oder absolute URLs.
 */
export function safeNext(next: string | null | undefined, fallback = '/') {
	if (!next || next.length > 500) return fallback;
	if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return fallback;
	if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
	try {
		const u = new URL(next, 'http://x.invalid');
		if (u.origin !== 'http://x.invalid') return fallback;
		return u.pathname + u.search + u.hash;
	} catch {
		return fallback;
	}
}

// bewusst schlicht, aber ohne Zeichen, die in Mail-Headern oder HTML Ärger machen
const MAILPART = '[^\\s@<>()[\\]\\\\,;:"\\x00-\\x1f\\x7f]+';
const EMAIL_RE = new RegExp(`^${MAILPART}@${MAILPART}\\.${MAILPART}$`);
export const isEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s);
