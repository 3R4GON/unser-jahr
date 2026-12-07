<script lang="ts">
	import SubpageHeader from '#lib/components/SubpageHeader.svelte';
	import { onMount } from 'svelte';
	import Icon from '#lib/Icon.svelte';
	import { monthName } from '#lib/months.ts';
	import { STATES, parseSpecialDays } from '#lib/holidays.ts';
	import CropGrid, { type CropItem } from '#lib/components/CropGrid.svelte';
	import { tick } from 'svelte';
	let { data } = $props();

	// Schritt 2: vor dem Druck jeden Bildausschnitt prüfen
	let step = $state<'settings' | 'crops'>('settings');
	let slots = $state<CropItem[]>([]);
	let loading = $state(false);
	let loadError = $state('');
	let cropsHeading: HTMLElement | undefined = $state();
	let settingsHeading: HTMLElement | undefined = $state();

	async function toCrops() {
		if (parsed.errors.length) return;
		loading = true;
		loadError = '';
		try {
			const q = new URLSearchParams({ format, bilder, ...(beschnitt ? { beschnitt: 'on' } : {}) });
			const r = await fetch(`/g/${data.group.id}/${data.year}/kalender/ausschnitte?${q}`);
			if (!r.ok) throw new Error(r.status === 429 ? 'Bitte kurz warten und erneut versuchen.' : 'Die Bilder konnten nicht geladen werden.');
			const list: { id: string; month: number; cover: boolean; name: string; aw: number; ah: number; width: number; height: number; crop: CropItem['crop'] }[] = await r.json();
			slots = list.map((x) => ({
				key: `${x.cover ? 'deckblatt' : 'monat'}-${x.month}-${x.id}`,
				id: x.id,
				heading: x.cover ? `Deckblatt · ${monthName(x.month)}` : monthName(x.month),
				caption: x.name,
				width: x.width,
				height: x.height,
				aw: x.aw,
				ah: x.ah,
				crop: x.crop,
				v: Date.now()
			}));
			step = 'crops';
			await tick();
			cropsHeading?.focus();
		} catch (e) {
			loadError = e instanceof Error ? e.message : 'Die Bilder konnten nicht geladen werden.';
		} finally {
			loading = false;
		}
	}
	async function toSettings() {
		step = 'settings';
		await tick();
		settingsHeading?.focus();
	}
	function saved(it: CropItem, crop: CropItem['crop']) {
		// Ein Ausschnitt gilt für alle Flächen mit gleichem Seitenverhältnis – Vorschau neu laden
		for (const s of slots) if (s.id === it.id && s.aw === it.aw && s.ah === it.ah) Object.assign(s, { crop, v: Date.now() });
	}

	const STORE = 'uj-kalender';
	let fuerChoice = $state<string | null>(null);
	const fuer = $derived(fuerChoice ?? String(data.year + 1));
	let format = $state('a4-hoch');
	let bilder = $state('beide');
	let land = $state('DE');
	let titel = $state('');
	let besondere = $state('');
	let karte = $state(true);
	let beschnitt = $state(false);
	let busy = $state(false);

	const parsed = $derived(parseSpecialDays(besondere));
	const count = $derived(bilder === 'meine' ? data.withMine : data.withPhotos);

	onMount(() => {
		try {
			const s = JSON.parse(localStorage.getItem(STORE) ?? '{}');
			if (typeof s.format === 'string') format = s.format;
			if (typeof s.bilder === 'string') bilder = s.bilder;
			if (typeof s.land === 'string') land = s.land;
			if (typeof s.besondere === 'string') besondere = s.besondere.slice(0, 3000);
			if (typeof s.karte === 'boolean') karte = s.karte;
			if (typeof s.beschnitt === 'boolean') beschnitt = s.beschnitt;
		} catch {
			/* kein Speicher verfügbar */
		}
	});

	function submit(e: SubmitEvent) {
		if (parsed.errors.length) {
			e.preventDefault();
			return;
		}
		try {
			localStorage.setItem(STORE, JSON.stringify({ format, bilder, land, besondere, karte, beschnitt }));
		} catch {
			/* egal */
		}
		busy = true;
		setTimeout(() => (busy = false), 20_000);
	}
</script>

<svelte:head><title>Wandkalender · {data.group.name}</title></svelte:head>

<div class="page">
	<SubpageHeader back={`/g/${data.group.id}/${data.year}`} backLabel={`Zurück zu ${data.year}`} title="Wandkalender">
		<p class="muted">Eure Bilder aus {data.year} als Kalender – zum Ausdrucken oder für die Druckerei.</p>
	</SubpageHeader>

	<section class="card" aria-labelledby="preview-h">
		<h2 id="preview-h">Diese Bilder kommen hinein</h2>
		<ol class="preview">
			{#each data.preview as m (m.month)}
				<li>
					<div class="thumbs" class:empty={!m.photos.length}>
						{#each m.photos as p (p.id)}
							<img src={`/api/photos/${p.id}/thumb`} alt={`${monthName(m.month)}: Bild von ${p.name}`} loading="lazy" />
						{:else}
							<span aria-hidden="true">–</span>
						{/each}
					</div>
					<span class="small">{monthName(m.month)}</span>
				</li>
			{/each}
		</ol>
		<p class="muted small">
			{count} von 12 Monaten haben ein Bild. Monate, die für dich noch verdeckt sind, und Monate ohne Bild bekommen eine schlichte Seite.
		</p>
	</section>

	<form id="kalender-form" class="card stack" method="POST" action={`/g/${data.group.id}/${data.year}/kalender/pdf`} onsubmit={submit} hidden={step !== 'settings'}>
		<h2 bind:this={settingsHeading} tabindex="-1">1. Einstellungen</h2>
		<div class="fields">
			<label class="field">
				Kalender für
				<select name="fuer" value={fuer} onchange={(e) => (fuerChoice = e.currentTarget.value)}>
					<option value={String(data.year + 1)}>{data.year + 1} (Bilder aus {data.year})</option>
					<option value={String(data.year)}>{data.year}</option>
				</select>
			</label>
			<label class="field">
				Format
				<select name="format" bind:value={format}>
					<option value="a4-hoch">A4 hoch</option>
					<option value="a4-quer">A4 quer</option>
					<option value="a3-hoch">A3 hoch</option>
					<option value="a3-quer">A3 quer</option>
				</select>
			</label>
			<label class="field">
				Bilder
				<select name="bilder" bind:value={bilder}>
					<option value="beide">Beide Bilder nebeneinander</option>
					<option value="abwechselnd">Abwechselnd (ein Bild pro Monat)</option>
					<option value="meine">Nur meine Bilder</option>
				</select>
			</label>
			<label class="field">
				Feiertage
				<select name="land" bind:value={land}>
					{#each Object.entries(STATES) as [code, name] (code)}
						<option value={code}>{name}</option>
					{/each}
					<option value="none">Keine Feiertage</option>
				</select>
			</label>
		</div>
		<label class="field">
			Titel auf dem Deckblatt (optional)
			<input name="titel" maxlength="60" bind:value={titel} placeholder={`${data.group.name} ${fuer}`} />
		</label>
		<label class="field">
			Besondere Tage (optional, je Zeile „TT.MM. Text“)
			<textarea
				name="besondere"
				rows="4"
				maxlength="3000"
				bind:value={besondere}
				placeholder={'14.02. Unser Jahrestag\n03.06. Geburtstag Sam'}
				aria-describedby="besondere-hint"
				aria-invalid={parsed.errors.length > 0}
			></textarea>
		</label>
		<p id="besondere-hint" class="small" class:error={parsed.errors.length > 0} role={parsed.errors.length ? 'alert' : undefined}>
			{#if parsed.errors.length}
				Nicht lesbar: {parsed.errors.slice(0, 3).join(' · ')}
			{:else}
				{parsed.days.length ? `${parsed.days.length} besondere ${parsed.days.length === 1 ? 'Tag' : 'Tage'} werden eingetragen.` : 'Jahrestag, Geburtstage, Urlaube – höchstens 30 Einträge.'}
			{/if}
		</p>
		<label class="check"><input type="checkbox" name="karte" bind:checked={karte} /><span>Rückseite mit der Karte „Unsere Orte {data.year}“</span></label>
		<label class="check">
			<input type="checkbox" name="beschnitt" bind:checked={beschnitt} />
			<span>Für die Druckerei: 3 mm Beschnitt und Schnittmarken</span>
		</label>
		<div class="row">
			<button class="btn primary" type="button" onclick={toCrops} disabled={loading || parsed.errors.length > 0}>
				{loading ? 'Bilder werden geladen …' : 'Weiter: Bildausschnitte prüfen'}
			</button>
			{#if loadError}<span class="small error" role="alert">{loadError}</span>{/if}
		</div>
	</form>

	{#if step === 'crops'}
		<section class="card stack" aria-labelledby="crops-h">
			<h2 id="crops-h" bind:this={cropsHeading} tabindex="-1">2. Bildausschnitte prüfen</h2>
			<p class="muted">So landen die Bilder im Kalender. Tippe ein Bild an, um den Ausschnitt festzulegen – sonst wählt Unser Jahr ihn automatisch.</p>
			{#if slots.length}
				<CropGrid groupId={data.group.id} year={data.year} items={slots} hint="Bildfläche im Kalender" onsaved={saved} />
			{:else}
				<p class="muted">Für diese Einstellungen gibt es keine Bilder – der Kalender bekommt schlichte Seiten.</p>
			{/if}
			<div class="row">
				<button class="btn" type="button" onclick={toSettings}>Zurück zu den Einstellungen</button>
				<button class="btn primary" type="submit" form="kalender-form" disabled={busy}><Icon name="download" size={18} />Kalender erstellen</button>
			</div>
			{#if busy}<p class="small muted" role="status">Wird erstellt – das kann bis zu einer Minute dauern, der Download startet von selbst.</p>{/if}
		</section>
	{/if}
</div>

<style>
	.page {
		max-width: 860px;
		margin: 0 auto;
		padding: 16px 16px 96px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	h2 {
		margin: 0 0 12px;
		font-size: 18px;
	}
	.preview {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
		gap: 10px;
		margin: 0 0 12px;
		padding: 0;
		list-style: none;
	}
	.preview li {
		display: flex;
		flex-direction: column;
		gap: 4px;
		text-align: center;
	}
	.thumbs {
		display: flex;
		gap: 2px;
		aspect-ratio: 4 / 3;
		border-radius: 8px;
		overflow: hidden;
		background: var(--bg, #f3eee5);
	}
	.thumbs img {
		flex: 1;
		min-width: 0;
		object-fit: cover;
	}
	.thumbs.empty {
		align-items: center;
		justify-content: center;
		color: var(--muted);
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 12px;
	}
	textarea {
		resize: vertical;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		cursor: pointer;
	}
	.check input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--accent);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.error {
		color: var(--danger, #a33);
	}
	#besondere-hint {
		margin: -4px 0 0;
	}
</style>
