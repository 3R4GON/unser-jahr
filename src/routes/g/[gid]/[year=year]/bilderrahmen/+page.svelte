<script lang="ts">
	import SubpageHeader from '#lib/components/SubpageHeader.svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import CropEditor from '#lib/components/CropEditor.svelte';
	import { monthName } from '#lib/months.ts';
	import { centeredCrop, type CropRect } from '#lib/frames.ts';

	let { data, form } = $props();

	type Item = (typeof data.items)[number];
	let editing = $state<Item | null>(null);
	let rect = $state<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
	let dialog: HTMLDialogElement;
	let opener: HTMLElement | null = null;
	let busy = $state(false);

	const previewUrl = (it: Item) => `/g/${data.group.id}/${data.year}/bilderrahmen/vorschau/${it.id}?format=${encodeURIComponent(data.frame.key)}&v=${it.v}`;

	function open(it: Item, e: Event) {
		opener = e.currentTarget as HTMLElement;
		editing = it;
		rect = it.crop ? { ...it.crop } : centeredCrop(it.width, it.height, data.frame.w, data.frame.h);
		dialog.showModal();
	}
	function close() {
		dialog.close();
	}
	function closed() {
		editing = null;
		opener?.focus();
	}
	const submitted = () => {
		busy = true;
		return async ({ update, result }: { update: (o?: { reset?: boolean }) => Promise<void>; result: { type: string } }) => {
			await update({ reset: false });
			busy = false;
			if (result.type === 'success') close();
		};
	};
</script>

<svelte:head><title>Bilderrahmen · {data.group.name}</title></svelte:head>

<div class="page">
	<SubpageHeader back={`/g/${data.group.id}/${data.year}`} backLabel={`Zurück zu ${data.year}`} title="Bilderrahmen">
		<p class="muted">So zeigen Home Assistant und Tessera eure Bilder. Lege fest, welcher Teil zu sehen ist – sonst wählt Unser Jahr den Ausschnitt automatisch.</p>
	</SubpageHeader>

	<label class="field format">
		Display
		<select
			value={data.frame.key}
			onchange={(e) => goto(`?format=${encodeURIComponent(e.currentTarget.value)}`, { replace: true, reset: false })}
		>
			{#each data.frames as f (f.key)}
				<option value={f.key}>{f.label}</option>
			{/each}
		</select>
	</label>

	{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}

	{#if data.items.length}
		<ul class="grid">
			{#each data.items as it (it.id)}
				<li>
					<button type="button" class="tile" onclick={(e) => open(it, e)}>
						<img src={previewUrl(it)} alt="" loading="lazy" style:aspect-ratio={`${data.frame.w} / ${data.frame.h}`} />
						<span class="meta">
							<strong>{monthName(it.month)}</strong>
							<span class="small">{it.person}{it.main ? '' : ' · Extra'}</span>
							{#if it.title}<span class="sr-only">, {it.title}</span>{/if}
						</span>
						<span class="badge" class:own={!!it.crop}>{it.crop ? 'Eigener Ausschnitt' : 'Automatisch'}</span>
						<span class="sr-only"> – Ausschnitt {it.crop ? 'anpassen' : 'festlegen'}</span>
					</button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="card muted">Noch keine aufgedeckten Bilder in {data.year}.</p>
	{/if}
	{#if data.hidden}
		<p class="muted small">{data.hidden} {data.hidden === 1 ? 'Monat ist' : 'Monate sind'} noch verdeckt – lade dort zuerst dein Bild hoch.</p>
	{/if}
	<p class="muted small">Die Ausschnitte gelten für dich (dein Home-Assistant-Token) und pro Display-Format. Einstellungen in der Integration: Anpassung „Zuschneiden“, Größe passend zum Display.</p>
</div>

<dialog bind:this={dialog} onclose={closed} aria-labelledby="crop-h" class="crop-dialog">
	{#if editing}
		<h2 id="crop-h">{monthName(editing.month)} · {editing.person}</h2>
		<p class="muted small">{data.frame.label} – Rahmen verschieben oder an den Ecken ziehen.</p>
		<CropEditor
			src={`/api/photos/${editing.id}/large`}
			imgW={editing.width}
			imgH={editing.height}
			aw={data.frame.w}
			ah={data.frame.h}
			bind:value={rect}
			label={`Ausschnitt für ${monthName(editing.month)}`}
		/>
		<div class="actions">
			<form method="POST" action="?/save" use:enhance={submitted}>
				<input type="hidden" name="photoId" value={editing.id} />
				<input type="hidden" name="format" value={data.frame.key} />
				<input type="hidden" name="x" value={rect.x} />
				<input type="hidden" name="y" value={rect.y} />
				<input type="hidden" name="w" value={rect.w} />
				<input type="hidden" name="h" value={rect.h} />
				<button class="btn primary" type="submit" disabled={busy}>Speichern</button>
			</form>
			<button class="btn" type="button" onclick={() => (rect = centeredCrop(editing!.width, editing!.height, data.frame.w, data.frame.h))}>Mittig, größtmöglich</button>
			{#if editing.crop}
				<form method="POST" action="?/reset" use:enhance={submitted}>
					<input type="hidden" name="photoId" value={editing.id} />
					<input type="hidden" name="format" value={data.frame.key} />
					<button class="btn" type="submit" disabled={busy}>Automatisch verwenden</button>
				</form>
			{/if}
			<button class="btn" type="button" onclick={close}>Abbrechen</button>
		</div>
	{/if}
</dialog>

<style>
	.page {
		max-width: 1000px;
		margin: 0 auto;
		padding: 16px 16px 96px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.format {
		max-width: 320px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.tile {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 100%;
		padding: 8px;
		border: 0;
		border-radius: 12px;
		background: var(--paper, #fffdf9);
		box-shadow: var(--shadow, 0 1px 3px rgba(0, 0, 0, 0.1));
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}
	.tile:focus-visible {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	.tile img {
		width: 100%;
		object-fit: cover;
		border-radius: 6px;
		background: #222;
	}
	.meta {
		display: flex;
		justify-content: space-between;
		gap: 6px;
		flex-wrap: wrap;
	}
	.badge {
		font-size: 12px;
		color: var(--muted);
	}
	.badge.own {
		color: var(--accent-text);
		font-weight: 700;
	}
	.crop-dialog {
		width: min(720px, calc(100vw - 16px));
		max-height: calc(100dvh - 16px);
		padding: 16px;
		border: 0;
		border-radius: 16px;
		background: var(--paper, #fffdf9);
		color: var(--ink);
	}
	.crop-dialog::backdrop {
		background: rgba(20, 16, 12, 0.6);
	}
	.crop-dialog h2 {
		margin: 0;
		font-size: 20px;
	}
	.crop-dialog p {
		margin: 4px 0 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		justify-content: flex-end;
	}
	.actions form {
		display: contents;
	}
</style>
