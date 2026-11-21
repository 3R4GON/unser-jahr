// Merkt sich das „beforeinstallprompt“-Ereignis (Chrome/Edge/Android), damit die App
// später über einen eigenen Button installiert werden kann.
type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

export const install = $state({
	available: false,
	installed: false
});

let deferred: BeforeInstallPromptEvent | null = null;

export function initInstall() {
	if (typeof window === 'undefined') return;
	install.installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
	window.addEventListener('beforeinstallprompt', (e) => {
		e.preventDefault();
		deferred = e as BeforeInstallPromptEvent;
		install.available = true;
	});
	window.addEventListener('appinstalled', () => {
		deferred = null;
		install.available = false;
		install.installed = true;
	});
}

export async function promptInstall() {
	if (!deferred) return false;
	await deferred.prompt();
	const { outcome } = await deferred.userChoice;
	deferred = null;
	install.available = false;
	return outcome === 'accepted';
}

export const isIos = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
