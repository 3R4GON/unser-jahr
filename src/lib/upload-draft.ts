/**
 * Entwurf eines Monats-Uploads im Browser (IndexedDB) – nur auf diesem Gerät.
 *
 * Warum: Android beendet installierte Web-Apps gern, während die Fotoauswahl offen ist,
 * und startet sie danach auf der Startseite neu. Ohne Entwurf wären die gewählten Bilder,
 * Titel und Notiz weg. Gespeichert wird nur kurz (MAX_AGE) und nach dem Hochladen gelöscht.
 */
export type UploadDraft = {
	userId: string;
	/** Pfad der Monatsseite, z. B. /g/abc/2026/11 */
	path: string;
	main: File | null;
	extras: File[];
	/** aus Immich gewählt (nur IDs, die Originale holt der Server) */
	immichMain?: ImmichPick | null;
	immichExtras?: ImmichPick[];
	title: string;
	note: string;
	savedAt: number;
	/** schon einmal nach einem Neustart dorthin zurückgeleitet (keine Schleife) */
	redirected: boolean;
};

export type ImmichPick = { id: string; name: string; date: string | null };

export const DRAFT_MAX_AGE = 30 * 60 * 1000;
const DB = 'unser-jahr';
const STORE = 'drafts';
const KEY = 'upload';

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
	try {
		const db = await open();
		return await new Promise<T>((resolve, reject) => {
			const tx = db.transaction(STORE, mode);
			const req = fn(tx.objectStore(STORE));
			tx.oncomplete = () => {
				db.close();
				resolve(req.result);
			};
			tx.onerror = tx.onabort = () => {
				db.close();
				reject(tx.error);
			};
		});
	} catch {
		// privater Modus, Speicher voll, kein IndexedDB: dann eben ohne Entwurf
		return undefined;
	}
}

export async function loadDraft(userId: string): Promise<UploadDraft | null> {
	const d = await run<UploadDraft>('readonly', (s) => s.get(KEY));
	if (!d) return null;
	if (d.userId !== userId || Date.now() - d.savedAt > DRAFT_MAX_AGE) {
		await clearDraft();
		return null;
	}
	return d;
}

export async function saveDraft(d: Omit<UploadDraft, 'savedAt' | 'redirected'>) {
	if (!d.main && !d.extras.length && !d.immichMain && !d.immichExtras?.length && !d.title && !d.note) return clearDraft();
	await run('readwrite', (s) => s.put({ ...d, savedAt: Date.now(), redirected: false }, KEY));
}

export async function markRedirected(d: UploadDraft) {
	await run('readwrite', (s) => s.put({ ...d, redirected: true }, KEY));
}

export async function clearDraft() {
	await run('readwrite', (s) => s.delete(KEY));
}

/** Dateien wieder in ein <input type=file> setzen (Chrome/Android, Safari ab iOS 14.1) */
export function setFiles(input: HTMLInputElement | undefined, files: File[]) {
	if (!input || !files.length) return false;
	try {
		const dt = new DataTransfer();
		for (const f of files) dt.items.add(f);
		input.files = dt.files;
		return input.files.length === files.length;
	} catch {
		return false;
	}
}
