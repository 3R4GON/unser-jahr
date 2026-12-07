<script lang="ts" module>
	import type { CropRect } from '#lib/frames.ts';
	export type CropItem = {
		/** eindeutig in der Liste (ein Bild kann mehrfach vorkommen, z. B. Deckblatt und Monatsseite) */
		key: string;
		/** Foto-ID */
		id: string;
		heading: string;
		caption: string;
		width: number;
		height: number;
		/** Seitenverhältnis der Fläche, z. B. 1:1 oder 5953:4715 */
		aw: number;
		ah: number;
		crop: CropRect | null;
		/** Cache-Buster für die Vorschau */
		v: number;
	};
</script>

<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import CropEditor from '#lib/components/CropEditor.svelte';
	import { centeredCrop } from '#lib/frames.ts';

	/** Kacheln mit Vorschau wie im Ergebnis; antippen öffnet den Ausschnitt-Editor */
	let {
		groupId,
		year,
		items,
		hint,
		onsaved
	}: { groupId: string; year: number; items: CropItem[]; hint: string; onsaved?: (it: CropItem, crop: CropRect | null) => void } = $props();

	const base = $derived(`/g/${groupId}/${year}/bilderrahmen`);
	const format = (it: CropItem) => `${it.aw}:${it.ah}`;
	const previewUrl = (it: CropItem) => `${base}/vorschau/${it.id}?format=${encodeURIComponent(format(it))}&v=${it.v}`;

	let editing = $state<CropItem | null>(null);
	let rect = $state<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
	let dialog: HTMLDialogElement;
	let opener: HTMLElement | null = null;
	let busy = $state(false);
	let error = $state('');

	function open(it: CropItem, e: Event) {
		opener = e.currentTarget as HTMLElement;
		editing = it;
		error = '';
		rect = it.crop ? { ...it.crop } : centeredCrop(it.width, it.height, it.aw, it.ah);
		dialog.showModal();
	}
	const close = () => dialog.close();
	function closed() {
		editing = null;
		opener?.focus();
	}
	const submitted = (crop: () => CropRect | null) => () => {
		busy = true;
		const it = editing!;
		const value = crop();
		// Kein update(): das Formular gehört zur Bilderrahmen-Seite – SvelteKit würde sonst dorthin wechseln
		return async ({ result }: { result: { type: string; data?: Record<string, unknown> } }) => {
			busy = false;
			if (result.type === 'success') {
				onsaved?.(it, value);
				close();
				await invalidateAll();
			} else error = String(result.data?.error ?? (result.type === 'redirect' ? 'Bitte neu anmelden.' : 'Speichern hat nicht geklappt.'));
		};
	};
</script>

<ul class="grid">
	{#each items as it (it.key)}
		<li>
			<button type="button" class="tile" onclick={(e) => open(it, e)}>
				<img src={previewUrl(it)} alt="" loading="lazy" style:aspect-ratio={`${it.aw} / ${it.ah}`} />
				<span class="meta">
					<strong>{it.heading}</strong>
					<span class="small">{it.caption}</span>
				</span>
				<span class="badge" class:own={!!it.crop}>{it.crop ? 'Eigener Ausschnitt' : 'Automatisch'}</span>
				<span class="sr-only"> – Ausschnitt {it.crop ? 'anpassen' : 'festlegen'}</span>
			</button>
		</li>
	{/each}
</ul>

<dialog bind:this={dialog} onclose={closed} aria-labelledby="crop-h" class="crop-dialog">
	{#if editing}
		<h2 id="crop-h">{editing.heading} · {editing.caption}</h2>
		<p class="muted small">{hint} – Rahmen verschieben oder an den Ecken ziehen.</p>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		<CropEditor
			src={`/api/photos/${editing.id}/large`}
			imgW={editing.width}
			imgH={editing.height}
			aw={editing.aw}
			ah={editing.ah}
			bind:value={rect}
			label={`Ausschnitt für ${editing.heading}`}
		/>
		<div class="actions">
			<form method="POST" action={`${base}?/save`} use:enhance={submitted(() => ({ ...rect }))}>
				<input type="hidden" name="photoId" value={editing.id} />
				<input type="hidden" name="format" value={format(editing)} />
				<input type="hidden" name="x" value={rect.x} />
				<input type="hidden" name="y" value={rect.y} />
				<input type="hidden" name="w" value={rect.w} />
				<input type="hidden" name="h" value={rect.h} />
				<button class="btn primary" type="submit" disabled={busy}>Speichern</button>
			</form>
			<button class="btn" type="button" onclick={() => (rect = centeredCrop(editing!.width, editing!.height, editing!.aw, editing!.ah))}>Mittig, größtmöglich</button>
			{#if editing.crop}
				<form method="POST" action={`${base}?/reset`} use:enhance={submitted(() => null)}>
					<input type="hidden" name="photoId" value={editing.id} />
					<input type="hidden" name="format" value={format(editing)} />
					<button class="btn" type="submit" disabled={busy}>Automatisch verwenden</button>
				</form>
			{/if}
			<button class="btn" type="button" onclick={close}>Abbrechen</button>
		</div>
	{/if}
</dialog>

<style>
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
