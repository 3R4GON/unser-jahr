<script lang="ts">
	import SubpageHeader from '#lib/components/SubpageHeader.svelte';
	import { goto } from '$app/navigation';
	import CropGrid from '#lib/components/CropGrid.svelte';
	import { monthName } from '#lib/months.ts';

	let { data, form } = $props();

	const items = $derived(
		data.items.map((it) => ({
			key: it.id,
			id: it.id,
			heading: monthName(it.month),
			caption: `${it.person}${it.main ? '' : ' · Extra'}`,
			width: it.width,
			height: it.height,
			aw: data.frame.w,
			ah: data.frame.h,
			crop: it.crop,
			v: it.v
		}))
	);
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
		<CropGrid groupId={data.group.id} year={data.year} {items} hint={data.frame.label} />
	{:else}
		<p class="card muted">Noch keine aufgedeckten Bilder in {data.year}.</p>
	{/if}
	{#if data.hidden}
		<p class="muted small">{data.hidden} {data.hidden === 1 ? 'Monat ist' : 'Monate sind'} noch verdeckt – lade dort zuerst dein Bild hoch.</p>
	{/if}
	<p class="muted small">Die Ausschnitte gelten für dich (dein Home-Assistant-Token) und pro Display-Format. Einstellungen in der Integration: Anpassung „Zuschneiden“, Größe passend zum Display.</p>
</div>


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
</style>
