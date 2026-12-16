// Browser-Tests für Usability und Barrierefreiheit (axe-core, Tastatur, Layout, Touch-Ziele, Overlay).
//
//   npm run build && CHROME_PATH=/usr/bin/google-chrome node tests/ui.mjs
//
// Braucht ein installiertes Chrome/Chromium (CHROME_PATH), lädt keinen Browser herunter.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { startTileMock } from './tile-mock.mjs';
import { startServer, Client, makeRunner, assert, eq, period, root } from './harness.mjs';
import { startImmichMock, KEYS as IMMICH_KEYS } from './immich-mock.mjs';

const require = createRequire(import.meta.url);
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CHROME = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
if (!CHROME) {
	console.log('Kein Chrome gefunden – CHROME_PATH setzen. UI-Tests übersprungen.');
	process.exit(0);
}

const { Y, M, prev } = period;
const prev2 = prev.m === 1 ? { y: prev.y - 1, m: 12 } : { y: prev.y, m: prev.m - 1 };
const tileMock = await startTileMock();
const immich = await startImmichMock({ year: Y - 1 });
const srv = await startServer({ MAX_UPLOAD_MB: '2', MAP_TILE_URL: tileMock.url, UJ_DISABLE_SCHEDULER: '1', IMMICH_URL: immich.base });
const { base } = srv;
const t = makeRunner();

// ---------- Testdaten über HTTP anlegen ----------
const jpg = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#3d4f7a' } }).jpeg().toBuffer();
const jpg2 = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#b4532a' } }).jpeg().toBuffer();
const heic = fs.readFileSync(path.join(root, 'tests/fixtures/sample.heic'));
const form = (main, type, name, extras = [], title = '', note = '') => {
	const fd = new FormData();
	fd.append('main', new Blob([main], { type }), name);
	for (const x of extras) fd.append('extras', new Blob([x], { type: 'image/jpeg' }), 'x.jpg');
	fd.append('title', title);
	fd.append('note', note);
	return fd;
};
const admin = new Client(base);
await admin.post('/setup', { name: 'Chris', email: 'chris@example.com', password: 'geheimgeheim1', group: 'Wir zwei' });
const gid = srv.one('select id from groups').id;
await admin.action(`/g/${gid}/settings?/invite`, { uses: '1' });
const token = srv.one('select token from invites').token;
const partner = new Client(base);
await partner.post(`/invite/${token}?/register`, { name: 'Sam', email: 'sam@example.com', password: 'geheimgeheim2' });
await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, form(jpg, 'image/jpeg', 'a.jpg', [jpg2, jpg], 'Herbstspaziergang', 'Erster Schnee am See'));
await partner.action(`/g/${gid}/${prev.y}/${prev.m}?/upload`, form(heic, 'image/heic', 'IMG.HEIC', [], 'Mein Monat'));
await partner.action(`/g/${gid}/${Y}/${M}?/upload`, form(jpg2, 'image/jpeg', 'b.jpg', [], 'Schon da'));
// Reaktion, Kommentar und ein Kanal, damit auch diese Bereiche geprüft werden
const samEntry = srv.one("select e.id from entries e join users u on u.id=e.user_id where u.email='sam@example.com' and e.year=? and e.month=?", prev.y, prev.m).id;
await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/react`, { entryId: samEntry, type: 'heart' });
await admin.action(`/g/${gid}/${prev.y}/${prev.m}?/comment`, { entryId: samEntry, text: 'Wunderschön!' });
await admin.action('/settings?/immichSave', { key: IMMICH_KEYS.chris });
await admin.action('/settings?/addChannel', { type: 'ntfy', server: 'https://ntfy.example', topic: 'jahr-chris' });
// Papierkorb-Eintrag und „Vor einem Jahr“ für die Prüfungen
await partner.action(`/g/${gid}/${prev2.y}/${prev2.m}?/upload`, form(jpg, 'image/jpeg', 'c.jpg', [], 'Wird entfernt'));
await admin.action(`/g/${gid}/${prev2.y}/${prev2.m}?/remove`, { entryId: srv.one("select id from entries where title='Wird entfernt'").id, reason: 'Test' });
await admin.action(`/g/${gid}/${Y - 1}/${M}?/upload`, form(jpg2, 'image/jpeg', 'd.jpg', [], 'Vorjahr'));
await admin.action(`/g/${gid}/settings?/invite`, { uses: '1' });
const freshToken = srv.one('select token from invites where uses=0').token;
// Aufnahmeorte für die Karte
srv.exec('update photos set lat=53.55, lng=9.99');
srv.exec("update photos set lat=52.52, lng=13.4 where kind='extra'");

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
async function ctx(client, viewport = { width: 1440, height: 900 }, extra = {}) {
	const c = await browser.newContext({ viewport, bypassCSP: true, ...extra });
	if (client?.cookies.has('uj_session'))
		await c.addCookies([{ name: 'uj_session', value: client.cookies.get('uj_session'), url: base }]);
	const page = await c.newPage();
	page.consoleErrors = [];
	page.on('console', (m) => m.type() === 'error' && page.consoleErrors.push(m.text()));
	page.on('pageerror', (e) => page.consoleErrors.push(String(e)));
	return page;
}
async function axe(page, label) {
	await page.addScriptTag({ content: axeSource });
	const res = await page.evaluate(async () => {
		// eslint-disable-next-line no-undef
		const r = await axe.run(document, { resultTypes: ['violations'] });
		return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
	});
	const serious = res.filter((v) => v.impact === 'serious' || v.impact === 'critical');
	for (const v of res.filter((v) => !serious.includes(v))) t.warn(`${label}: [${v.impact}] ${v.id} – ${v.help} (${v.nodes.join(', ')})`);
	assert(serious.length === 0, serious.map((v) => `[${v.impact}] ${v.id}: ${v.help}\n  ${v.nodes.join('\n  ')}`).join('\n'));
}
const go = async (page, url) => {
	await page.goto(base + url);
	await page.waitForLoadState('networkidle');
};

const pages = {
	jahr: `/g/${gid}/${Y}`,
	monatAufgedeckt: `/g/${gid}/${prev.y}/${prev.m}`,
	monatUpload: `/g/${gid}/${Y}/${M}`,
	monatLeer: `/g/${gid}/${prev2.y}/${prev2.m}`,
	gruppe: `/g/${gid}/settings`,
	konto: '/settings',
	gruppen: '/groups',
	karte: `/g/${gid}/${prev.y}/karte`,
	kalender: `/g/${gid}/${prev.y}/kalender`,
	bilderrahmen: `/g/${gid}/${prev.y}/bilderrahmen`
};

try {
	console.log('\nBarrierefreiheit (axe-core, nur serious/critical schlagen fehl)');
	{
		const p = await ctx(null);
		await t.test('Login-Seite', async () => (await go(p, '/login'), await axe(p, 'Login')));
		await t.test('Einladungsseite', async () => (await go(p, `/invite/${freshToken}`), await axe(p, 'Einladung')));
		await t.test('ungültige Einladung', async () => (await go(p, '/invite/gibtsnicht'), await axe(p, 'Einladung ungültig')));
		await t.test('Passwort vergessen', async () => (await go(p, '/passwort/vergessen'), await axe(p, 'Passwort vergessen')));
		await t.test('Passwort-Link ungültig', async () => (await go(p, '/passwort/neu/gibtsnicht'), await axe(p, 'Passwort-Link ungültig')));
		await p.context().close();
	}
	for (const [vpName, vp] of [
		['Desktop', { width: 1440, height: 900 }],
		['Handy', { width: 390, height: 844 }]
	]) {
		const p = await ctx(admin, vp);
		for (const [name, url] of Object.entries(pages)) await t.test(`${vpName}: ${name}`, async () => (await go(p, url), await axe(p, `${vpName} ${name}`)));
		await t.test(`${vpName}: 404-Seite`, async () => (await go(p, `/g/${gid}/${Y}/13`), await axe(p, `${vpName} 404`)));
		await p.context().close();
	}
	{
		const p = await ctx(admin);
		await t.test('Desktop: Overlay offen', async () => {
			await go(p, `/g/${gid}/${prev.y}`);
			await p.click(`a[href="/g/${gid}/${prev.y}/${prev.m}"]`);
			await p.waitForSelector('dialog.overlay[open]');
			await axe(p, 'Overlay');
		});
		await t.test('Desktop: Lightbox offen', async () => {
			await p.click('dialog.overlay .as-button >> nth=0');
			await p.waitForSelector('dialog.lightbox[open]');
			await axe(p, 'Lightbox');
		});
		await p.context().close();
	}

	console.log('\nLayout: kein horizontales Scrollen');
	for (const width of [320, 390, 768, 1024, 1440]) {
		const p = await ctx(admin, { width, height: 900 });
		await t.test(`${width}px`, async () => {
			const bad = [];
			for (const [name, url] of Object.entries(pages)) {
				await go(p, url);
				const sw = await p.evaluate(() => document.documentElement.scrollWidth);
				if (sw > width + 1) bad.push(`${name}: ${sw}px`);
			}
			assert(bad.length === 0, bad.join(', '));
		});
		await p.context().close();
	}

	console.log('\nTouch-Ziele (Handy, ≥ 24 px Pflicht laut WCAG 2.2 AA, < 44 px als Hinweis)');
	{
		const p = await ctx(admin, { width: 390, height: 844 }, { hasTouch: true, isMobile: true });
		for (const [name, url] of Object.entries(pages)) {
			await t.test(name, async () => {
				await go(p, url);
				const small = await p.evaluate(() => {
					const out = [];
					for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, label:has(> input.sr-only)')) {
						if (el.classList.contains('sr-only') || el.closest('[hidden]')) continue;
						const r = el.getBoundingClientRect();
						if (r.width === 0 || r.height === 0) continue;
						const style = getComputedStyle(el);
						if (style.visibility === 'hidden' || style.display === 'none') continue;
						// Links mitten im Fließtext sind ausgenommen (WCAG-Ausnahme „inline“)
						if (el.tagName === 'A' && style.display === 'inline' && el.parentElement?.tagName === 'P') continue;
						const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.tagName).trim().slice(0, 30);
						out.push({ label, w: Math.round(r.width), h: Math.round(r.height) });
					}
					return out.filter((x) => x.w < 44 || x.h < 44);
				});
				const fail = small.filter((x) => x.w < 24 || x.h < 24);
				for (const s of small.filter((x) => !fail.includes(x))) t.warn(`Touch-Ziel < 44 px auf ${name}: „${s.label}“ ${s.w}×${s.h}`);
				assert(fail.length === 0, fail.map((s) => `„${s.label}“ ${s.w}×${s.h}`).join(', '));
			});
		}
		await p.context().close();
	}

	console.log('\nTastatur & Fokus');
	await t.test('Login nur mit Tastatur', async () => {
		const p = await ctx(null);
		await go(p, '/login');
		await p.keyboard.press('Tab');
		const first = await p.evaluate(() => document.activeElement?.getAttribute('name'));
		eq(first, 'email', 'erstes fokussiertes Element');
		await p.keyboard.type('chris@example.com');
		await p.keyboard.press('Tab');
		await p.keyboard.type('geheimgeheim1');
		await p.keyboard.press('Enter');
		await p.waitForURL(/\/g\//);
		await p.context().close();
	});

	await t.test('Fokus ist auf Buttons/Links sichtbar', async () => {
		const p = await ctx(admin);
		await go(p, pages.jahr);
		const invisible = [];
		for (let i = 0; i < 25; i++) {
			await p.keyboard.press('Tab');
			const info = await p.evaluate(() => {
				const el = document.activeElement;
				if (!el || el === document.body) return null;
				const s = getComputedStyle(el);
				const visible = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
				return { visible, label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30) };
			});
			if (info && !info.visible) invisible.push(info.label);
		}
		assert(invisible.length === 0, `ohne sichtbaren Fokus: ${[...new Set(invisible)].join(', ')}`);
		await p.context().close();
	});

	await t.test('Upload-Feld per Tastatur erreichbar', async () => {
		const p = await ctx(admin);
		await go(p, pages.monatUpload);
		let reached = false;
		for (let i = 0; i < 30 && !reached; i++) {
			await p.keyboard.press('Tab');
			reached = await p.evaluate(() => document.activeElement?.getAttribute('name') === 'main');
		}
		assert(reached, 'Hauptbild-Auswahl nicht per Tab erreichbar');
		const outline = await p.evaluate(() => getComputedStyle(document.querySelector('label.picker')).outlineStyle);
		assert(outline !== 'none', 'Picker zeigt keinen Fokus');
		await p.context().close();
	});

	await t.test('Overlay: Fokus wandert hinein und nach Esc zurück zur Kachel', async () => {
		const p = await ctx(admin);
		await go(p, `/g/${gid}/${prev.y}`);
		const sel = `a[href="/g/${gid}/${prev.y}/${prev.m}"]`;
		await p.focus(sel);
		await p.keyboard.press('Enter');
		await p.waitForSelector('dialog.overlay[open]');
		const inside = await p.evaluate(() => !!document.activeElement?.closest('dialog.overlay'));
		assert(inside, 'Fokus nicht im Overlay');
		await p.keyboard.press('Escape');
		await p.waitForSelector('dialog.overlay', { state: 'detached' });
		const back = await p.evaluate((s) => document.activeElement === document.querySelector(s), sel);
		assert(back, `Fokus nach Schließen auf: ${await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))}`);
		await p.context().close();
	});

	await t.test('Reaktion im Overlay per Tastatur: Zustand wechselt, Fokus bleibt, Overlay bleibt offen', async () => {
		const p = await ctx(admin);
		await go(p, `/g/${gid}/${prev.y}`);
		await p.click(`a[href="/g/${gid}/${prev.y}/${prev.m}"]`);
		await p.waitForSelector('dialog.overlay[open]');
		const btn = p.locator('dialog.overlay button.reaction', { hasText: '😮' });
		await btn.focus();
		await p.keyboard.press('Enter');
		await p.waitForFunction(() => document.querySelector('dialog.overlay button.reaction[aria-pressed="true"]')?.textContent?.includes('😮'));
		eq(await p.locator('dialog.overlay[open]').count(), 1, 'Overlay geschlossen');
		const focused = await p.evaluate(() => document.activeElement?.closest('dialog.overlay') !== null);
		assert(focused, `Fokus verloren: ${await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))}`);
		await p.context().close();
	});

	await t.test('Kommentar im Overlay: erscheint sofort, Eingabe wird geleert', async () => {
		const p = await ctx(admin);
		await go(p, `/g/${gid}/${prev.y}`);
		await p.click(`a[href="/g/${gid}/${prev.y}/${prev.m}"]`);
		await p.waitForSelector('dialog.overlay[open]');
		const input = p.locator('dialog.overlay form.comment-form input[name=text]').nth(1);
		await input.fill('Neuer Kommentar');
		await input.press('Enter');
		await p.waitForSelector('dialog.overlay .c-text:has-text("Neuer Kommentar")');
		eq(await input.inputValue(), '', 'Eingabe nicht geleert');
		await p.context().close();
	});

	await t.test('Push einschalten ohne erreichbaren Push-Dienst → verständliche Meldung statt Absturz', async () => {
		const p = await ctx(admin, { width: 1440, height: 900 }, { permissions: ['notifications'] });
		await go(p, '/settings');
		const btn = p.getByRole('button', { name: /Push auf diesem Gerät einschalten/ });
		if (!(await btn.count())) return t.warn('Push-Button nicht sichtbar (Browser ohne Push-Unterstützung)');
		await btn.click();
		await p.waitForSelector('text=/Push konnte nicht aktiviert werden|ausschalten/', { timeout: 20000 });
		eq(p.consoleErrors.filter((e) => !/push|subscribe|AbortError|registration/i.test(e)).length, 0, p.consoleErrors.join('\n'));
		await p.context().close();
	});


	console.log('\nRückblick-Story');
	const storyUrl = `/g/${gid}/${prev.y}/rueckblick`;
	await t.test('Story: keine axe-Verstöße auf Intro, Monat und Abschluss', async () => {
		const p = await ctx(admin, { width: 1440, height: 900 }, { reducedMotion: 'reduce' });
		await go(p, storyUrl);
		await axe(p, 'Story Intro');
		await p.keyboard.press('ArrowRight');
		await p.waitForSelector('.story h2.month');
		await axe(p, 'Story Monat');
		await p.keyboard.press('End');
		for (let i = 0; i < 14; i++) await p.keyboard.press('ArrowRight');
		await p.waitForSelector('text=Als PDF herunterladen');
		await axe(p, 'Story Ende');
		await p.context().close();
	});
	await t.test('Story: Tastatur (← → Leertaste Esc) und Ansage für Screenreader', async () => {
		const p = await ctx(admin);
		await go(p, storyUrl);
		await p.keyboard.press(' ');
		eq(await p.getAttribute('.top button.ctl', 'aria-pressed'), 'true', 'Leertaste pausiert');
		await p.keyboard.press('ArrowRight');
		await p.waitForSelector('.story h2.month');
		const live = await p.locator('[aria-live="polite"]').textContent();
		assert(/von/.test(live ?? ''), `Ansage: ${live}`);
		await p.keyboard.press('ArrowLeft');
		await p.waitForSelector('.story h1.year');
		await p.keyboard.press('Escape');
		await p.waitForURL(new RegExp(`/g/${gid}/${prev.y}$`));
		await p.context().close();
	});
	await t.test('Story: Autoplay blättert weiter, „Bewegung reduzieren“ schaltet es ab', async () => {
		const p = await ctx(admin);
		await go(p, storyUrl);
		await p.waitForSelector('.story h2.month', { timeout: 7000 });
		await p.context().close();
		const q = await ctx(admin, { width: 1440, height: 900 }, { reducedMotion: 'reduce' });
		await go(q, storyUrl);
		await q.waitForTimeout(5000);
		eq(await q.locator('.story h2.month').count(), 0, 'trotz reduzierter Bewegung weitergeblättert');
		eq(await q.getAttribute('.top button.ctl', 'aria-label'), 'Abspielen');
		await q.context().close();
	});
	await t.test('Story am Handy: Tippen rechts = weiter, links = zurück, kein Überlauf', async () => {
		const p = await ctx(admin, { width: 390, height: 844 }, { hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
		await go(p, storyUrl);
		const box = await p.locator('.stage').boundingBox();
		await p.mouse.click(box.x + box.width * 0.85, box.y + box.height / 2);
		await p.waitForSelector('.story h2.month');
		eq(await p.evaluate(() => document.documentElement.scrollWidth), 390, 'Breite');
		await p.mouse.click(box.x + box.width * 0.1, box.y + box.height / 2);
		await p.waitForSelector('.story h1.year');
		await p.context().close();
	});

	console.log('\nPWA');
	await t.test('Chrome meldet keine Installierbarkeits-Fehler', async () => {
		const p = await ctx(admin);
		await go(p, pages.jahr);
		const cdp = await p.context().newCDPSession(p);
		const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
		// Playwright-Kontexte sind immer „inkognito“ – das ist eine Eigenschaft der Testumgebung, nicht der App
		const real = installabilityErrors.filter((e) => e.errorId !== 'in-incognito');
		assert(real.length === 0, JSON.stringify(real));
		await p.context().close();
	});
	await t.test('Service Worker aktiv; offline erscheint die Offline-Seite statt eines Browserfehlers', async () => {
		const p = await ctx(admin);
		await go(p, pages.jahr);
		await p.evaluate(() => navigator.serviceWorker.ready);
		await p.reload();
		await p.waitForLoadState('networkidle');
		assert(await p.evaluate(() => !!navigator.serviceWorker.controller), 'Seite wird nicht vom Service Worker kontrolliert');
		await p.context().setOffline(true);
		await p.goto(base + pages.konto).catch(() => {});
		await p.waitForSelector('text=Gerade keine Verbindung', { timeout: 5000 });
		await p.context().setOffline(false);
		await p.getByRole('link', { name: 'Erneut versuchen' }).click();
		await p.waitForURL(/\/g\//);
		await p.context().close();
	});
	await t.test('Konto: Abschnitt „Als App nutzen“ mit passendem Hinweis', async () => {
		const p = await ctx(admin);
		await go(p, pages.konto);
		assert(await p.getByRole('heading', { name: 'Als App nutzen' }).count(), 'Abschnitt fehlt');
		await p.context().close();
	});

	console.log('\nVerwaltung');
	await t.test('Gruppenseite mit Papierkorb, Mitglieder-Aktionen und Gefahrenzone ohne axe-Verstöße (aufgeklappt)', async () => {
		const p = await ctx(admin);
		await go(p, pages.gruppe);
		assert(await p.getByText('Wird entfernt').count() === 0, 'Titel im Papierkorb sichtbar');
		assert(await p.getByRole('button', { name: 'Wiederherstellen' }).count() === 1, 'Papierkorb-Eintrag fehlt');
		for (const d of await p.locator('details').all()) await d.evaluate((el) => el.setAttribute('open', ''));
		await axe(p, 'Gruppe aufgeklappt');
		await p.context().close();
	});
	await t.test('Wiederherstellen per Klick bringt den Eintrag zurück', async () => {
		const p = await ctx(admin);
		await go(p, pages.gruppe);
		await p.getByRole('button', { name: 'Wiederherstellen' }).click();
		await p.waitForSelector('text=Wiederhergestellt.');
		eq(await p.getByRole('button', { name: 'Wiederherstellen' }).count(), 0);
		await p.context().close();
	});
	await t.test('„Vor einem Jahr“-Karte führt zum Vorjahresmonat', async () => {
		const p = await ctx(admin);
		await go(p, pages.jahr);
		await p.getByRole('link', { name: /Vor einem Jahr/ }).click();
		await p.waitForURL(new RegExp(`/g/${gid}/${Y - 1}/${M}$`));
		await p.context().close();
	});
	await t.test('Konto: Account-löschen-Bereich aufgeklappt ohne axe-Verstöße', async () => {
		const p = await ctx(admin);
		await go(p, pages.konto);
		await p.locator('details.delete-details').evaluate((el) => el.setAttribute('open', ''));
		await axe(p, 'Konto löschen');
		await p.context().close();
	});

	console.log('\nBedienung');
	await t.test('jede Seite hat einen eigenen, sprechenden Titel', async () => {
		const p = await ctx(admin);
		const titles = {};
		for (const [name, url] of Object.entries(pages)) {
			await go(p, url);
			titles[name] = await p.title();
		}
		const values = Object.values(titles);
		assert(new Set(values).size === values.length, JSON.stringify(titles));
		assert(values.every((v) => v.length > 5 && v !== 'Unser Jahr'), JSON.stringify(titles));
		await p.context().close();
	});

	await t.test('zu große Datei wird sofort im Browser gemeldet (ohne Upload)', async () => {
		const p = await ctx(admin);
		await go(p, pages.monatUpload);
		const big = Buffer.alloc(3 * 1024 * 1024, 1);
		let posted = false;
		p.on('request', (r) => r.method() === 'POST' && (posted = true));
		await p.setInputFiles('input[name=main]', { name: 'gross.jpg', mimeType: 'image/jpeg', buffer: big });
		const msg = await p.locator('[role=alert]').first().textContent({ timeout: 2000 }).catch(() => '');
		assert(/zu groß|MB/.test(msg ?? ''), `keine sofortige Meldung (gefunden: „${msg}“)`);
		const disabled = await p.locator('form.upload button[type=submit]').isDisabled();
		assert(disabled, 'Absenden-Button nicht gesperrt');
		assert(!posted, 'Upload wurde trotzdem gesendet');
		await p.context().close();
	});

	await t.test('Upload: Button während des Hochladens gesperrt, Eingaben bleiben bei Fehler erhalten', async () => {
		const p = await ctx(admin);
		await go(p, pages.monatUpload);
		await p.setInputFiles('input[name=main]', { name: 'kaputt.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('kein bild') });
		await p.fill('input[name=title]', 'Mein Titel');
		await p.fill('textarea[name=note]', 'Meine Notiz');
		await p.route('**/*', async (route) => {
			if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 600));
			await route.continue();
		});
		const btn = p.locator('form.upload button[type=submit]');
		await btn.click();
		await p.waitForTimeout(150);
		assert(await btn.isDisabled(), 'Button während Upload nicht gesperrt');
		await p.waitForSelector('[role=alert]');
		eq(await p.inputValue('input[name=title]'), 'Mein Titel', 'Titel');
		eq(await p.inputValue('textarea[name=note]'), 'Meine Notiz', 'Notiz');
		await p.context().close();
	});

	await t.test('HEIC-Auswahl zeigt Dateinamen statt kaputter Vorschau', async () => {
		const p = await ctx(admin);
		await go(p, pages.monatUpload);
		await p.setInputFiles('input[name=main]', { name: 'IMG_1234.HEIC', mimeType: 'image/heic', buffer: heic });
		await p.waitForSelector('text=IMG_1234.HEIC');
		eq(await p.locator('.picker-frame img').count(), 0, 'img-Vorschau');
		await p.context().close();
	});

	await t.test('Handy: nach dem Hochladen per Pfeil in einen offenen Monat → leeres Upload-Feld, Hochladen klappt', async () => {
		// eigene Gruppe, damit alle Monate offen sind
		await admin.post('/groups?/create', { name: 'Pfeiltest' });
		const g = srv.one("select id from groups where name='Pfeiltest'").id;
		const before = { y: M === 1 ? Y - 1 : Y, m: M === 1 ? 12 : M - 1 };
		const p = await ctx(admin, { width: 390, height: 844 });
		await go(p, `/g/${g}/${Y}/${M}`);
		await p.setInputFiles('input[name=main]', { name: 'erstes.jpg', mimeType: 'image/jpeg', buffer: jpg });
		await p.getByRole('button', { name: 'Hochladen & aufdecken' }).click();
		await p.waitForSelector('text=Hochgeladen!');
		// Pfeil „Vorheriger Monat“ oben rechts (clientseitige Navigation, kein Neuladen)
		await p.evaluate(() => (window.__marker = 1));
		await p.getByRole('link', { name: /Vorheriger Monat/ }).click();
		await p.waitForURL(`**/g/${g}/${before.y}/${before.m}`);
		await p.waitForSelector('form.upload');
		eq(await p.evaluate(() => window.__marker), 1, 'Seite wurde neu geladen – Test prüft sonst nichts');
		eq(await p.locator('.picker-frame img').count(), 0, 'alte Vorschau im neuen Monat');
		assert(await p.getByText('Hauptbild wählen').isVisible(), 'Upload-Feld nicht leer');
		eq(await p.locator('text=Hochgeladen!').count(), 0, 'Erfolgsmeldung aus dem anderen Monat');
		assert(await p.getByRole('button', { name: 'Hochladen & aufdecken' }).isEnabled(), 'Button gesperrt');
		// und hier lässt sich wieder ein eigenes Bild hochladen
		await p.setInputFiles('input[name=main]', { name: 'zweites.jpg', mimeType: 'image/jpeg', buffer: jpg2 });
		await p.getByRole('button', { name: 'Hochladen & aufdecken' }).click();
		await p.waitForSelector('text=Hochgeladen!');
		eq(srv.q('select 1 from entries where group_id=?', g).length, 2, 'Einträge in der Gruppe');
		assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
		await p.context().close();
	});

	await t.test('Android beendet die App während der Fotoauswahl: Neustart führt zurück, Auswahl ist wieder da', async () => {
		await admin.post('/groups?/create', { name: 'Neustarttest' });
		const g = srv.one("select id from groups where name='Neustarttest'").id;
		const monat = `/g/${g}/${Y}/${M}`;
		const p = await ctx(admin, { width: 390, height: 844 });
		await go(p, monat);
		await p.setInputFiles('input[name=main]', { name: 'haupt.jpg', mimeType: 'image/jpeg', buffer: jpg });
		await p.fill('input[name=title]', 'Mein Titel');
		await p.setInputFiles('input[name=extras]', [
			{ name: 'extra1.jpg', mimeType: 'image/jpeg', buffer: jpg2 },
			{ name: 'extra2.jpg', mimeType: 'image/jpeg', buffer: jpg }
		]);
		await p.waitForTimeout(300); // Entwurf wird asynchron gespeichert
		// „Neustart“: App öffnet sich auf der Startseite (start_url "/") – kompletter Seitenaufbau
		await p.goto(base + '/');
		await p.waitForURL(`**${monat}`);
		await p.waitForSelector('text=Deine Auswahl wurde wiederhergestellt');
		eq(await p.$eval('input[name=main]', (i) => i.files.length), 1, 'Hauptbild');
		eq(await p.$eval('input[name=extras]', (i) => i.files.length), 2, 'Extras');
		eq(await p.inputValue('input[name=title]'), 'Mein Titel', 'Titel');
		eq(await p.locator('.picker-frame img').count(), 1, 'Vorschau');
		await axe(p, 'Upload mit wiederhergestellter Auswahl');
		await p.getByRole('button', { name: 'Hochladen & aufdecken' }).click();
		await p.waitForSelector('text=Hochgeladen!');
		const e = srv.one('select id, title from entries where group_id=?', g);
		eq(e.title, 'Mein Titel');
		eq(srv.q('select 1 from photos where entry_id=?', e.id).length, 3, 'Hauptbild + 2 Extras gespeichert');
		// danach kein erneuter Sprung: Entwurf ist gelöscht
		await p.goto(base + '/');
		await p.waitForLoadState('networkidle');
		assert(!p.url().endsWith(monat), `wieder umgeleitet: ${p.url()}`);
		assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
		await p.context().close();
	});

	await t.test('Entwurf: bewusst weggegangen oder veraltet → kein Sprung zurück', async () => {
		await admin.post('/groups?/create', { name: 'Entwurftest' });
		const g = srv.one("select id from groups where name='Entwurftest'").id;
		const monat = `/g/${g}/${Y}/${M}`;
		const p = await ctx(admin, { width: 390, height: 844 });
		await go(p, monat);
		await p.setInputFiles('input[name=main]', { name: 'x.jpg', mimeType: 'image/jpeg', buffer: jpg });
		await p.waitForTimeout(300);
		// in der App zur Jahresansicht → Entwurf verworfen
		await p.getByRole('link', { name: 'Zur Jahresübersicht' }).click();
		await p.waitForURL(`**/g/${g}/${Y}`);
		await p.waitForTimeout(300);
		await p.goto(base + '/');
		await p.waitForLoadState('networkidle');
		assert(!p.url().endsWith(monat), 'nach bewusstem Verlassen umgeleitet');
		// Entwurf älter als 30 Minuten → verworfen
		await go(p, monat);
		await p.setInputFiles('input[name=main]', { name: 'y.jpg', mimeType: 'image/jpeg', buffer: jpg });
		await p.waitForTimeout(300);
		await p.evaluate(
			() =>
				new Promise((res, rej) => {
					const r = indexedDB.open('unser-jahr', 1);
					r.onsuccess = () => {
						const tx = r.result.transaction('drafts', 'readwrite');
						const st = tx.objectStore('drafts');
						const g = st.get('upload');
						g.onsuccess = () => st.put({ ...g.result, savedAt: Date.now() - 31 * 60 * 1000 }, 'upload');
						tx.oncomplete = () => res(null);
						tx.onerror = () => rej(tx.error);
					};
				})
		);
		await p.goto(base + '/');
		await p.waitForLoadState('networkidle');
		assert(!p.url().endsWith(monat), 'veralteter Entwurf hat umgeleitet');
		await p.context().close();
	});

	await t.test('Animationen respektieren „Bewegung reduzieren“', async () => {
		const p = await ctx(admin, { width: 1440, height: 900 }, { reducedMotion: 'reduce' });
		await go(p, pages.jahr);
		const d = await p.evaluate(() => getComputedStyle(document.querySelector('.tile')).transitionDuration);
		assert(d.split(',').every((x) => parseFloat(x) === 0), `transition-duration: ${d}`);
		await p.context().close();
	});

	await t.test('verständliche Fehlermeldungen: falsches Passwort wird als Alert angesagt', async () => {
		const p = await ctx(null);
		await go(p, '/login');
		await p.fill('input[name=email]', 'chris@example.com');
		await p.fill('input[name=password]', 'falschfalsch');
		await p.click('button[type=submit]');
		const txt = await p.locator('[role=alert]').textContent();
		assert(/stimmt nicht/.test(txt), txt);
		await p.context().close();
	});

	await t.test('Leerer Monat: klarer Hinweis, was zu tun ist', async () => {
		const p = await ctx(admin);
		await go(p, pages.monatLeer);
		assert(await p.getByText(/Dein Bild für/).count(), 'keine Upload-Aufforderung');
		await p.context().close();
	});

	await t.test('Wartender Monat: Hinweis in der Jahresansicht', async () => {
		const p = await ctx(admin);
		await go(p, pages.jahr);
		assert(await p.getByText(/wartet auf dich/).count(), 'kein Hinweis auf Partner-Upload');
		await p.context().close();
	});

	console.log('\nBilderrahmen (eigener Bildausschnitt)');
	const cropRow = () => srv.one("select c.* from photo_crops c join users u on u.id=c.user_id where u.email='chris@example.com'");
	await t.test('Dialog offen: keine axe-Verstöße, auch auf dem Handy', async () => {
		for (const vp of [{ width: 1440, height: 900 }, { width: 320, height: 640 }]) {
			const p = await ctx(admin, vp);
			await go(p, pages.bilderrahmen);
			await p.locator('button.tile').first().click();
			await p.waitForSelector('dialog.crop-dialog[open]');
			await axe(p, `Bilderrahmen-Dialog ${vp.width}px`);
			const sw = await p.evaluate(() => document.documentElement.scrollWidth);
			assert(sw <= vp.width + 1, `horizontal scrollbar bei ${vp.width}px: ${sw}`);
			// Ecken-Griffe groß genug zum Tippen
			const small = await p.$$eval('dialog .handle', (hs) => hs.map((h) => h.getBoundingClientRect()).filter((r) => r.width < 24 || r.height < 24).length);
			eq(small, 0, 'Griffe < 24 px');
			await p.context().close();
		}
	});
	await t.test('nur Tastatur: Kachel öffnen, Ausschnitt verschieben, speichern, Fokus zurück', async () => {
		srv.exec('delete from photo_crops');
		const p = await ctx(admin);
		await go(p, pages.bilderrahmen);
		const tile = p.locator('button.tile').first();
		await tile.focus();
		await p.keyboard.press('Enter');
		await p.waitForSelector('dialog.crop-dialog[open]');
		await p.focus('dialog .crop');
		const before = await p.$eval('dialog input[name=x]', (i) => Number(i.value));
		for (let i = 0; i < 3; i++) await p.keyboard.press('Shift+ArrowLeft');
		await p.keyboard.press('-');
		const after = await p.$eval('dialog input[name=x]', (i) => Number(i.value));
		assert(after !== before || before === 0, 'Pfeiltasten bewegen nichts');
		const live = await p.$eval('dialog [aria-live]', (e) => e.textContent ?? '');
		assert(/\d+ Prozent/.test(live), `Ansage fehlt: „${live}“`);
		await p.getByRole('button', { name: 'Speichern' }).focus();
		await p.keyboard.press('Enter');
		await p.waitForSelector('dialog.crop-dialog[open]', { state: 'detached' }).catch(() => p.waitForFunction(() => !document.querySelector('dialog.crop-dialog')?.open));
		const row = cropRow();
		assert(row, 'Ausschnitt nicht gespeichert');
		eq(`${row.aspect_w}:${row.aspect_h}`, '1:1');
		const focused = await p.evaluate(() => document.activeElement?.classList.contains('tile'));
		assert(focused, `Fokus nach Speichern auf: ${await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))}`);
		assert(await p.getByText('Eigener Ausschnitt').count(), 'Badge fehlt');
		await p.context().close();
	});
	await t.test('Maus: Ausschnitt ziehen ändert die Position, „Automatisch verwenden“ setzt zurück', async () => {
		srv.exec('delete from photo_crops');
		const p = await ctx(admin);
		await go(p, pages.bilderrahmen);
		// ein Querformat-Bild nehmen, dort ist horizontal Platz zum Verschieben
		const tiles = p.locator('button.tile');
		let found = false;
		for (let i = 0; i < (await tiles.count()) && !found; i++) {
			await tiles.nth(i).click();
			await p.waitForSelector('dialog.crop-dialog[open]');
			const w = await p.$eval('dialog input[name=w]', (e) => Number(e.value));
			if (w < 0.99) found = true;
			else await p.getByRole('button', { name: 'Abbrechen' }).click();
		}
		assert(found, 'kein Querformat-Bild gefunden');
		await p.getByRole('button', { name: 'Mittig, größtmöglich' }).click();
		const x0 = await p.$eval('dialog input[name=x]', (e) => Number(e.value));
		const box = await p.locator('dialog .crop').boundingBox();
		await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await p.mouse.down();
		await p.mouse.move(box.x + box.width / 2 + 400, box.y + box.height / 2, { steps: 8 });
		await p.mouse.up();
		const x1 = await p.$eval('dialog input[name=x]', (e) => Number(e.value));
		assert(x1 > x0, `Ziehen ohne Wirkung (${x0} → ${x1})`);
		const w = await p.$eval('dialog input[name=w]', (e) => Number(e.value));
		assert(x1 + w <= 1.0001, 'Ausschnitt ragt über das Bild hinaus');
		await p.getByRole('button', { name: 'Speichern' }).click();
		await p.waitForFunction(() => !document.querySelector('dialog.crop-dialog')?.open);
		assert(cropRow(), 'nicht gespeichert');
		// wieder öffnen und zurücksetzen
		await p.locator('button.tile', { hasText: 'Eigener Ausschnitt' }).first().click();
		await p.getByRole('button', { name: 'Automatisch verwenden' }).click();
		await p.waitForFunction(() => !document.querySelector('dialog.crop-dialog')?.open);
		assert(!cropRow(), 'nicht zurückgesetzt');
		assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
		await p.context().close();
	});
	await t.test('Formatwechsel lädt passende Vorschauen ohne Neuladen der Seite', async () => {
		const p = await ctx(admin);
		await go(p, pages.bilderrahmen);
		await p.evaluate(() => (window.__marker = 1));
		await p.selectOption('select', '5:3');
		await p.waitForURL(/format=5%3A3|format=5:3/);
		await p.waitForLoadState('networkidle');
		eq(await p.evaluate(() => window.__marker), 1, 'Seite wurde neu geladen');
		await p.locator('button.tile img').first().scrollIntoViewIfNeeded();
		await p.waitForFunction(() => { const i = document.querySelector('button.tile img'); return i?.complete && i.naturalWidth > 0 && i.src.includes('format=5'); });
		const ratio = await p.$eval('button.tile img', (i) => i.naturalWidth / i.naturalHeight);
		assert(Math.abs(ratio - 5 / 3) < 0.02, `Vorschau nicht 5:3: ${ratio}`);
		await p.context().close();
	});

	console.log('\nWandkalender: Ausschnitte vor dem Druck');
	await t.test('Kalender: Weiter → alle Bilder als Vorschau, Ausschnitt anpassen, dann PDF herunterladen', async () => {
		srv.exec('delete from photo_crops');
		for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
			const p = await ctx(admin, vp, { acceptDownloads: true });
			await go(p, pages.kalender);
			await p.getByRole('button', { name: 'Weiter: Bildausschnitte prüfen' }).click();
			await p.waitForSelector('#crops-h');
			eq(await p.evaluate(() => document.activeElement?.id), 'crops-h', 'Fokus auf Schritt 2');
			assert(!(await p.locator('#kalender-form').isVisible()), 'Einstellungen noch sichtbar');
			const tiles = p.locator('button.tile');
			const n = await tiles.count();
			assert(n >= 2, `nur ${n} Bilder`);
			assert(await p.getByText(/^Deckblatt · /).count(), 'Deckblatt fehlt');
			await axe(p, `Kalender Schritt 2 ${vp.width}px`);
			const sw = await p.evaluate(() => document.documentElement.scrollWidth);
			assert(sw <= vp.width + 1, `horizontal scrollbar bei ${vp.width}px: ${sw}`);
			if (vp.width === 390) {
				// Monatsbild (nicht Deckblatt) mit der Tastatur anpassen
				const month = p.locator('button.tile', { hasNotText: 'Deckblatt' }).first();
				await month.click();
				await p.waitForSelector('dialog.crop-dialog[open]');
				await axe(p, 'Kalender-Ausschnitt-Dialog');
				await p.focus('dialog .crop');
				await p.keyboard.press('-');
				await p.keyboard.press('Shift+ArrowRight');
				await p.getByRole('button', { name: 'Speichern' }).click();
				await p.waitForFunction(() => !document.querySelector('dialog.crop-dialog')?.open);
				assert(await month.getByText('Eigener Ausschnitt').isVisible(), `Badge nicht aktualisiert – DB: ${JSON.stringify(srv.q('select aspect_w, aspect_h, photo_id from photo_crops'))}, Kacheln: ${JSON.stringify(await p.locator('button.tile').allInnerTexts())}`);
				const row = srv.one('select aspect_w, aspect_h from photo_crops');
				assert(row && row.aspect_w !== row.aspect_h, `kein Kalender-Seitenverhältnis gespeichert: ${JSON.stringify(row)}`);
				// zurück zu den Einstellungen und wieder weiter: Ausschnitt bleibt
				await p.getByRole('button', { name: 'Zurück zu den Einstellungen' }).click();
				assert(await p.locator('#kalender-form').isVisible(), 'Einstellungen nicht wieder sichtbar');
				await p.getByRole('button', { name: 'Weiter: Bildausschnitte prüfen' }).click();
				await p.waitForSelector('#crops-h');
				eq(await p.getByText('Eigener Ausschnitt').count(), 1, 'Ausschnitt nach Zurück/Weiter');
			}
			const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 60_000 }), p.getByRole('button', { name: 'Kalender erstellen' }).click()]);
			assert(dl.suggestedFilename().endsWith('.pdf'), dl.suggestedFilename());
			assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
			await p.context().close();
		}
	});

	await t.test('Dunkler Modus: fest gewählt und „wie das Gerät“ – Kontraste auf allen Hauptseiten', async () => {
		const pages = [`/g/${gid}/${Y}`, `/g/${gid}/${prev.y}/${prev.m}`, `/g/${gid}/${prev.y}/karte`, `/g/${gid}/${prev.y}/lieblingsbild`, '/settings', `/g/${gid}/settings`];
		// 1. „Wie das Gerät“ + Gerät dunkel
		let p = await ctx(admin, { width: 390, height: 844 }, { colorScheme: 'dark' });
		for (const page of pages) {
			await go(p, page);
			eq(await p.evaluate(() => document.documentElement.dataset.theme), 'system');
			await axe(p, `Gerät dunkel ${page}`);
		}
		eq(await p.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(28, 25, 22)', 'Hintergrund nicht dunkel');
		// Login ohne Konto folgt ebenfalls dem Gerät
		const anon = await ctx(null, { width: 390, height: 844 }, { colorScheme: 'dark' });
		await go(anon, '/login');
		await axe(anon, 'Login dunkel');
		await anon.context().close();
		await p.context().close();
		// 2. In den Einstellungen „Dunkel“ wählen → sofort dunkel, auch auf hellem Gerät, auch mit Rosa
		p = await ctx(admin, { width: 1280, height: 900 }, { colorScheme: 'light' });
		await go(p, '/settings');
		await p.getByRole('radio', { name: 'Dunkel' }).check();
		await p.getByRole('radio', { name: 'Rosa' }).check();
		await p.locator('form[action="?/profile"] button[type="submit"]').click();
		await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
		eq(srv.one('select theme from users where email=?', 'chris@example.com').theme, 'dark');
		for (const page of pages) {
			await go(p, page);
			eq(await p.evaluate(() => document.documentElement.dataset.theme), 'dark', 'vom Server gesetzt');
			await axe(p, `Dunkel+Rosa ${page}`);
		}
		const meta = await p.evaluate(() => [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute('content') + '|' + (m.getAttribute('media') ?? '')));
		assert(meta[0] === '#1C1916|', `Browserleiste: ${meta}`);
		assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
		await p.context().close();
		srv.exec("update users set theme='system', accent='#B4532A' where email=?", 'chris@example.com');
	});

	await t.test('Akzent Rosa (#DC9F96): Kontraste stimmen (dunkle Schrift auf Knöpfen)', async () => {
		srv.exec("update users set accent='#DC9F96' where email=?", 'chris@example.com');
		try {
			const p = await ctx(admin, { width: 1280, height: 900 });
			for (const page of [`/g/${gid}/${Y}`, `/g/${gid}/${prev.y}/${prev.m}`, '/settings']) {
				await go(p, page);
				await axe(p, `Rosa ${page}`);
			}
			const btn = await p.locator('.btn.primary').first().evaluate((el) => getComputedStyle(el).color);
			eq(btn, 'rgb(43, 33, 28)', 'Schrift auf rosa Knopf');
			await p.context().close();
		} finally {
			srv.exec("update users set accent='#B4532A' where email=?", 'chris@example.com');
		}
	});

	await t.test('Karte: Jahr per Pfeil wechseln zeigt die Punkte des neuen Jahres', async () => {
		await admin.post('/groups?/create', { name: 'Kartenjahre' });
		const g = srv.one("select id from groups where name='Kartenjahre'").id;
		const gps = (lat, lng) =>
			sharp({ create: { width: 600, height: 400, channels: 3, background: '#777' } })
				.jpeg()
				.withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: `${lat}/1 0/1 0/1`, GPSLongitudeRef: 'E', GPSLongitude: `${lng}/1 0/1 0/1` } })
				.toBuffer();
		// Vorjahr: 3 Orte (Hauptbild + 2 Extras), Jahr davor: 1 Ort
		await admin.action(`/g/${g}/${Y - 1}/2?/upload`, form(await gps(53, 10), 'image/jpeg', 'a.jpg', [await gps(48, 11), await gps(50, 8)]));
		await admin.action(`/g/${g}/${Y - 2}/2?/upload`, form(await gps(54, 9), 'image/jpeg', 'b.jpg'));
		const p = await ctx(admin, { width: 1280, height: 900 });
		await go(p, `/g/${g}/${Y - 1}/karte`);
		const dots = () => p.locator('.leaflet-overlay-pane path.leaflet-interactive').count();
		await p.waitForFunction(() => document.querySelectorAll('.leaflet-overlay-pane path.leaflet-interactive').length === 3);
		await p.getByRole('link', { name: `Karte ${Y - 2}` }).click();
		await p.waitForURL(`**/g/${g}/${Y - 2}/karte`);
		await p.waitForFunction(() => document.querySelectorAll('.leaflet-overlay-pane path.leaflet-interactive').length === 1, null, { timeout: 5000 });
		eq(await dots(), 1, 'Karte zeigt noch das alte Jahr');
		await p.getByRole('link', { name: `Karte ${Y - 1}` }).click();
		await p.waitForURL(`**/g/${g}/${Y - 1}/karte`);
		await p.waitForFunction(() => document.querySelectorAll('.leaflet-overlay-pane path.leaflet-interactive').length === 3, null, { timeout: 5000 });
		assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
		await p.context().close();
	});

	await t.test('Lieblingsbild: Karte im Vorjahr, Bild antippen, Wahl erscheint, Story-Folie', async () => {
		for (const [i, vp] of [{ width: 390, height: 844 }, { width: 1280, height: 900 }].entries()) {
			await admin.post('/groups?/create', { name: `Liebling ${i}` });
			const g = srv.one('select id from groups where name=?', `Liebling ${i}`).id;
			await admin.action(`/g/${g}/${Y - 1}/2?/upload`, form(jpg, 'image/jpeg', 'a.jpg', [jpg2], 'Winterwald'));
			const p = await ctx(admin, vp);
			await go(p, `/g/${g}/${Y - 1}`);
			await p.getByRole('link', { name: new RegExp(`Lieblingsbild ${Y - 1}`) }).click();
			await p.waitForURL(`**/g/${g}/${Y - 1}/lieblingsbild`);
			await p.getByRole('heading', { name: `Lieblingsbild ${Y - 1}` }).waitFor();
			await axe(p, `Lieblingsbild ${vp.width}px`);
			await p.getByRole('button', { name: /Extrabild aus dem Februar von Du/ }).click();
			await p.getByRole('heading', { name: 'Eure Lieblingsbilder' }).waitFor();
			await p.getByText('Deine Wahl').first().waitFor();
			eq(await p.getByRole('button', { pressed: true }).count(), 1, 'genau eine Auswahl markiert');
			await axe(p, `Lieblingsbild gewählt ${vp.width}px`);
			// Story: Lieblingsbild-Folie vor dem Ende
			await go(p, `/g/${g}/${Y - 1}/rueckblick`);
			for (let k = 0; k < 6 && !(await p.getByRole('heading', { name: 'Dein Lieblingsbild' }).count()); k++)
				await p.getByRole('button', { name: 'Weiter' }).click();
			await p.getByRole('heading', { name: 'Dein Lieblingsbild' }).waitFor();
			assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
			await p.context().close();
		}
	});

	await t.test('Immich: Vorauswahl des Monats, „Alle Bilder“ für kopierte Fotos, Extras, Neustart, Hochladen', async () => {
		immich.assets.delete(immich.ids.notImage); // ohne Vorschaubild – erzeugt absichtlich einen 502 (Pentest)
		for (const [i, vp] of [{ width: 390, height: 844 }, { width: 1280, height: 900 }].entries()) {
			await admin.post('/groups?/create', { name: `Immichtest ${i}` });
			const g = srv.one('select id from groups where name=?', `Immichtest ${i}`).id;
			const monat = `/g/${g}/${Y - 1}/3`;
			const p = await ctx(admin, vp);
			await go(p, monat);
			await p.getByRole('button', { name: 'Hauptbild aus Immich' }).click();
			const dlg = p.getByRole('dialog', { name: 'Hauptbild aus Immich' });
			await dlg.waitFor();
			await p.waitForFunction(() => document.querySelectorAll('.immich-dialog .tile img').length === 3);
			await p.waitForFunction(() => [...document.querySelectorAll('.immich-dialog .tile img')].every((i) => i.complete && i.naturalWidth > 0));
			await axe(p, `Immich-Auswahl ${vp.width}px`);
			// kopiertes Bild hat ein Datum im Folgejahr → nur unter „Alle Bilder“
			eq(await dlg.getByRole('button', { name: /Kopie von Urlaub/ }).count(), 0, 'kopiertes Bild schon in der Vorauswahl');
			await dlg.getByRole('button', { name: 'Alle Bilder' }).click();
			await dlg.getByRole('button', { name: 'Mehr laden' }).waitFor();
			await dlg.getByRole('button', { name: /Kopie von Urlaub/ }).click();
			assert(!(await dlg.isVisible()), 'Dialog bleibt offen');
			assert((await p.locator('.picker-frame img').getAttribute('src')).startsWith('/immich/thumb/'), 'Vorschau');
			await p.getByText('Du · aus Immich').waitFor();
			// Extras: zwei aus Immich wählen
			await p.getByRole('button', { name: 'Extras aus Immich' }).click();
			const ex = p.getByRole('dialog', { name: /Extras aus Immich/ });
			await ex.waitFor();
			await p.waitForFunction(() => document.querySelectorAll('.immich-dialog[open] .tile').length >= 2);
			const tiles = ex.locator('.tile');
			await tiles.nth(0).click();
			await tiles.nth(1).click();
			await ex.getByRole('button', { name: '2 übernehmen' }).click();
			eq(await p.locator('.chips li').count(), 2, 'Extras-Liste');
			// Neustart der App: Immich-Auswahl kommt zurück
			await p.waitForTimeout(300);
			await p.goto(base + '/');
			await p.waitForURL(`**${monat}`);
			await p.waitForSelector('text=Deine Auswahl wurde wiederhergestellt');
			eq(await p.locator('.chips li').count(), 2, 'Extras nach Neustart');
			await p.getByText('Du · aus Immich').waitFor();
			await p.getByRole('button', { name: 'Hochladen & aufdecken' }).click();
			await p.waitForSelector('text=Hochgeladen!');
			const e = srv.one('select id, month from entries where group_id=?', g);
			eq(e.month, 3, 'Monat der Seite, nicht das Datum aus Immich');
			const names = srv.q('select original_name from photos where entry_id=? order by position', e.id).map((r) => r.original_name);
			eq(names[0], 'Kopie von Urlaub.jpg');
			eq(names.length, 3, 'Hauptbild + 2 Extras');
			assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
			await p.context().close();
		}
	});

	await t.test('keine Konsolenfehler auf allen Seiten', async () => {
		const p = await ctx(admin);
		for (const url of Object.values(pages)) await go(p, url);
		assert(p.consoleErrors.length === 0, p.consoleErrors.join('\n'));
		await p.context().close();
	});
} finally {
	await browser.close();
	const failed = t.summary();
	if (failed) console.log('\n--- Server-Log ---\n' + srv.log.slice(-2000));
	srv.stop();
	tileMock.stop();
	await immich.stop();
	process.exitCode = failed ? 1 : 0;
}
