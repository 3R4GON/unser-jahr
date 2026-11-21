<script lang="ts">
	import { onMount } from 'svelte';
	import { goto, preloadData, refreshAll } from '$app/navigation';
	import Icon from '#lib/Icon.svelte';
	import { monthName } from '#lib/months.ts';
	import { monthImages } from '#lib/lightbox.ts';
	import MonthEntries from './MonthEntries.svelte';
	import Lightbox from './Lightbox.svelte';
	import YearAgo from './YearAgo.svelte';
	import type { MonthData } from '#lib/server/month.ts';

	let { data }: { data: MonthData } = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let busy = $state(false);
	let lbOpen = $state(false);
	let lbIndex = $state(0);
	const images = $derived(monthImages(data.people));
	const href = (p: { year: number; month: number }) => `/g/${data.group.id}/${p.year}/${p.month}`;
	const counts = $derived({
		uploaded: data.people.filter((p) => p.status !== 'missing').length,
		total: data.people.length,
		extras: data.people.reduce((n, p) => n + (p.entry?.extras.length ?? 0), 0)
	});

	// Beim Monatswechsel im Overlay nach oben scrollen
	$effect(() => {
		void data.month;
		if (dialog) dialog.scrollTop = 0;
	});

	onMount(() => {
		dialog?.showModal();
		return () => dialog?.close();
	});

	function close() {
		// Overlay ist ein History-Eintrag – zurück schließt es und stellt die Jahres-URL wieder her
		history.back();
	}

	/** Nachbarmonat im Overlay zeigen, wenn er aufgedeckt ist – sonst normale Seite (dort kann man hochladen). */
	async function show(target: { year: number; month: number } | null) {
		if (!target || busy) return;
		busy = true;
		try {
			const url = href(target);
			const r = await preloadData(url);
			if (r.type === 'loaded' && r.status === 200 && (r.data as MonthData).hasMine) {
				lbOpen = false;
				await goto(url, { shallow: true, replace: true, reset: false, state: { month: r.data as MonthData } });
			} else {
				// nicht aufgedeckt, Fehler oder Redirect → normale Seite (zeigt Upload bzw. Fehlerseite)
				await goto(url);
			}
		} finally {
			busy = false;
		}
	}

	/** Nach Reaktion/Kommentar: Monatsdaten frisch laden und den Overlay-Zustand ersetzen */
	async function reload() {
		const url = href(data);
		// refreshAll lässt page.state (das Overlay) bestehen und lädt die Jahresansicht neu
		await refreshAll();
		const r = await preloadData(url);
		if (r.type === 'loaded' && r.status === 200) {
			await goto(url, { shallow: true, replace: true, reset: false, state: { month: r.data as MonthData } });
		} else {
			// z. B. Eintrag inzwischen entfernt → echte Seite laden statt veraltete Daten zu zeigen
			await goto(url);
		}
	}

	function openImage(id: string) {
		const i = images.findIndex((x) => x.id === id);
		if (i < 0) return;
		lbIndex = i;
		lbOpen = true;
	}

	function onkeydown(e: KeyboardEvent) {
		if ((e.target as HTMLElement).closest('input, textarea, select')) return;
		if (e.key === 'ArrowLeft') show(data.prev);
		else if (e.key === 'ArrowRight') show(data.next);
		else return;
		e.preventDefault();
	}
	function oncancel(e: Event) {
		e.preventDefault(); // Esc: selbst schließen, damit die URL stimmt
		close();
	}
	function onclick(e: MouseEvent) {
		if (e.target === dialog) close();
	}
</script>

<dialog
	bind:this={dialog}
	class="overlay"
	aria-labelledby="overlay-title"
	onkeydown={onkeydown}
	oncancel={oncancel}
	onclick={onclick}
>
	<div class="row">
		<button class="side btn icon-btn" type="button" onclick={() => show(data.prev)} disabled={busy} aria-label={`Vorheriger Monat: ${monthName(data.prev.month)}`}>
			<Icon name="left" size={24} />
		</button>

		<section class="sheet" aria-busy={busy}>
			<header>
				<div class="title">
					<h2 id="overlay-title">{monthName(data.month)} {data.year}</h2>
					<span class="muted">{counts.uploaded} von {counts.total} hochgeladen{counts.extras ? ` · ${counts.extras} Extras` : ''}</span>
				</div>
				<a class="btn" href={href(data)} data-sveltekit-replacestate>Seite öffnen</a>
				<button class="btn icon-btn" type="button" onclick={close} aria-label="Schließen"><Icon name="close" /></button>
			</header>

			<MonthEntries people={data.people} onopen={openImage} onchanged={reload} />
			{#if data.yearAgo}
				<YearAgo groupId={data.group.id} ago={data.yearAgo} />
			{/if}

			<p class="hint muted">Pfeiltasten ← → wechseln den Monat · Esc schließt</p>
		</section>

		<button class="side btn icon-btn" type="button" onclick={() => show(data.next)} disabled={busy || !data.next} aria-label={data.next ? `Nächster Monat: ${monthName(data.next.month)}` : 'Kein weiterer Monat'}>
			<Icon name="right" size={24} />
		</button>
	</div>

	<Lightbox
		images={images}
		bind:index={lbIndex}
		bind:open={lbOpen}
	/>
</dialog>

<style>
	.overlay {
		width: 100vw;
		height: 100dvh;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		overflow-y: auto;
	}
	.overlay::backdrop {
		background: rgba(28, 25, 21, 0.72);
	}
	.row {
		min-height: 100%;
		box-sizing: border-box;
		padding: 40px 24px;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 20px;
		pointer-events: none;
	}
	.row > * {
		pointer-events: auto;
	}
	.side {
		width: 56px;
		height: 56px;
		border-radius: 28px;
		flex-shrink: 0;
		color: #f3eee5;
		border-color: rgba(243, 238, 229, 0.3);
		background: rgba(255, 253, 249, 0.12);
	}
	.side:disabled {
		opacity: 0.3;
	}
	.sheet {
		flex: 1 1 auto;
		max-width: 1040px;
		min-width: 0;
		background: var(--bg);
		border-radius: 20px;
		box-shadow: 0 24px 60px rgba(0, 0, 0, 0.4);
		padding: 28px 36px 24px;
		display: flex;
		flex-direction: column;
		gap: 28px;
	}
	.sheet[aria-busy="true"] {
		opacity: 0.7;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}
	.title {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	h2 {
		font-size: 32px;
		letter-spacing: -0.5px;
	}
	.hint {
		margin: 0;
		text-align: center;
		font-size: 12px;
	}
</style>
