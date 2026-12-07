<script lang="ts">
	import { enhance } from '$app/forms';
	import { beforeNavigate, goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import { clearDraft, loadDraft, saveDraft, setFiles } from '#lib/upload-draft.ts';
	import Icon from '#lib/Icon.svelte';
	import { monthName } from '#lib/months.ts';
	import { monthImages } from '#lib/lightbox.ts';
	import MonthEntries from '#lib/components/MonthEntries.svelte';
	import Lightbox from '#lib/components/Lightbox.svelte';
	import YearAgo from '#lib/components/YearAgo.svelte';
	import ImmichPicker, { type PickedAsset } from '#lib/components/ImmichPicker.svelte';
	let { data, form } = $props();

	const images = $derived(monthImages(data.people));
	let lbOpen = $state(false);
	let lbIndex = $state(0);
	function openImage(id: string) {
		const i = images.findIndex((x) => x.id === id);
		if (i < 0) return;
		lbIndex = i;
		lbOpen = true;
	}

	const monthHref = (p: { year: number; month: number }) => `/g/${data.group.id}/${p.year}/${p.month}`;
	function onkeydown(e: KeyboardEvent) {
		if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || lbOpen) return;
		const t = e.target as HTMLElement;
		if (t.closest('input, textarea, select, [contenteditable], dialog')) return;
		if (e.key === 'ArrowLeft') goto(monthHref(data.prev));
		else if (e.key === 'ArrowRight' && data.next) goto(monthHref(data.next));
	}

	let uploading = $state(false);
	let mainPreview = $state<string | null>(null);
	let mainName = $state('');
	let extrasError = $state('');
	let sizeError = $state('');
	let mainFile: File | null = null;
	let extraFiles = $state<File[]>([]);
	let immichMain = $state<PickedAsset | null>(null);
	let immichExtras = $state<PickedAsset[]>([]);
	let mainPicker: ImmichPicker | undefined = $state();
	let extrasPicker: ImmichPicker | undefined = $state();
	let restored = $state(false);
	let mainInput: HTMLInputElement | undefined = $state();
	let extrasInput: HTMLInputElement | undefined = $state();
	let titleInput: HTMLInputElement | undefined = $state();
	let noteInput: HTMLTextAreaElement | undefined = $state();
	const path = $derived(`/g/${data.group.id}/${data.year}/${data.month}`);

	/** Auswahl sofort auf dem Gerät sichern – Android beendet die App manchmal, während die Fotoauswahl offen ist */
	function persist() {
		if (!data.user) return;
		void saveDraft({ userId: data.user.id, path, main: mainFile, extras: [...extraFiles], immichMain: immichMain && { ...immichMain }, immichExtras: immichExtras.map((a) => ({ ...a })), title: titleInput?.value ?? '', note: noteInput?.value ?? '' });
	}

	// Nach einem Neustart der App: Auswahl für diesen Monat wiederherstellen
	$effect(() => {
		const here = path;
		const hasMine = data.hasMine;
		const uid = data.user?.id;
		if (!uid) return;
		untrack(async () => {
			const d = await loadDraft(uid);
			if (!d || d.path !== here || path !== here) return;
			if (hasMine) return void clearDraft();
			if (d.main && setFiles(mainInput, [d.main])) applyMain(d.main);
			if (d.extras.length && setFiles(extrasInput, d.extras)) applyExtras(d.extras);
			if (data.immich === 'on') {
				if (d.immichMain && !d.main) pickImmichMain(d.immichMain);
				if (d.immichExtras?.length) immichExtras = d.immichExtras;
				checkExtras();
			}
			if (titleInput && !titleInput.value) titleInput.value = d.title;
			if (noteInput && !noteInput.value) noteInput.value = d.note;
			restored = !!(d.main || d.extras.length || d.immichMain || d.immichExtras?.length || d.title || d.note);
		});
	});

	// Wer innerhalb der App bewusst woanders hingeht, verwirft den Entwurf
	beforeNavigate((nav) => {
		if (nav.type !== 'leave' && nav.to?.url.pathname !== path) void clearDraft();
	});

	// SvelteKit verwendet die Seite beim Wechsel über die Pfeile weiter – ohne Zurücksetzen
	// stünde die Vorschau des vorigen Monats im Upload-Feld, obwohl keine Datei gewählt ist.
	$effect.pre(() => {
		void [data.group.id, data.year, data.month];
		untrack(() => {
			if (mainPreview) URL.revokeObjectURL(mainPreview);
			mainPreview = null;
			mainName = '';
			mainFile = null;
			extraFiles = [];
			immichMain = null;
			immichExtras = [];
			extrasError = '';
			sizeError = '';
			uploading = false;
			restored = false;
		});
	});

	const mb = (n: number) => (n / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 });
	/** Größen schon im Browser prüfen, damit niemand umsonst minutenlang hochlädt */
	function checkSizes() {
		const all = [mainFile, ...extraFiles].filter((f): f is File => !!f);
		const tooBig = all.find((f) => f.size > data.maxUploadMb * 1024 * 1024);
		const total = all.reduce((n, f) => n + f.size, 0);
		if (tooBig) sizeError = `„${tooBig.name}“ ist ${mb(tooBig.size)} MB groß – erlaubt sind höchstens ${data.maxUploadMb} MB pro Bild.`;
		else if (total > data.maxRequestMb * 1024 * 1024 * 0.98)
			sizeError = `Alle Bilder zusammen sind ${mb(total)} MB groß – erlaubt sind höchstens ${Math.floor(data.maxRequestMb)} MB.`;
		else sizeError = '';
	}

	const previewable = (f: File) => /^image\/(jpeg|png|webp|gif)$/.test(f.type);

	function applyMain(f: File | undefined) {
		if (mainPreview) URL.revokeObjectURL(mainPreview);
		if (f) immichMain = null;
		mainPreview = f && previewable(f) ? URL.createObjectURL(f) : null;
		mainName = f?.name ?? '';
		mainFile = f ?? null;
		checkSizes();
	}
	function applyExtras(files: File[]) {
		extraFiles = files;
		checkExtras();
		checkSizes();
	}
	function checkExtras() {
		const n = extraFiles.length + immichExtras.length;
		extrasError = n > 3 ? `Höchstens 3 Extras – du hast ${n} ausgewählt.` : '';
	}
	/** Hauptbild aus Immich: Vorschau kommt über Unser Jahr, die Datei-Auswahl wird geleert */
	function pickImmichMain(a: PickedAsset) {
		if (mainPreview) URL.revokeObjectURL(mainPreview);
		if (mainInput) mainInput.value = '';
		mainFile = null;
		immichMain = a;
		mainPreview = `/immich/thumb/${a.id}?size=preview`;
		mainName = a.name;
		checkSizes();
	}
	function onImmichMain([a]: PickedAsset[]) {
		pickImmichMain(a);
		persist();
	}
	function onImmichExtras(list: PickedAsset[]) {
		immichExtras = [...immichExtras, ...list].slice(0, 3);
		checkExtras();
		persist();
	}
	function dropImmichExtra(id: string) {
		immichExtras = immichExtras.filter((a) => a.id !== id);
		checkExtras();
		persist();
	}
	function onMain(e: Event) {
		applyMain((e.currentTarget as HTMLInputElement).files?.[0]);
		persist();
	}
	function onExtras(e: Event) {
		applyExtras([...((e.currentTarget as HTMLInputElement).files ?? [])]);
		persist();
	}
</script>

<svelte:window {onkeydown} />

<svelte:head><title>{monthName(data.month)} {data.year} · {data.group.name}</title></svelte:head>

<div class="page">
	<header class="top">
		<a class="btn icon-btn" href={`/g/${data.group.id}/${data.year}`} aria-label="Zur Jahresübersicht"><Icon name="grid" /></a>
		<div class="title">
			<h1>{monthName(data.month)} {data.year}</h1>
			<span class="muted">{data.group.name}</span>
		</div>
		<nav class="month-nav" aria-label="Monat wechseln">
			<a class="btn icon-btn" href={`/g/${data.group.id}/${data.prev.year}/${data.prev.month}`} aria-label={`Vorheriger Monat: ${monthName(data.prev.month)}`}><Icon name="left" /></a>
			{#if data.next}
				<a class="btn icon-btn" href={`/g/${data.group.id}/${data.next.year}/${data.next.month}`} aria-label={`Nächster Monat: ${monthName(data.next.month)}`}><Icon name="right" /></a>
			{:else}
				<span class="btn icon-btn disabled" aria-hidden="true"><Icon name="right" /></span>
			{/if}
		</nav>
	</header>

	{#if form?.removed}<p class="success">Eintrag entfernt. Der Monat ist für die Person wieder offen.</p>{/if}
	{#if form?.uploaded}<p class="success">Hochgeladen! Alle Bilder dieses Monats sind jetzt für dich sichtbar.</p>{/if}

	{#if !data.hasMine}
		<form
			method="POST"
			action="?/upload"
			enctype="multipart/form-data"
			class="card upload"
			use:enhance={() => {
				uploading = true;
				return async ({ result, update }) => {
					if (result.type === 'success') await clearDraft();
					await update();
					uploading = false;
				};
			}}
		>
			<h2>Dein Bild für {monthName(data.month)}</h2>
			{#if data.prompt}<p class="prompt"><span class="prompt-label">Frage des Monats</span>{data.prompt}</p>{/if}
			{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
			{#if restored}<p class="success" role="status">Deine Auswahl wurde wiederhergestellt – du kannst direkt hochladen.</p>{/if}
			<div class="upload-grid">
				<div class="picker-col">
				<label class="picker polaroid">
					<input bind:this={mainInput} class="sr-only" type="file" name="main" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" required={!immichMain} onchange={onMain} />
					<span class="picker-frame" class:has={mainPreview || mainName}>
						{#if mainPreview}
							<img src={mainPreview} alt="Vorschau des ausgewählten Bildes" />
						{:else if mainName}
							<span class="picker-hint"><Icon name="camera" size={28} />{mainName}</span>
						{:else}
							<span class="picker-hint"><Icon name="camera" size={28} />Hauptbild wählen</span>
						{/if}
					</span>
					<span class="caption">Du{immichMain ? ' · aus Immich' : ''}</span>
				</label>
				{#if data.immich === 'on'}
					<button class="btn block" type="button" onclick={() => mainPicker?.open()}>Hauptbild aus Immich</button>
				{:else if data.immich === 'setup'}
					<a class="muted small center" href="/settings#immich-h">Bilder aus Immich? In den Einstellungen verbinden</a>
				{/if}
				</div>
				<div class="stack fields">
					<label class="field">Titel<input bind:this={titleInput} oninput={persist} name="title" maxlength="80" placeholder="Was war das Highlight?" value={(form as any)?.title ?? ''} /></label>
					<label class="field">Notiz<textarea bind:this={noteInput} oninput={persist} name="note" rows="3" maxlength="500" placeholder={data.prompt ? 'Deine Antwort auf die Frage – oder ein, zwei Sätze für später' : 'Ein, zwei Sätze für später'}>{(form as any)?.note ?? ''}</textarea></label>
					<label class="field">Extras (optional, max. 3)
						<input bind:this={extrasInput} type="file" name="extras" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" onchange={onExtras} />
					</label>
					{#if data.immich === 'on'}
						{#if immichExtras.length}
							<ul class="chips" aria-label="Extras aus Immich">
								{#each immichExtras as a (a.id)}
									<li><img src={`/immich/thumb/${a.id}`} alt="" /><span>{a.name}</span><button class="btn" type="button" aria-label={`${a.name} entfernen`} onclick={() => dropImmichExtra(a.id)}>×</button></li>
								{/each}
							</ul>
						{/if}
						{#if extraFiles.length + immichExtras.length < 3}
							<button class="btn" type="button" onclick={() => extrasPicker?.open()}>Extras aus Immich</button>
						{/if}
					{/if}
					{#if immichMain}<input type="hidden" name="immichMain" value={immichMain.id} />{/if}
					{#each immichExtras as a (a.id)}<input type="hidden" name="immichExtras" value={a.id} />{/each}
					{#if extrasError}<p class="error" role="alert">{extrasError}</p>{/if}
					{#if sizeError}<p class="error" role="alert">{sizeError}</p>{/if}
					<p class="muted small"><Icon name="lock" size={14} /> Nach dem Hochladen ist der Eintrag fest. Ändern kann nur ein Admin.</p>
					<button class="btn primary block" type="submit" disabled={uploading || !!extrasError || !!sizeError}>
						{uploading ? 'Wird hochgeladen …' : 'Hochladen & aufdecken'}
					</button>
				</div>
			</div>
		</form>
		{#if data.immich === 'on'}
			<ImmichPicker bind:this={mainPicker} year={data.year} month={data.month} onpick={onImmichMain} />
			<ImmichPicker
				bind:this={extrasPicker}
				year={data.year}
				month={data.month}
				max={Math.max(1, 3 - extraFiles.length - immichExtras.length)}
				multi
				taken={[...(immichMain ? [immichMain.id] : []), ...immichExtras.map((a) => a.id)]}
				onpick={onImmichExtras}
			/>
		{/if}
	{/if}

	{#if data.hasMine && data.prompt}
		<p class="prompt"><span class="prompt-label">Frage des Monats</span>{data.prompt}</p>
	{/if}

	<MonthEntries people={data.people} showAdmin={data.canModerate} hideOwnMissing={!data.hasMine} onopen={openImage} />
	{#if data.yearAgo}
		<YearAgo groupId={data.group.id} ago={data.yearAgo} />
	{/if}
</div>

<Lightbox {images} bind:index={lbIndex} bind:open={lbOpen} />

<style>
	.prompt {
		margin: 0;
		font-family: var(--hand);
		font-size: 24px;
		line-height: 1.25;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.prompt-label {
		font-family: var(--sans, inherit);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--accent-text);
	}
	.page {
		max-width: 1080px;
		margin: 0 auto;
		padding: 24px 20px 40px;
		display: flex;
		flex-direction: column;
		gap: 24px;
	}
	.top {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.title {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	h1 {
		font-size: 28px;
	}
	h2 {
		font-size: 18px;
	}
	.month-nav {
		display: flex;
		gap: 8px;
	}
	.disabled {
		opacity: 0.35;
		cursor: default;
	}
	p {
		margin: 0;
	}
	.small {
		font-size: 13px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.upload {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.upload-grid {
		display: flex;
		flex-wrap: wrap;
		gap: 24px;
	}
	.picker-col {
		flex: 0 1 280px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.center {
		align-self: center;
		text-align: center;
	}
	.chips {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.chips li {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.chips img {
		width: 40px;
		height: 40px;
		object-fit: cover;
		border-radius: 6px;
	}
	.chips span {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.picker {
		cursor: pointer;
		transform: rotate(-1.5deg);
	}
	.picker:focus-within {
		outline: 3px solid var(--accent);
		outline-offset: 4px;
	}
	.picker-frame {
		aspect-ratio: 4 / 5;
		display: flex;
		align-items: center;
		justify-content: center;
		border: 1.5px dashed var(--accent);
		color: var(--accent-text);
		font-weight: 700;
		font-size: 14px;
		overflow: hidden;
	}
	.picker-frame.has {
		border-style: solid;
	}
	.picker-frame img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.picker-hint {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		text-align: center;
		padding: 12px;
		word-break: break-all;
	}
	.fields {
		flex: 1 1 300px;
		min-width: 0;
	}
	.fields :global(input),
	.fields :global(textarea) {
		width: 100%;
		min-width: 0;
	}
	.upload {
		min-width: 0;
	}
</style>
