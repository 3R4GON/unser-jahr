/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

// Minimaler Service Worker: nur Web-Push (kein Offline-Cache – kommt mit der PWA in M4)
const sw = self as unknown as ServiceWorkerGlobalScope;

sw.addEventListener('install', () => sw.skipWaiting());
sw.addEventListener('activate', (event) => event.waitUntil(sw.clients.claim()));

sw.addEventListener('push', (event) => {
	let msg: { title?: string; body?: string; url?: string; tag?: string } = {};
	try {
		msg = event.data?.json() ?? {};
	} catch {
		msg = { body: event.data?.text() };
	}
	event.waitUntil(
		sw.registration.showNotification(msg.title || 'Unser Jahr', {
			body: msg.body ?? '',
			icon: '/favicon.svg',
			badge: '/favicon.svg',
			tag: msg.tag,
			data: { url: msg.url && msg.url.startsWith(sw.location.origin) ? msg.url : '/' }
		})
	);
});

sw.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url: string = event.notification.data?.url ?? '/';
	event.waitUntil(
		(async () => {
			const all = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			const existing = all.find((c) => c.url.startsWith(sw.location.origin));
			if (existing) {
				await existing.focus();
				return (existing as WindowClient).navigate(url);
			}
			return sw.clients.openWindow(url);
		})()
	);
});
