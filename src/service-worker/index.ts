/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';

// Offline-Strategie:
// - Build-Dateien und statische Assets (Schriften, Icons, Offline-Seite) werden vorab gecacht.
// - Seiten kommen immer frisch vom Server; ohne Verbindung erscheint die Offline-Seite.
// - Private Inhalte (Fotos, Daten, API) werden bewusst NICHT im Service-Worker-Cache abgelegt.
const CACHE = `uj-${version}`;
const OFFLINE = '/offline.html';
const toUrl = (p: string) => new URL(p, self.location.origin + '/').pathname;
// Nur die Schrift-Varianten vorab laden, die der Browser auch nutzt (lateinisch, woff2)
const unneeded = (p: string) => p.endsWith('.webmanifest') || /\.woff$/.test(p) || /-(cyrillic|greek|vietnamese|latin-ext)(-ext)?-/.test(p);
const PRECACHE = [...immutable, ...assets].map((f) => toUrl(f.path)).filter((p) => !unneeded(p));
const precached = new Set(PRECACHE);

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			await cache.addAll(PRECACHE.includes(OFFLINE) ? PRECACHE : [...PRECACHE, OFFLINE]);
			await self.skipWaiting();
		})()
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
			await self.clients.claim();
		})()
	);
});

self.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;

	if (precached.has(url.pathname)) {
		event.respondWith((async () => (await caches.match(url.pathname)) ?? fetch(req))());
		return;
	}
	if (req.mode === 'navigate') {
		event.respondWith(
			(async () => {
				try {
					return await fetch(req);
				} catch {
					return (await caches.match(OFFLINE)) ?? new Response('Offline', { status: 503 });
				}
			})()
		);
	}
	// alles andere (API, Fotos, Seitendaten): normal übers Netz
});

// ---------- Web Push ----------
self.addEventListener('push', (event) => {
	let msg: { title?: string; body?: string; url?: string; tag?: string } = {};
	try {
		msg = event.data?.json() ?? {};
	} catch {
		msg = { body: event.data?.text() };
	}
	event.waitUntil(
		self.registration.showNotification(msg.title || 'Unser Jahr', {
			body: msg.body ?? '',
			icon: '/icons/icon-192.png',
			badge: '/icons/icon-192.png',
			tag: msg.tag,
			data: { url: msg.url && msg.url.startsWith(self.location.origin) ? msg.url : '/' }
		})
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url: string = event.notification.data?.url ?? '/';
	event.waitUntil(
		(async () => {
			const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const existing = all.find((c) => c.url.startsWith(self.location.origin));
			if (existing) {
				await existing.focus();
				return (existing as WindowClient).navigate(url);
			}
			return self.clients.openWindow(url);
		})()
	);
});
