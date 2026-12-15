<script lang="ts">
	import { goto, preloadData } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '#lib/Icon.svelte';
	import { monthName } from '#lib/months.ts';
	import MonthOverlay from '#lib/components/MonthOverlay.svelte';
	import YearAgo from '#lib/components/YearAgo.svelte';
	import type { MonthData } from '#lib/server/month.ts';
	let { data } = $props();

	// Nach dem Schließen des Overlays den Fokus auf die Kachel des zuletzt gezeigten Monats setzen
	let overlayWasOpen = false;
	let lastShown: { year: number; month: number } | null = null;
	$effect(() => {
		const m = page.state.month;
		if (m) {
			lastShown = { year: m.year, month: m.month };
			return;
		}
		if (!overlayWasOpen || !lastShown) return;
		overlayWasOpen = false;
		const target = lastShown;
		queueMicrotask(() =>
			document.querySelector<HTMLAnchorElement>(`a.tile[href="/g/${data.group.id}/${target.year}/${target.month}"]`)?.focus()
		);
	});

	/** Desktop: aufgedeckte Monate als Overlay über der Jahresansicht öffnen (Shallow Routing). */
	async function openMonth(e: MouseEvent, t: (typeof data.tiles)[number]) {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // neuer Tab etc.
		if (!(t.state === 'complete' || t.state === 'mine')) return;
		if (!matchMedia('(min-width: 900px)').matches) return;
		e.preventDefault();
		const href = (e.currentTarget as HTMLAnchorElement).href;
		overlayWasOpen = true;
		const r = await preloadData(href);
		// Fehler (z. B. 404) oder Redirect → normale Navigation, die zeigt dann die passende Seite
		if (r.type === 'loaded' && r.status === 200) await goto(href, { shallow: true, reset: false, state: { month: r.data as MonthData } });
		else await goto(href);
	}

	const tilts = [-1.2, 0.8, -0.4, 1.2, -0.8, 0.4, -1.2, 0.8, 0, -0.8, 1.2, -0.4];
	const meta = (t: (typeof data.tiles)[number]) =>
		({
			future: '',
			complete: 'vollständig',
			mine: `${t.uploaded} von ${data.members.length}`,
			waiting: 'wartet auf dich',
			empty: ''
		})[t.state];

	const banner = $derived.by(() => {
		const c = data.current;
		if (!c) return null;
		const name = monthName(c.month);
		if (c.state === 'empty') return { title: `${name} ist noch offen`, text: 'Lade dein Bild für diesen Monat hoch.' };
		if (c.state === 'waiting')
			return { title: `${name} wartet auf dich`, text: `${c.uploaded} ${c.uploaded === 1 ? 'Bild ist' : 'Bilder sind'} schon da. Dein Upload deckt sie auf.` };
		if (c.state === 'mine') return { title: `${name}: dein Bild ist da`, text: 'Die anderen haben noch nicht hochgeladen.' };
		return null;
	});
</script>

<svelte:head><title>{data.year} · {data.group.name}</title></svelte:head>

<div class="page">
	<header class="top">
		<div class="year-switch">
			<a class="btn icon-btn" href={`/g/${data.group.id}/${data.year - 1}`} aria-label="Vorheriges Jahr"><Icon name="left" /></a>
			<h1>{data.year}</h1>
			<a class="btn icon-btn" href={`/g/${data.group.id}/${data.year + 1}`} aria-label="Nächstes Jahr"><Icon name="right" /></a>
		</div>
		<p class="hand group-name">{data.group.name}</p>
		{#if data.tiles.some((t) => t.state === 'complete' || t.state === 'mine')}
			<div class="year-actions">
				<a class="btn" href={`/g/${data.group.id}/${data.year}/rueckblick`}><Icon name="play" size={18} />Rückblick abspielen</a>
				<a class="btn" href={`/g/${data.group.id}/${data.year}/karte`}><Icon name="map" size={18} />Karte</a>
				<a class="btn" href={`/g/${data.group.id}/${data.year}/kalender`}><Icon name="calendar" size={18} />Wandkalender</a>
				<a class="btn" href={`/g/${data.group.id}/${data.year}/bilderrahmen`}><Icon name="image" size={18} />Bilderrahmen</a>
				<a class="btn" href={`/g/${data.group.id}/${data.year}/pdf`} download data-sveltekit-reload><Icon name="download" size={18} />PDF</a>
				<a class="btn" href={`/g/${data.group.id}/${data.year}/export`} download data-sveltekit-reload><Icon name="download" size={18} />ZIP</a>
			</div>
		{/if}
	</header>

	{#if banner && data.current}
		<a class="card banner" href={`/g/${data.group.id}/${data.year}/${data.current.month}`}>
			<span class="dot" aria-hidden="true"><Icon name="plus" size={18} /></span>
			<span class="banner-text">
				<strong>{banner.title}</strong>
				<span class="muted">{banner.text}</span>
			</span>
			<Icon name="right" size={18} />
		</a>
	{/if}

	{#if data.favorites}
		{@const f = data.favorites}
		<a class="card banner fav" href={`/g/${data.group.id}/${data.year}/lieblingsbild`}>
			<span class="dot" aria-hidden="true"><Icon name="heart" size={18} /></span>
			<span class="banner-text">
				<strong>Lieblingsbild {data.year}</strong>
				<span class="muted">
					{#if !f.mine}
						{f.chosen.length ? `${f.chosen.join(', ')} ${f.chosen.length === 1 ? 'hat' : 'haben'} schon gewählt – jetzt du!` : 'Welches Bild war dein schönstes des Jahres?'}
					{:else if f.waitingFor.length}
						Deine Wahl steht. {f.waitingFor.join(', ')} {f.waitingFor.length === 1 ? 'wählt' : 'wählen'} noch.
					{:else}
						Alle haben gewählt – schaut sie euch an.
					{/if}
				</span>
			</span>
			{#if f.photos.length}
				<span class="fav-thumbs" aria-hidden="true">
					{#each f.photos.slice(0, 4) as id (id)}<img src={`/api/photos/${id}/thumb`} alt="" />{/each}
				</span>
			{/if}
			<Icon name="right" size={18} />
		</a>
	{/if}

	{#if data.yearAgo}
		<YearAgo groupId={data.group.id} ago={data.yearAgo} />
	{/if}

	<ol class="grid">
		{#each data.tiles as t (t.month)}
			<li style:--tilt={`${tilts[t.month - 1]}deg`}>
				{#snippet body()}
					<div class="frame n{Math.min(t.images.length, 4)}" class:empty={t.images.length === 0}>
						{#if t.state === 'empty'}
							<span class="empty-label"><Icon name="plus" />Nachtragen</span>
						{:else if t.images.length > 0}
							{#if t.state === 'waiting'}
								<span class="slot-me"><Icon name="plus" /><span>Du</span></span>
							{/if}
							{#each t.images as img (img.photoId)}
								<img
									src={`/api/photos/${img.photoId}/${img.variant}`}
									alt=""
									loading="lazy"
									class:blurred={img.variant === 'blur'}
								/>
							{/each}
						{/if}
					</div>
					<div class="caption-row">
						<span class="caption">{monthName(t.month)}</span>
						<span class="meta">{meta(t)}</span>
					</div>
				{/snippet}
				{#if t.state === 'future'}
					<div class="polaroid tile future">{@render body()}</div>
				{:else}
					<a
						class="polaroid tile"
						href={`/g/${data.group.id}/${data.year}/${t.month}`}
						onclick={(e) => openMonth(e, t)}>{@render body()}</a
					>
				{/if}
			</li>
		{/each}
	</ol>
</div>

{#if page.state.month}
	<MonthOverlay data={page.state.month} />
{/if}

<style>
	.page {
		max-width: 1180px;
		margin: 0 auto;
		padding: 28px 20px 40px;
		display: flex;
		flex-direction: column;
		gap: 22px;
	}
	.top {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
	}
	.year-switch {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	h1 {
		font-size: 44px;
		letter-spacing: -1px;
		margin: 0 8px;
	}
	.year-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
		margin-top: 10px;
	}
	.group-name {
		margin: 0;
		font-size: 24px;
		color: var(--muted);
	}
	.banner {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 14px 16px;
		text-decoration: none;
	}
	.dot {
		width: 36px;
		height: 36px;
		border-radius: 50%;
		background: var(--accent);
		color: var(--on-accent);
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
	}
	.banner-text {
		flex: 1;
		display: flex;
		flex-direction: column;
		font-size: 14px;
	}
	.banner-text strong {
		font-size: 16px;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 16px 12px;
	}
	.tile {
		transform: rotate(var(--tilt));
		transition: transform 0.15s ease;
		padding: 6px 6px 4px;
	}
	a.tile:hover {
		transform: rotate(0deg) scale(1.02);
	}
	.tile.future .frame {
		opacity: 0.55;
	}
	.tile.future .caption {
		color: var(--muted);
	}
	.frame {
		position: relative;
		aspect-ratio: 1 / 1;
		background: var(--placeholder);
		display: grid;
		gap: 2px;
		overflow: hidden;
	}
	.frame.n2 {
		grid-template-columns: 1fr 1fr;
	}
	.frame.n3,
	.frame.n4 {
		grid-template-columns: 1fr 1fr;
		grid-template-rows: 1fr 1fr;
	}
	.frame img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
		min-height: 0;
	}
	.frame img.blurred {
		filter: blur(6px);
		transform: scale(1.15);
	}
	.frame.empty {
		background: transparent;
		border: 1.5px dashed var(--line-strong);
		align-items: center;
		justify-content: center;
	}
	.empty-label {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		font-size: 12px;
		font-weight: 700;
		color: var(--muted);
	}
	a.tile:hover .empty-label {
		color: var(--accent-text);
	}
	.slot-me {
		position: absolute;
		inset: auto 6px 6px auto;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 4px 8px;
		border-radius: 12px;
		background: var(--paper);
		color: var(--ink);
		font-size: 12px;
		font-weight: 700;
	}
	.caption-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 4px;
		padding: 6px 2px 2px;
	}
	.caption {
		font-family: var(--hand);
		font-size: 20px;
		line-height: 1;
	}
	.meta {
		font-size: 12px;
		color: var(--muted);
	}
	/* Auf schmalen Bildschirmen nur für Screenreader */
	@media (max-width: 699px) {
		.meta {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip: rect(0, 0, 0, 0);
			white-space: nowrap;
		}
	}

	@media (min-width: 700px) {
		.grid {
			grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
			gap: 32px 28px;
		}
		.tile {
			padding: 10px 10px 8px;
		}
		.caption {
			font-size: 26px;
		}
		h1 {
			font-size: 56px;
		}
	}
	.fav-thumbs {
		display: flex;
	}
	.fav-thumbs img {
		width: 40px;
		height: 40px;
		object-fit: cover;
		border: 2px solid var(--paper, #fff);
		border-radius: 6px;
		margin-left: -10px;
	}
</style>
