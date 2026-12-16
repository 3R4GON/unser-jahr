<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import Icon from '#lib/Icon.svelte';
	import { addPasskey, passkeySupported } from '#lib/passkey-client.ts';
	import { invalidateAll } from '$app/navigation';
	import { ACCENTS } from '#lib/months.ts';
	import { install, isIos, promptInstall } from '#lib/install.svelte.ts';
	let { data, form } = $props();
	const user = $derived(data.user!);
	const f = $derived(form as Record<string, any> | null);
	// Passkeys
	let pkSupported = $state(false);
	let pkBusy = $state(false);
	let pkName = $state('');
	let pkMessage = $state('');
	let pkOk = $state(false);
	onMount(() => {
		pkSupported = passkeySupported();
		pkName = /android/i.test(navigator.userAgent) ? 'Android-Handy' : /iphone|ipad/i.test(navigator.userAgent) ? 'iPhone' : 'Dieser Computer';
	});
	async function newPasskey() {
		pkBusy = true;
		pkMessage = '';
		const err = await addPasskey(pkName);
		pkBusy = false;
		pkOk = err === null;
		pkMessage = err === null ? 'Passkey eingerichtet.' : err;
		if (err === null) await invalidateAll();
	}
	// Fortschritt des Album-Abgleichs: Seite alle 3 s aktualisieren, solange er läuft
	$effect(() => {
		const busy = data.immich?.albums?.some((a) => a.running);
		if (!busy) return;
		const t = setTimeout(() => invalidateAll(), 3000);
		return () => clearTimeout(t);
	});
	const fmtDate = (d: Date | string) => new Date(d).toLocaleString('de-DE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

	const TYPE_LABEL: Record<string, string> = {
		ntfy: 'ntfy',
		gotify: 'Gotify',
		email: 'E-Mail',
		webhook: 'Webhook',
		webpush: 'Push im Browser'
	};
	let newType = $state('ntfy');
	$effect(() => {
		if (f?.type) newType = f.type;
	});

	// ---------- Web Push für dieses Gerät ----------
	let pushState = $state<'unsupported' | 'insecure' | 'denied' | 'off' | 'on' | 'busy'>('busy');
	let pushError = $state('');
	let currentEndpoint = $state<string | null>(null);

	function b64ToUint8(b64: string) {
		const pad = '='.repeat((4 - (b64.length % 4)) % 4);
		const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
		return Uint8Array.from(raw, (c) => c.charCodeAt(0));
	}
	function deviceName() {
		const ua = navigator.userAgent;
		const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Gerät';
		const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
		return `${br} auf ${os}`;
	}
	async function registration() {
		return (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.ready);
	}
	onMount(async () => {
		if (!window.isSecureContext) return void (pushState = 'insecure');
		if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return void (pushState = 'unsupported');
		if (Notification.permission === 'denied') return void (pushState = 'denied');
		const sub = await (await registration())?.pushManager.getSubscription();
		currentEndpoint = sub?.endpoint ?? null;
		pushState = sub && data.channels.some((c) => c.endpoint === sub.endpoint) ? 'on' : 'off';
	});
	async function api(method: 'POST' | 'DELETE', body: unknown) {
		const res = await fetch('/api/push', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? `HTTP ${res.status}`);
	}
	async function enablePush() {
		pushError = '';
		pushState = 'busy';
		try {
			const perm = await Notification.requestPermission();
			if (perm !== 'granted') return void (pushState = perm === 'denied' ? 'denied' : 'off');
			const reg = await registration();
			const sub =
				(await reg.pushManager.getSubscription()) ??
				(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(data.vapidPublicKey) }));
			await api('POST', { ...sub.toJSON(), device: deviceName() });
			currentEndpoint = sub.endpoint;
			pushState = 'on';
			await refreshAll();
		} catch (e) {
			pushError = `Push konnte nicht aktiviert werden (${e instanceof Error ? e.message : e}).`;
			pushState = 'off';
		}
	}
	async function disablePush() {
		pushError = '';
		pushState = 'busy';
		try {
			const sub = await (await registration()).pushManager.getSubscription();
			if (sub) {
				await api('DELETE', { endpoint: sub.endpoint });
				await sub.unsubscribe();
			}
			currentEndpoint = null;
			pushState = 'off';
			await refreshAll();
		} catch (e) {
			pushError = `Fehler beim Deaktivieren (${e instanceof Error ? e.message : e}).`;
			pushState = 'on';
		}
	}
</script>

<svelte:head><title>Konto · Unser Jahr</title></svelte:head>

<div class="page">
	<h1>Konto</h1>

	<form method="POST" action="?/profile" use:enhance class="card stack">
		<h2>Profil</h2>
		{#if form?.profileError}<p class="error" role="alert">{form.profileError}</p>{/if}
		{#if form?.profileSaved}<p class="success">Gespeichert.</p>{/if}
		<label class="field">Name<input name="name" value={user.name} maxlength="60" required /></label>
		<fieldset class="accents">
			<legend class="field">Akzentfarbe</legend>
			<div class="swatches">
				{#each ACCENTS as a (a.value)}
					<label class="swatch">
						<input type="radio" name="accent" value={a.value} checked={user.accent === a.value} />
						<span class="chip" style:background={a.value} aria-hidden="true"></span>
						{a.label}
					</label>
				{/each}
			</div>
		</fieldset>
		<fieldset class="accents">
			<legend class="field">Darstellung</legend>
			<div class="swatches">
				{#each [{ v: 'system', l: 'Wie das Gerät' }, { v: 'light', l: 'Hell' }, { v: 'dark', l: 'Dunkel' }] as t (t.v)}
					<label class="swatch">
						<input type="radio" name="theme" value={t.v} checked={user.theme === t.v} />
						{t.l}
					</label>
				{/each}
			</div>
		</fieldset>
		<button class="btn primary" type="submit">Speichern</button>
	</form>

	<form method="POST" action="?/email" use:enhance class="card stack">
		<h2>E-Mail-Adresse</h2>
		<p class="muted">
			{#if user.email}Aktuell: <strong>{user.email}</strong>{:else}Noch keine E-Mail-Adresse hinterlegt.{/if}
		</p>
		{#if form?.mailError}<p class="error" role="alert">{form.mailError}</p>{/if}
		{#if form?.mailSaved}<p class="success">E-Mail-Adresse geändert.</p>{/if}
		<label class="field">Neue E-Mail-Adresse<input name="email" type="email" autocomplete="email" maxlength="200" required value={form?.email ?? ''} /></label>
		{#if user.hasPassword}
			<label class="field">Passwort zur Bestätigung<input name="password" type="password" autocomplete="current-password" required /></label>
		{/if}
		<p class="muted small">Sie dient zum Anmelden, für „Passwort vergessen“ und zum Verknüpfen mit SSO.</p>
		<button class="btn" type="submit">Speichern</button>
	</form>

	<form method="POST" action="?/password" use:enhance class="card stack">
		<h2>{user.hasPassword ? 'Passwort ändern' : 'Passwort festlegen'}</h2>
		{#if !user.hasPassword}<p class="muted">Du meldest dich per SSO an. Ein Passwort ist optional.</p>{/if}
		{#if form?.pwError}<p class="error" role="alert">{form.pwError}</p>{/if}
		{#if form?.pwSaved}<p class="success">Passwort gespeichert.</p>{/if}
		{#if user.hasPassword}
			<label class="field">Aktuelles Passwort<input name="current" type="password" autocomplete="current-password" required /></label>
		{/if}
		<label class="field">Neues Passwort (mind. 10 Zeichen)<input name="next" type="password" autocomplete="new-password" minlength="10" required /></label>
		<p class="muted small">Danach bist du auf allen anderen Geräten abgemeldet.</p>
		<button class="btn" type="submit">Speichern</button>
	</form>

	{#if data.passkeys}
		<section class="card stack" aria-labelledby="passkey-h">
			<h2 id="passkey-h">Passkeys</h2>
			<p class="muted">
				Mit Fingerabdruck, Gesicht oder Geräte-PIN anmelden statt mit Passwort. Der Passkey bleibt auf deinem Gerät (bzw. in deinem Passwort-Manager); Unser
				Jahr speichert nur einen öffentlichen Schlüssel.
			</p>
			{#if f?.passkeyError}<p class="error" role="alert">{f.passkeyError}</p>{/if}
			{#if pkMessage}<p class={pkOk ? 'success' : 'error'} role={pkOk ? 'status' : 'alert'}>{pkMessage}</p>{/if}
			{#if data.passkeys.length}
				<ul class="passkeys">
					{#each data.passkeys as p (p.id)}
						<li>
							<span class="grow"
								><strong>{p.name}</strong><br /><span class="muted small"
									>eingerichtet {new Date(p.createdAt).toLocaleDateString('de-DE')}{p.lastUsedAt
										? ` · zuletzt benutzt ${new Date(p.lastUsedAt).toLocaleDateString('de-DE')}`
										: ''}</span
								></span
							>
							<form method="POST" action="?/passkeyDelete" use:enhance>
								<input type="hidden" name="id" value={p.id} />
								<button class="btn danger" type="submit" aria-label={`Passkey ${p.name} entfernen`}>Entfernen</button>
							</form>
						</li>
					{/each}
				</ul>
			{/if}
			{#if pkSupported}
				<div class="row">
					<label class="field grow">Name des Geräts<input bind:value={pkName} maxlength="60" placeholder="z. B. Pixel 9" /></label>
					<button class="btn primary" type="button" onclick={newPasskey} disabled={pkBusy}>{pkBusy ? 'Warte auf Gerät …' : 'Passkey hinzufügen'}</button>
				</div>
			{:else}
				<p class="muted small">Dieser Browser unterstützt keine Passkeys.</p>
			{/if}
		</section>
	{/if}

	<form method="POST" action="?/logoutOthers" use:enhance class="card stack">
		<h2>Andere Geräte</h2>
		<p class="muted">Handy verloren oder an einem fremden Rechner angemeldet? Hier beendest du alle anderen Sitzungen – dieses Gerät bleibt angemeldet. Home-Assistant-Tokens sind davon nicht betroffen.</p>
		{#if form?.othersEnded !== undefined}<p class="success" role="status">{form.othersEnded === 1 ? '1 Gerät abgemeldet.' : `${form.othersEnded} Geräte abgemeldet.`}</p>{/if}
		<button class="btn" type="submit">Überall sonst abmelden</button>
	</form>

	<section class="card stack" aria-labelledby="reminders-h">
		<h2 id="reminders-h">Benachrichtigungen</h2>
		<form method="POST" action="?/notifyPrefs" use:enhance class="stack prefs">
			<fieldset class="stack">
				<legend class="sr-only">Worüber möchtest du benachrichtigt werden?</legend>
				<label class="check"><input type="checkbox" name="reminder" checked={data.prefs.reminder} /><span><strong>Erinnerung</strong><span class="muted small">{data.reminder.daysBefore} Tage vor Monatsende ab {data.reminder.hour} Uhr, wenn dein Bild fehlt</span></span></label>
				<label class="check"><input type="checkbox" name="uploads" checked={data.prefs.uploads} /><span><strong>Andere haben hochgeladen</strong><span class="muted small">z. B. „Sam hat das Bild für November hochgeladen“ – ohne Inhalt</span></span></label>
				<label class="check"><input type="checkbox" name="yearAgo" checked={data.prefs.yearAgo} /><span><strong>Vor einem Jahr</strong><span class="muted small">Anfang des Monats ein Blick auf denselben Monat im Vorjahr</span></span></label>
				<label class="check"><input type="checkbox" name="review" checked={data.prefs.review} /><span><strong>Jahresrückblick fertig</strong><span class="muted small">im Januar, sobald alle ihr Dezember-Bild haben (spätestens am 15.)</span></span></label>
			</fieldset>
			<div class="row">
				<button class="btn" type="submit">Speichern</button>
				{#if f?.prefsSaved}<span class="ok small" role="status">Gespeichert.</span>{/if}
			</div>
		</form>
		<h3>Kanäle</h3>
		<p class="muted small">Alle Nachrichten gehen an jeden aktiven Kanal.</p>
		{#if f?.channelError}<p class="error" role="alert">{f.channelError}</p>{/if}

		{#if data.channels.length}
			<ul class="channels">
				{#each data.channels as c (c.id)}
					<li class:off={!c.enabled}>
						<div class="ch-info">
							<strong>{TYPE_LABEL[c.type] ?? c.type}{#if c.endpoint && c.endpoint === currentEndpoint}{' '}<span class="badge">dieses Gerät</span>{/if}</strong>
							<span class="muted small">{c.summary}{c.enabled ? '' : ' · pausiert'}</span>
							{#if f?.testResult?.id === c.id}
								<span class={f.testResult.ok ? 'ok small' : 'bad small'} role="status">{f.testResult.message}</span>
							{/if}
						</div>
						<div class="ch-actions">
							<form method="POST" action="?/testChannel" use:enhance>
								<input type="hidden" name="id" value={c.id} />
								<button class="btn" type="submit" disabled={!c.enabled}>Test</button>
							</form>
							<form method="POST" action="?/toggleChannel" use:enhance>
								<input type="hidden" name="id" value={c.id} />
								<button class="btn" type="submit">{c.enabled ? 'Pausieren' : 'Aktivieren'}</button>
							</form>
							<form method="POST" action="?/deleteChannel" use:enhance>
								<input type="hidden" name="id" value={c.id} />
								<button class="btn icon-btn danger" type="submit" aria-label={`${TYPE_LABEL[c.type]} ${c.summary} entfernen`}><Icon name="trash" size={18} /></button>
							</form>
						</div>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">Noch kein Kanal eingerichtet – ohne Kanal bekommst du keine Nachrichten.</p>
		{/if}

		<div class="push">
			<h3>Push auf diesem Gerät</h3>
			{#if pushState === 'insecure'}
				<p class="muted small">Push funktioniert nur über HTTPS.</p>
			{:else if pushState === 'unsupported'}
				<p class="muted small">Dieser Browser unterstützt keine Push-Benachrichtigungen. Auf dem iPhone geht das erst, wenn die Seite zum Home-Bildschirm hinzugefügt wurde.</p>
			{:else if pushState === 'denied'}
				<p class="muted small">Benachrichtigungen sind für diese Seite im Browser blockiert. Erlaube sie in den Website-Einstellungen und lade die Seite neu.</p>
			{:else if pushState === 'on'}
				<button class="btn" type="button" onclick={disablePush}>Push auf diesem Gerät ausschalten</button>
			{:else}
				<button class="btn primary" type="button" onclick={enablePush} disabled={pushState === 'busy'}>Push auf diesem Gerät einschalten</button>
			{/if}
			{#if pushError}<p class="error" role="alert">{pushError}</p>{/if}
		</div>

		<form method="POST" action="?/addChannel" use:enhance class="stack add">
			<h3>Kanal hinzufügen</h3>
			<label class="field">Art
				<select name="type" bind:value={newType}>
					<option value="ntfy">ntfy</option>
					<option value="gotify">Gotify</option>
					{#if data.smtpEnabled}<option value="email">E-Mail</option>{/if}
					<option value="webhook">Webhook (z. B. Home Assistant)</option>
				</select>
			</label>
			{#if newType === 'ntfy'}
				<label class="field">Server<input name="server" type="url" placeholder="https://ntfy.sh" value={f?.fields?.server ?? ''} /></label>
				<label class="field">Topic<input name="topic" required pattern="[A-Za-z0-9_\-]{'{'}1,64{'}'}" placeholder="unser-jahr-chris" value={f?.fields?.topic ?? ''} /></label>
				<label class="field">Access-Token (optional)<input name="token" type="password" autocomplete="off" /></label>
			{:else if newType === 'gotify'}
				<label class="field">Server<input name="server" type="url" required placeholder="https://gotify.home.lan" value={f?.fields?.server ?? ''} /></label>
				<label class="field">App-Token<input name="token" type="password" required autocomplete="off" /></label>
			{:else if newType === 'email'}
				<label class="field">E-Mail-Adresse<input name="to" type="email" required value={f?.fields?.to ?? user.email ?? ''} /></label>
			{:else}
				<label class="field">Webhook-URL<input name="url" type="url" required placeholder="https://ha.home.lan/api/webhook/unser-jahr" value={f?.fields?.url ?? ''} /></label>
				<label class="field">Secret für Signatur (optional)<input name="secret" type="password" autocomplete="off" /></label>
				<p class="muted small">Gesendet wird JSON mit <code>title</code>, <code>message</code>, <code>url</code>. Mit Secret steht eine HMAC-SHA256-Signatur im Header <code>X-UnserJahr-Signature</code>.</p>
			{/if}
			<button class="btn primary" type="submit">Hinzufügen</button>
		</form>
	</section>

	<section class="card stack" aria-labelledby="ha-h">
		<h2 id="ha-h">Home Assistant</h2>
		<p class="muted">
			Mit einem Token liest Home Assistant deinen Monatsstatus: ob dein Bild fehlt, ob die anderen schon hochgeladen haben, wie viele Tage übrig sind.
			Bilder, Titel und Notizen sind darüber nicht abrufbar. Beispiel-Konfiguration in der README.
		</p>
		<p class="small endpoint">Adresse: <code>{data.origin}/api/ha/status</code></p>
		{#if f?.tokenError}<p class="error" role="alert">{f.tokenError}</p>{/if}
		{#if f?.newToken}
			<div class="new-token" role="status">
				<p><strong>Token „{f.newToken.name}“ erstellt.</strong> Kopiere es jetzt – es wird nicht noch einmal angezeigt.</p>
				<code>{f.newToken.token}</code>
				<button class="btn" type="button" onclick={() => navigator.clipboard?.writeText(f!.newToken.token)}>Kopieren</button>
			</div>
		{/if}
		{#if data.tokens.length}
			<ul class="channels">
				{#each data.tokens as t (t.id)}
					<li>
						<div class="ch-info">
							<strong>{t.name}</strong>
							<span class="muted small">erstellt {fmtDate(t.createdAt)} · {t.lastUsedAt ? `zuletzt benutzt ${fmtDate(t.lastUsedAt)}` : 'noch nie benutzt'}</span>
						</div>
						<form method="POST" action="?/deleteToken" use:enhance>
							<input type="hidden" name="id" value={t.id} />
							<button class="btn danger" type="submit" aria-label={`Token ${t.name} widerrufen`}>Widerrufen</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
		{#if data.tokens.length < data.maxTokens}
			<form method="POST" action="?/createToken" use:enhance class="row">
				<label class="field grow">Name<input name="name" maxlength="40" placeholder="Home Assistant" /></label>
				<button class="btn primary" type="submit">Token erstellen</button>
			</form>
		{/if}
	</section>

	{#if data.immich}
		<section class="card stack" aria-labelledby="immich-h">
			<h2 id="immich-h">Immich</h2>
			<p class="muted">
				Beim Hochladen kannst du Fotos direkt aus deiner Immich-Bibliothek wählen. Unser Jahr holt das Original selbst von
				<code>{data.immich.url}</code> – dein Handy muss nichts hochladen.
			</p>
			{#if f?.immichError}<p class="error" role="alert">{f.immichError}</p>{/if}
			{#if f?.immichSaved}<p class="success" role="status">Mit Immich verbunden.</p>{/if}
			{#if data.immich.connected}
				<div class="row">
					<p class="grow"><strong>Verbunden.</strong> <span class="muted small">Der Schlüssel ist verschlüsselt gespeichert und wird nicht mehr angezeigt.</span></p>
					<form method="POST" action="?/immichRemove" use:enhance>
						<button class="btn danger" type="submit">Trennen</button>
					</form>
				</div>
			{/if}
			<form method="POST" action="?/immichSave" use:enhance class="stack">
				<label class="field">{data.immich.connected ? 'Neuer API-Schlüssel' : 'API-Schlüssel'}
					<input name="key" type="password" autocomplete="off" spellcheck="false" required maxlength="300" placeholder="aus Immich: Kontoeinstellungen → API-Schlüssel" />
				</label>
				<p class="muted small">
					In Immich unter <strong>Kontoeinstellungen → API-Schlüssel → Neuer API-Schlüssel</strong> anlegen. Es reichen die Rechte
					<code>asset.read</code>, <code>asset.view</code> und <code>asset.download</code>, für die Albenauswahl zusätzlich <code>album.read</code>.
				</p>
				<button class="btn primary" type="submit">{data.immich.connected ? 'Schlüssel ersetzen' : 'Verbinden'}</button>
			</form>

			{#if data.immich.albums.length}
				<h3 id="album-h">Gemeinsames Album „{data.albumName}“</h3>
				<p class="muted small">
					Alle Monatsbilder einer Gruppe – über alle Jahre – in einem Immich-Album, das ihr beide seht. Jede Person fügt ihre eigenen Bilder mit ihrem
					Schlüssel hinzu. Fotos vom Handy sucht Unser Jahr zuerst in deiner Bibliothek und lädt nur hoch, was es dort nicht findet. Neue Bilder kommen
					automatisch dazu, Bilder im Papierkorb wieder raus. Dafür braucht der Schlüssel zusätzlich <code>album.create</code>, <code>album.read</code>,
					<code>albumAsset.create</code>, <code>albumAsset.delete</code>, <code>albumUser.create</code>, <code>asset.upload</code> und <code>user.read</code>.
				</p>
				{#if f?.albumError}<p class="error" role="alert">{f.albumError}</p>{/if}
				<ul class="albums">
					{#each data.immich.albums as a (a.id)}
						<li class="stack">
							<strong>{a.name}</strong>
							{#if a.enabled}
								<p class="muted small" role="status">
									{#if a.running}Abgleich läuft …{:else}{a.inAlbum} von {a.total} deiner Bilder im Album{/if}
									{#if a.album && !a.album.mine} · angelegt von {a.album.owner}{/if}
									{#if a.lastSyncAt && !a.running} · zuletzt {new Date(a.lastSyncAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}{/if}
								</p>
								{#if a.lastError && !a.running}<p class="error small">{a.lastError}</p>{/if}
								<div class="row">
									<form method="POST" action="?/albumSync" use:enhance>
										<input type="hidden" name="groupId" value={a.id} />
										<button class="btn" type="submit" disabled={a.running}>Jetzt abgleichen</button>
									</form>
									<form method="POST" action="?/albumDisable" use:enhance>
										<input type="hidden" name="groupId" value={a.id} />
										<button class="btn" type="submit">Nicht mehr automatisch</button>
									</form>
								</div>
							{:else}
								<p class="muted small">
									{a.album ? `${a.album.owner === 'dir' ? 'Du hast' : `${a.album.owner} hat`} das Album angelegt – deine Bilder fehlen noch.` : 'Noch kein Album.'}
								</p>
								<form method="POST" action="?/albumEnable" use:enhance>
									<input type="hidden" name="groupId" value={a.id} />
									<button class="btn primary" type="submit">{a.album ? 'Meine Bilder hinzufügen' : 'Album anlegen'}</button>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/if}

	<section class="card stack" aria-labelledby="app-h">
		<h2 id="app-h">Als App nutzen</h2>
		{#if install.installed}
			<p class="muted">Läuft bereits als App auf diesem Gerät.</p>
		{:else if install.available}
			<p class="muted">Installiere Unser Jahr auf diesem Gerät – mit eigenem Symbol und ohne Browserleiste.</p>
			<button class="btn primary" type="button" onclick={promptInstall}><Icon name="install" size={18} />App installieren</button>
		{:else if isIos()}
			<p class="muted">Tippe in Safari auf <strong>Teilen</strong> und dann auf <strong>Zum Home-Bildschirm</strong>. Danach funktionieren auch Push-Benachrichtigungen.</p>
		{:else}
			<p class="muted">Im Browsermenü findest du „App installieren“ bzw. „Zum Startbildschirm hinzufügen“. Das geht nur über HTTPS.</p>
		{/if}
	</section>

	<section class="card stack" aria-labelledby="export-h">
		<h2 id="export-h">Deine Daten exportieren</h2>
		<p class="muted">
			Ein ZIP pro Jahr: alle Bilder, die du sehen darfst, als unveränderte Originale nach Monaten sortiert – dazu <code>daten.json</code> mit Titeln,
			Notizen, Fragen, Kommentaren, Orten und Lieblingsbildern. Lesbar auch ohne Unser Jahr.
		</p>
		{#if data.exports.length}
			<ul class="exports">
				{#each data.exports as x (`${x.groupId}-${x.year}`)}
					<li>
						<span>{x.group} · {x.year}</span>
						<a class="btn" href={`/g/${x.groupId}/${x.year}/export`} download data-sveltekit-reload><Icon name="download" size={18} />ZIP</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">Noch keine Bilder.</p>
		{/if}
	</section>

	<section class="card stack" aria-labelledby="about-h">
		<h2 id="about-h">Über Unser Jahr</h2>
		<dl class="about">
			<dt>Version</dt>
			<dd><strong>{data.about.version}</strong></dd>
			{#if data.about.commit}<dt>Build</dt><dd><code>{data.about.commit}</code> vom {new Date(data.about.built).toLocaleDateString('de-DE')}</dd>{/if}
		</dl>
		<p class="muted small">App und Home-Assistant-Integration haben immer dieselbe Versionsnummer.</p>
		{#if data.about.repo}
			<p class="row-links">
				<a href={`${data.about.repo}/releases/tag/v${data.about.version}`} target="_blank" rel="noopener noreferrer">Was ist neu in {data.about.version}?</a>
				<a href={`${data.about.repo}/releases`} target="_blank" rel="noopener noreferrer">Alle Versionen</a>
			</p>
		{/if}
	</section>

	<section class="card stack" aria-labelledby="delete-h">
		<h2 id="delete-h">Account löschen</h2>
		<p class="muted">
			Löscht deinen Account mit allen deinen Bildern, Kommentaren und Reaktionen – sofort und endgültig. Gruppen, in denen du allein bist, werden mitgelöscht.
			Bist du der einzige Admin einer Gruppe, wird das am längsten dabei seiende Mitglied Admin.
		</p>
		{#if f?.deleteError}<p class="error" role="alert">{f.deleteError}</p>{/if}
		<details class="delete-details">
			<summary>Account löschen …</summary>
			<form method="POST" action="?/deleteAccount" class="stack">
				{#if user.hasPassword}
					<label class="field">Zur Bestätigung dein Passwort<input name="password" type="password" required autocomplete="current-password" /></label>
				{:else}
					<label class="field">Zur Bestätigung LÖSCHEN eingeben<input name="confirm" required autocomplete="off" /></label>
				{/if}
				<button class="btn danger" type="submit" onclick={(e) => { if (!confirm('Account und alle deine Bilder endgültig löschen?')) e.preventDefault(); }}>Endgültig löschen</button>
			</form>
		</details>
	</section>

	<form method="POST" action="/logout">
		<button class="btn block" type="submit">Abmelden</button>
	</form>
</div>

<style>
	.page {
		max-width: 640px;
		margin: 0 auto;
		padding: 32px 20px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	h1 {
		font-size: 32px;
	}
	h2 {
		font-size: 18px;
	}
	p {
		margin: 0;
	}
	h3 {
		font-size: 16px;
		margin: 0;
	}
	.small {
		font-size: 13px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 10px 12px;
	}
	.grow {
		flex: 1 1 220px;
	}
	.prefs fieldset {
		border: 0;
		margin: 0;
		padding: 0;
	}
	.check {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		min-height: 44px;
		padding: 4px 0;
		cursor: pointer;
	}
	.check input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 2px 0 0;
		accent-color: var(--accent);
	}
	.check > span {
		display: flex;
		flex-direction: column;
	}
	.endpoint {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.new-token {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 12px;
		border-radius: 10px;
		background: var(--bg);
	}
	.new-token p {
		margin: 0;
	}
	.new-token code {
		overflow-wrap: anywhere;
		font-size: 13px;
	}
	.channels {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.channels li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 12px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
	}
	.channels li.off .ch-info {
		opacity: 0.7;
	}
	.ch-info {
		flex: 1 1 200px;
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.ch-actions {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.badge {
		font-size: 12px;
		font-weight: 700;
		padding: 2px 8px;
		border-radius: 10px;
		background: var(--bg);
		color: var(--accent-text);
	}
	.ok {
		color: var(--success);
	}
	.bad {
		color: var(--error-ink);
	}
	.delete-details summary {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		border-radius: 22px;
		border: 1px solid var(--danger);
		color: var(--danger);
		font-weight: 700;
		cursor: pointer;
		list-style: none;
	}
	.delete-details summary::-webkit-details-marker {
		display: none;
	}
	.delete-details[open] summary {
		margin-bottom: 12px;
	}
	.push,
	.add {
		border-top: 1px solid var(--line);
		padding-top: 16px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		align-items: flex-start;
	}
	.add {
		align-items: stretch;
	}
	.accents {
		border: 0;
		margin: 0;
		padding: 0;
	}
	.accents legend {
		margin-bottom: 8px;
	}
	.swatches {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.swatch {
		position: relative;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 14px 0 10px;
		border: 1px solid var(--line-strong);
		border-radius: 22px;
		cursor: pointer;
		font-size: 15px;
	}
	.swatch:has(input:checked) {
		border-color: var(--ink);
		font-weight: 700;
	}
	.swatch input {
		position: absolute;
		inset: -1px;
		width: calc(100% + 2px);
		height: calc(100% + 2px);
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.swatch:has(input:focus-visible) {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	.chip {
		width: 22px;
		height: 22px;
		border-radius: 50%;
	}
	.about {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 4px 16px;
		margin: 0;
	}
	.about dt {
		color: var(--muted);
	}
	.about dd {
		margin: 0;
	}
	.row-links {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 20px;
		margin: 0;
	}
	.exports {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.exports li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.albums {
		display: flex;
		flex-direction: column;
		gap: 16px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.albums p {
		margin: 0;
	}
	.passkeys {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.passkeys li {
		display: flex;
		align-items: center;
		gap: 12px;
	}
</style>
