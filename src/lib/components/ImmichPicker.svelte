<script lang="ts" module>
	export type PickedAsset = { id: string; name: string; date: string | null };
</script>

<script lang="ts">
	import { monthName } from '#lib/months.ts';

	type Asset = PickedAsset & { favorite: boolean };
	type Album = { id: string; name: string; count: number };

	let {
		year,
		month,
		max = 1,
		multi = false,
		taken = [],
		onpick
	}: {
		year: number;
		month: number;
		/** höchstens so viele Bilder (nur mit multi) */
		max?: number;
		/** false = Hauptbild (Antippen übernimmt sofort), true = Mehrfachauswahl für Extras */
		multi?: boolean;
		/** schon gewählte IDs – nicht doppelt anbieten */
		taken?: string[];
		onpick: (assets: PickedAsset[]) => void;
	} = $props();

	const uid = $props.id();
	let dialog: HTMLDialogElement;
	let scope = $state<'month' | 'all'>('month');
	let favorites = $state(false);
	let album = $state('');
	let albums = $state<Album[] | null>(null);
	let items = $state<Asset[]>([]);
	let nextPage = $state<number | null>(null);
	let loading = $state(false);
	let error = $state('');
	let selected = $state<PickedAsset[]>([]);
	let request = 0;

	const fmt = (d: string | null) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : 'ohne Datum');

	async function load(page: number) {
		const mine = ++request;
		loading = true;
		error = '';
		const q = new URLSearchParams({ scope, page: String(page) });
		if (scope === 'month') q.set('year', String(year)), q.set('month', String(month));
		if (favorites) q.set('fav', '1');
		if (album) q.set('album', album);
		try {
			const res = await fetch(`/immich/assets?${q}`);
			const body = await res.json().catch(() => null);
			if (mine !== request) return;
			if (!res.ok) throw new Error(body?.message ?? 'Immich ist gerade nicht erreichbar.');
			items = page === 1 ? body.items : [...items, ...body.items];
			nextPage = body.nextPage;
		} catch (e) {
			if (mine === request) error = (e as Error).message;
		} finally {
			if (mine === request) loading = false;
		}
	}

	async function loadAlbums() {
		if (albums) return;
		try {
			const res = await fetch('/immich/albums');
			albums = res.ok ? await res.json() : [];
		} catch {
			albums = [];
		}
	}

	export function open() {
		scope = 'month';
		favorites = false;
		album = '';
		selected = [];
		items = [];
		nextPage = null;
		dialog.showModal();
		void load(1);
		void loadAlbums();
	}

	function setScope(s: 'month' | 'all') {
		scope = s;
		void load(1);
	}

	const isSelected = (id: string) => selected.some((a) => a.id === id);
	function choose(a: Asset) {
		const pick = { id: a.id, name: a.name, date: a.date };
		if (!multi) {
			onpick([pick]);
			dialog.close();
			return;
		}
		if (isSelected(a.id)) selected = selected.filter((x) => x.id !== a.id);
		else if (selected.length < max) selected = [...selected, pick];
	}
	function apply() {
		onpick(selected);
		dialog.close();
	}
	const visible = $derived(items.filter((a) => !taken.includes(a.id)));
</script>

<dialog bind:this={dialog} aria-labelledby={`${uid}-h`} class="immich-dialog">
	<header class="head">
		<h2 id={`${uid}-h`}>{multi ? `Extras aus Immich (höchstens ${max})` : 'Hauptbild aus Immich'}</h2>
		<button class="btn" type="button" onclick={() => dialog.close()}>Schließen</button>
	</header>

	<div class="filters">
		<div class="seg" role="group" aria-label="Zeitraum">
			<button type="button" class="btn" aria-pressed={scope === 'month'} onclick={() => setScope('month')}>Aufgenommen im {monthName(month)} {year}</button>
			<button type="button" class="btn" aria-pressed={scope === 'all'} onclick={() => setScope('all')}>Alle Bilder</button>
		</div>
		<label class="check"><input type="checkbox" bind:checked={favorites} onchange={() => load(1)} /> Nur Favoriten</label>
		{#if albums?.length}
			<label class="field album">Album
				<select bind:value={album} onchange={() => load(1)}>
					<option value="">Alle Alben</option>
					{#each albums as a (a.id)}<option value={a.id}>{a.name} ({a.count})</option>{/each}
				</select>
			</label>
		{/if}
	</div>
	{#if scope === 'all'}
		<p class="muted small">Neueste zuerst. Das Bild landet im {monthName(month)} {year} – egal, welches Datum es in Immich hat.</p>
	{/if}

	{#if error}<p class="error" role="alert">{error}</p>{/if}

	{#if visible.length}
		<ul class="grid" aria-label="Bilder aus Immich">
			{#each visible as a (a.id)}
				<li>
					<button type="button" class="tile" class:sel={isSelected(a.id)} aria-pressed={multi ? isSelected(a.id) : undefined} onclick={() => choose(a)}>
						<img src={`/immich/thumb/${a.id}`} alt="" loading="lazy" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
						<span class="date">{a.favorite ? '★ ' : ''}{fmt(a.date)}</span>
						<span class="sr-only">{a.name}</span>
					</button>
				</li>
			{/each}
		</ul>
	{:else if !loading && !error}
		<div class="empty">
			{#if scope === 'month'}
				<p>Keine Fotos mit Aufnahmedatum im {monthName(month)} {year}{favorites || album ? ' (mit diesem Filter)' : ''}.</p>
				<p class="muted small">Wurde ein Bild kopiert, kann Immich ein anderes Datum haben.</p>
				<button class="btn" type="button" onclick={() => setScope('all')}>Alle Bilder anzeigen</button>
			{:else}
				<p>Keine Fotos gefunden.</p>
			{/if}
		</div>
	{/if}

	<footer class="foot">
		{#if loading}<p class="muted" role="status">Lädt …</p>{/if}
		{#if nextPage && !loading}<button class="btn" type="button" onclick={() => load(nextPage!)}>Mehr laden</button>{/if}
		{#if multi}
			<button class="btn primary" type="button" disabled={!selected.length} onclick={apply}>
				{selected.length ? `${selected.length} übernehmen` : 'Bilder antippen'}
			</button>
		{/if}
	</footer>
</dialog>

<style>
	.immich-dialog {
		width: min(900px, calc(100vw - 16px));
		max-height: calc(100dvh - 16px);
		padding: 16px;
		border: 0;
		border-radius: 16px;
		background: var(--paper, #fffdf9);
		color: var(--ink);
	}
	.immich-dialog[open] {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.immich-dialog::backdrop {
		background: rgba(20, 16, 12, 0.6);
	}
	.head,
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		flex-wrap: wrap;
	}
	.foot {
		justify-content: flex-end;
	}
	h2 {
		margin: 0;
		font-size: 20px;
	}
	p {
		margin: 0;
	}
	.small {
		font-size: 13px;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
	}
	.seg {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.seg .btn[aria-pressed='true'] {
		background: var(--accent);
		color: var(--on-accent, #fff);
		border-color: var(--accent);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.album select {
		max-width: 240px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
		overflow-y: auto;
		min-height: 120px;
	}
	.tile {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: 100%;
		padding: 4px;
		border: 3px solid transparent;
		border-radius: 10px;
		background: none;
		font: inherit;
		color: inherit;
		cursor: pointer;
	}
	.tile.sel {
		border-color: var(--accent);
	}
	.tile:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	.tile img {
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
		border-radius: 6px;
		background: var(--placeholder);
	}
	.date {
		font-size: 12px;
		color: var(--muted);
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		padding: 16px 0;
	}
</style>
