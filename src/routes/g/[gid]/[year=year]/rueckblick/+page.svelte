<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Icon from '#lib/Icon.svelte';
	import { monthName, possessive } from '#lib/months.ts';

	let { data } = $props();
	const r = $derived(data.review);

	type Slide = { kind: 'intro' } | { kind: 'month'; index: number } | { kind: 'favorites' } | { kind: 'outro' };
	const slides = $derived<Slide[]>([
		{ kind: 'intro' },
		...r.months.map((_, index) => ({ kind: 'month' as const, index })),
		...(r.favorites.length ? [{ kind: 'favorites' as const }] : []),
		{ kind: 'outro' }
	]);

	const DURATION = { intro: 4000, month: 7000, favorites: 8000, outro: 0 };
	let current = $state(0);
	let playing = $state(true);
	let held = $state(false);
	let progress = $state(0); // 0..1 des aktuellen Slides
	let announce = $state('');

	const slide = $derived(slides[current]);
	const yearHref = $derived(`/g/${r.group.id}/${r.year}`);
	const pdfHref = $derived(`/g/${r.group.id}/${r.year}/pdf`);

	function labelFor(s: Slide) {
		if (s.kind === 'intro') return `Unser Jahr ${r.year}`;
		if (s.kind === 'outro') return 'Ende des Rückblicks';
		if (s.kind === 'favorites') return 'Eure Lieblingsbilder';
		return `${monthName(r.months[s.index].month)}, ${s.index + 1} von ${r.months.length}`;
	}

	function show(i: number, manual = true) {
		current = Math.max(0, Math.min(slides.length - 1, i));
		progress = 0;
		started = performance.now();
		// Screenreader nur bei manuellem Blättern informieren, sonst wäre Autoplay sehr gesprächig
		if (manual) announce = labelFor(slides[current]);
		preload(current + 1);
	}
	const next = (manual = true) => show(current + 1, manual);
	const prev = () => show(current - 1);
	const close = () => goto(yearHref);

	function preload(i: number) {
		const s = slides[i];
		if (s?.kind === 'favorites') for (const f of r.favorites) new Image().src = `/api/photos/${f.photoId}/large`;
		if (s?.kind !== 'month') return;
		for (const p of r.months[s.index].people) if (p.main) new Image().src = `/api/photos/${p.main.id}/large`;
	}

	// ---------- Autoplay ----------
	let started = 0;
	onMount(() => {
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) playing = false;
		preload(1);
		started = performance.now();
		let raf = 0;
		const tick = (t: number) => {
			const d = DURATION[slide.kind];
			if (playing && !held && !document.hidden && d) {
				progress = Math.min(1, (t - started) / d);
				if (progress >= 1) next(false);
			} else {
				// beim Pausieren den Fortschritt festhalten
				started = t - progress * (d || 1);
			}
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		const t = e.target as HTMLElement;
		if (e.key === 'ArrowRight') next();
		else if (e.key === 'ArrowLeft') prev();
		else if (e.key === 'Escape') close();
		else if ((e.key === ' ' || e.key === 'k') && !t.closest('button, a')) playing = !playing;
		else return;
		e.preventDefault();
	}

	// Tippen links/rechts, Gedrückthalten pausiert (wie bei Stories gewohnt)
	let downAt = 0;
	let downX = 0;
	function onpointerdown(e: PointerEvent) {
		if ((e.target as HTMLElement).closest('button, a')) return;
		downAt = performance.now();
		downX = e.clientX;
		held = true;
	}
	function onpointerup(e: PointerEvent) {
		if (!held) return;
		held = false;
		const dx = e.clientX - downX;
		if (Math.abs(dx) > 50) return dx < 0 ? next() : prev();
		if (performance.now() - downAt > 400) return; // war ein Halten zum Pausieren
		const w = (e.currentTarget as HTMLElement).clientWidth;
		if (e.clientX < w * 0.3) prev();
		else next();
	}

	const tilt = (i: number) => [-4, 3, -2, 4][i % 4];
	const fmt = (d: Date | null) => (d ? new Date(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' }) : '');
</script>

<svelte:head><title>Rückblick {r.year} · {r.group.name}</title></svelte:head>
<svelte:window {onkeydown} />

<div class="story" role="region" aria-roledescription="Diashow" aria-label={`Rückblick ${r.year}, ${r.group.name}`}>
	<div class="bars" aria-hidden="true">
		{#each slides as _, i (i)}
			<span class="bar"><span class="fill" style:transform={`scaleX(${i < current ? 1 : i === current ? progress : 0})`}></span></span>
		{/each}
	</div>

	<div class="top">
		<span class="where">{r.group.name} · {r.year}</span>
		<button class="ctl" type="button" onclick={() => (playing = !playing)} aria-label={playing ? 'Pausieren' : 'Abspielen'} aria-pressed={!playing}>
			<Icon name={playing ? 'pause' : 'play'} size={20} />
		</button>
		<a class="ctl" href={yearHref} aria-label="Rückblick schließen"><Icon name="close" size={22} /></a>
	</div>

	<p class="sr-only" aria-live="polite">{announce}</p>

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="stage" {onpointerdown} {onpointerup} onpointercancel={() => (held = false)} onpointerleave={() => (held = false)}>
		{#key current}
			<div class="slide">
				{#if slide.kind === 'intro'}
					<div class="center">
						<p class="hand kicker">Unser Jahr</p>
						<h1 class="year">{r.year}</h1>
						<p class="hand names">{r.members.map((m) => m.name).join(' & ')}</p>
						{#if r.months.length}
							<p class="stats">{r.stats.months} {r.stats.months === 1 ? 'Monat' : 'Monate'} · {r.stats.photos} {r.stats.photos === 1 ? 'Bild' : 'Bilder'}</p>
						{:else}
							<p class="stats">Noch nichts aufgedeckt – lade zuerst deine Monatsbilder hoch.</p>
						{/if}
					</div>
				{:else if slide.kind === 'month'}
					{@const m = r.months[slide.index]}
					<h2 class="hand month">{monthName(m.month)}</h2>
					{#if m.prompt}<p class="prompt">{m.prompt}</p>{/if}
					<div class="photos n{Math.min(m.people.length, 4)}">
						{#each m.people as p, i (p.entryId)}
							<figure class="polaroid" style:--tilt={`${tilt(i)}deg`}>
								{#if p.main}
									<img src={`/api/photos/${p.main.id}/large`} alt={p.title || `Bild von ${p.name}`} draggable="false" />
								{/if}
								<figcaption>
									<span class="hand cap">{p.title || p.name}</span>
									<span class="who">{p.name}{#if p.main?.takenAt}{' · '}{fmt(p.main.takenAt)}{/if}{#if p.extras.length}{' · '}+{p.extras.length} Extra{p.extras.length > 1 ? 's' : ''}{/if}</span>
								</figcaption>
							</figure>
						{/each}
					</div>
					<div class="notes">
						{#each m.people.filter((p) => p.note) as p (p.entryId)}
							<p class="hand note">„{p.note}“ <span class="by">– {p.name}</span></p>
						{/each}
						{#each m.people as p (p.entryId)}
							{#if p.reactions.length}
								<p class="reacts"><span aria-hidden="true">{p.reactions.map((x) => x.emoji).join(' ')}</span><span class="sr-only">Reaktionen: {p.reactions.map((x) => x.name).join(', ')}</span> <span class="by">für {p.name === 'Du' ? 'dich' : p.name}</span></p>
							{/if}
						{/each}
						{#if m.missing.length}<p class="missing">Ohne Bild: {m.missing.join(', ')}</p>{/if}
					</div>
				{:else if slide.kind === 'favorites'}
					<h2 class="hand month">{r.favorites.length === 1 ? 'Dein Lieblingsbild' : 'Eure Lieblingsbilder'}</h2>
					<div class="photos n{Math.min(r.favorites.length, 4)}">
						{#each r.favorites as f, i (f.name)}
							<figure class="polaroid" style:--tilt={`${tilt(i)}deg`}>
								<img src={`/api/photos/${f.photoId}/large`} alt={f.title || `Lieblingsbild von ${f.name}`} draggable="false" />
								<figcaption>
									<span class="hand cap">{f.isMe ? 'Deine Wahl' : `${possessive(f.name)} Wahl`}</span>
									<span class="who">{monthName(f.month)}{f.title ? ` · ${f.title}` : ''}</span>
								</figcaption>
							</figure>
						{/each}
					</div>
				{:else}
					<div class="center">
						<p class="hand kicker">Das war</p>
						<h1 class="year">{r.year}</h1>
						{#if r.months.length}
							<p class="stats">{r.stats.complete} von {r.stats.months} Monaten mit Bildern von allen</p>
						{/if}
						{#if r.hiddenMonths}
							<p class="hint">{r.hiddenMonths} {r.hiddenMonths === 1 ? 'Monat fehlt' : 'Monate fehlen'} hier, weil dein Bild noch fehlt.</p>
						{/if}
						<div class="actions">
							{#if r.months.length}<a class="btn light primary-light" href={pdfHref} download data-sveltekit-reload><Icon name="download" size={18} />Als PDF herunterladen</a>{/if}
							<button class="btn light" type="button" onclick={() => show(0)}><Icon name="history" size={18} />Nochmal ansehen</button>
							<a class="btn light" href={yearHref}><Icon name="grid" size={18} />Zur Jahresübersicht</a>
						</div>
					</div>
				{/if}
			</div>
		{/key}
	</div>

	<div class="bottom">
		<button class="ctl big" type="button" onclick={prev} disabled={current === 0} aria-label="Zurück"><Icon name="left" size={24} /></button>
		<span class="pos" aria-hidden="true">{current + 1} / {slides.length}</span>
		<button class="ctl big" type="button" onclick={() => next()} disabled={current === slides.length - 1} aria-label="Weiter"><Icon name="right" size={24} /></button>
	</div>
</div>

<style>
	.story {
		position: fixed;
		inset: 0;
		z-index: 50;
		background: #1c1915;
		color: #f3eee5;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		--accent-text: #f3eee5;
	}
	.bars {
		display: flex;
		gap: 4px;
		padding: calc(10px + env(safe-area-inset-top)) 14px 0;
	}
	.bar {
		flex: 1;
		height: 3px;
		border-radius: 2px;
		background: #4a443c;
		overflow: hidden;
	}
	.fill {
		display: block;
		height: 100%;
		background: #f3eee5;
		transform-origin: left;
	}
	.top,
	.bottom {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 10px 0 18px;
	}
	.bottom {
		justify-content: center;
		padding: 0 10px calc(14px + env(safe-area-inset-bottom));
		gap: 20px;
	}
	.where {
		flex: 1;
		font-size: 14px;
		color: #c9c0b4;
	}
	.pos {
		font-size: 13px;
		color: #c9c0b4;
		min-width: 48px;
		text-align: center;
	}
	.ctl {
		width: 44px;
		height: 44px;
		border-radius: 22px;
		border: 0;
		background: transparent;
		color: #f3eee5;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}
	.ctl.big {
		width: 52px;
		height: 52px;
		border: 1px solid #4a443c;
	}
	.ctl:disabled {
		opacity: 0.3;
		cursor: default;
	}
	.ctl:hover:not(:disabled) {
		background: rgba(243, 238, 229, 0.1);
	}
	.stage {
		flex: 1;
		min-height: 0;
		position: relative;
		user-select: none;
		touch-action: pan-y;
	}
	.slide {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		padding: 12px 20px;
		overflow-y: auto;
		animation: fade 0.5s ease;
	}
	@keyframes fade {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}
	.center {
		margin: auto;
		text-align: center;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		max-width: 520px;
	}
	.kicker {
		margin: 0;
		font-size: 34px;
		color: #e0d6c8;
	}
	.year {
		font-size: clamp(72px, 22vw, 160px);
		letter-spacing: -3px;
		line-height: 0.95;
	}
	.names {
		margin: 0;
		font-size: 30px;
	}
	.stats,
	.hint {
		margin: 8px 0 0;
		color: #c9c0b4;
		font-size: 15px;
	}
	.month {
		margin: 4px 0 0;
		font-size: clamp(48px, 12vw, 80px);
		font-weight: 700;
		line-height: 1;
	}
	.prompt {
		margin: 4px 0 0;
		font-size: 15px;
		opacity: 0.8;
		text-align: center;
		max-width: 36ch;
	}
	.photos {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 18px 12px;
		width: 100%;
		max-width: 980px;
	}
	.polaroid {
		margin: 0;
		background: #fffdf9;
		color: #26221d;
		padding: 9px 9px 8px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
		transform: rotate(var(--tilt));
		flex: 0 1 300px;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.n1 .polaroid {
		flex-basis: 380px;
	}
	.n3 .polaroid,
	.n4 .polaroid {
		flex-basis: 220px;
	}
	/* Handy: mehrere Bilder nebeneinander statt untereinander */
	@media (max-width: 600px) {
		.n2 .polaroid,
		.n3 .polaroid,
		.n4 .polaroid {
			flex-basis: calc(50% - 8px);
			padding: 6px 6px 5px;
		}
		.n2 .polaroid img,
		.n3 .polaroid img,
		.n4 .polaroid img {
			max-height: 34dvh;
		}
		.n2 .cap,
		.n3 .cap,
		.n4 .cap {
			font-size: 18px;
		}
	}
	.polaroid img {
		width: 100%;
		aspect-ratio: 4 / 5;
		max-height: 52dvh;
		object-fit: cover;
		display: block;
		background: #8e9dae;
	}
	figcaption {
		display: flex;
		flex-direction: column;
		padding: 6px 2px 0;
	}
	.cap {
		font-size: 24px;
		line-height: 1.1;
		overflow-wrap: anywhere;
	}
	.who {
		font-size: 12px;
		color: #5e554c;
	}
	.notes {
		max-width: 640px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		text-align: center;
	}
	.note {
		margin: 0;
		font-size: 24px;
		line-height: 1.25;
		color: #f3eee5;
		overflow-wrap: anywhere;
	}
	.by {
		font-family: var(--sans);
		font-size: 13px;
		color: #c9c0b4;
	}
	.reacts,
	.missing {
		margin: 0;
		font-size: 18px;
	}
	.missing {
		font-size: 13px;
		color: #c9c0b4;
	}
	.actions {
		margin-top: 22px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		width: 100%;
		max-width: 320px;
	}
	.btn.light {
		color: #f3eee5;
		border-color: #6a6157;
	}
	.btn.light:hover {
		background: rgba(243, 238, 229, 0.1);
	}
	.primary-light {
		background: #f3eee5;
		color: #1c1915 !important;
		border-color: #f3eee5 !important;
	}
	.primary-light:hover {
		background: #fffdf9 !important;
	}
	.story :global(:focus-visible) {
		outline-color: #f3eee5;
	}
	@media (prefers-reduced-motion: reduce) {
		.slide {
			animation: none;
		}
	}
</style>
