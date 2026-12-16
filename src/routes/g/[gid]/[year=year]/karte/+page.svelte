<script lang="ts">
	import SubpageHeader from '#lib/components/SubpageHeader.svelte';
	import Icon from '#lib/Icon.svelte';
	import YearMap from '#lib/components/YearMap.svelte';
	import { enhance } from '$app/forms';
	let { data, form } = $props();
	let busy = $state(false);
	const s = $derived(data.stats);
	const people = $derived(data.people.filter((p) => data.places.some((x) => x.userId === p.id)));
</script>

<svelte:head><title>Unsere Orte {data.year} · {data.group.name}</title></svelte:head>

<div class="page">
	<SubpageHeader back={`/g/${data.group.id}/${data.year}`} backLabel={`Zurück zu ${data.year}`} title={`Unsere Orte ${data.year}`}>
		<p class="hand group-name">{data.group.name}</p>
	</SubpageHeader>

	<nav class="year-switch" aria-label="Jahr wechseln">
		<a class="btn icon-btn" href={`/g/${data.group.id}/${data.year - 1}/karte`} aria-label={`Karte ${data.year - 1}`}><Icon name="left" /></a>
		<span class="year">{data.year}</span>
		<a class="btn icon-btn" href={`/g/${data.group.id}/${data.year + 1}/karte`} aria-label={`Karte ${data.year + 1}`}><Icon name="right" /></a>
	</nav>

	{#if data.places.length}
		<ul class="stats" aria-label="Kennzahlen">
			<li><strong>{s.places}</strong> {s.places === 1 ? 'Ort' : 'Orte'}</li>
			<li><strong>{s.months}</strong> {s.months === 1 ? 'Monat' : 'Monate'} mit Ort</li>
			{#if s.farthestKm > 0}<li><strong>{s.farthestKm.toLocaleString('de-DE')} km</strong> weitester Abstand</li>{/if}
		</ul>
		{#if people.length > 1}
			<ul class="legend" aria-label="Legende">
				{#each people as p (p.id)}
					<li><span class="dot" style:background={p.accent} aria-hidden="true"></span>{p.name}</li>
				{/each}
			</ul>
		{/if}
		<!-- neu aufbauen, wenn sich das Jahr ändert (die Karte liest ihre Punkte nur beim Start) -->
		{#key `${data.group.id}:${data.year}`}
			<YearMap places={data.places} groupId={data.group.id} year={data.year} tiles={data.tiles} attribution={data.attribution} maxZoom={data.maxZoom} />
		{/key}
	{:else}
		<div class="card empty">
			<Icon name="pin" size={28} />
			<p><strong>Noch keine Orte für {data.year}.</strong></p>
			<p class="muted">
				Die Karte nutzt den Aufnahmeort aus den Fotos. Dafür muss in der Kamera-App der Ort gespeichert werden, und das Foto
				sollte direkt aus der Galerie hochgeladen werden – Messenger entfernen den Ort meist.
			</p>
		</div>
	{/if}

	{#if data.ownMissing || form?.geo}
		<section class="card geo" aria-labelledby="geo-h">
			<h2 id="geo-h">Orte aus Immich nachtragen</h2>
			{#if form?.geo}
				{@const g = form.geo}
				<p role="status">
					<strong>{g.filled} {g.filled === 1 ? 'Ort' : 'Orte'} ergänzt.</strong>
					{#if g.none}{g.none} nicht in Immich gefunden.{/if}
					{#if g.nolocation}{g.nolocation} auch in Immich ohne Ort.{/if}
					{#if g.ambiguous}{g.ambiguous} nicht eindeutig – dort lieber nichts geraten.{/if}
				</p>
			{/if}
			{#if form?.geoError}<p class="error" role="alert">{form.geoError}</p>{/if}
			{#if data.ownMissing}
				<p class="muted">
					{data.ownMissing}
					{data.ownMissing === 1 ? 'deiner Bilder hat' : 'deiner Bilder haben'} keinen Ort – oft entfernt ihn das Handy beim Hochladen. Unser Jahr sucht
					dieselben Fotos in deiner Immich-Bibliothek (gleiche Aufnahmezeit, sonst gleicher Dateiname) und übernimmt nur deren Ort. Die Bilder selbst bleiben
					unverändert.
				</p>
				<form method="POST" action="?/immichGeo" use:enhance={() => { busy = true; return async ({ update }) => { await update(); busy = false; }; }}>
					<button class="btn primary" type="submit" disabled={busy}>{busy ? 'Suche in Immich …' : 'Orte aus Immich nachtragen'}</button>
				</form>
			{/if}
		</section>
	{/if}

	{#if s.hiddenMonths || s.withoutLocation}
		<p class="muted small note">
			{#if s.hiddenMonths}{s.hiddenMonths} {s.hiddenMonths === 1 ? 'Monat ist' : 'Monate sind'} noch verdeckt und fehlen auf der Karte, bis du dort hochlädst.{/if}
			{#if s.withoutLocation}{s.withoutLocation} {s.withoutLocation === 1 ? 'Bild hat' : 'Bilder haben'} keinen Aufnahmeort (alle sichtbaren Bilder des Jahres, auch Extras und die der anderen).{/if}
		</p>
	{/if}
</div>

<style>
	.page {
		max-width: 960px;
		margin: 0 auto;
		padding: 16px 16px 96px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.group-name {
		margin: 0;
		font-size: 22px;
	}
	.stats,
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 16px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.stats li {
		background: var(--paper, #fffdf9);
		border-radius: 999px;
		padding: 6px 14px;
	}
	.legend li {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.dot {
		width: 14px;
		height: 14px;
		border-radius: 50%;
		border: 2px solid var(--paper);
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.2);
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
	}
	.empty p {
		margin: 0;
	}
	.note {
		margin: 0;
	}
	.year-switch {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.year {
		font-size: 22px;
		font-weight: 700;
		min-width: 3.5ch;
		text-align: center;
	}
	.geo {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.geo h2,
	.geo p {
		margin: 0;
	}
</style>
