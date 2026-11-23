<script lang="ts">
	import Icon from '#lib/Icon.svelte';
	import YearMap from '#lib/components/YearMap.svelte';
	let { data } = $props();
	const s = $derived(data.stats);
	const people = $derived(data.people.filter((p) => data.places.some((x) => x.userId === p.id)));
</script>

<svelte:head><title>Unsere Orte {data.year} · {data.group.name}</title></svelte:head>

<div class="page">
	<header class="top">
		<a class="btn icon-btn" href={`/g/${data.group.id}/${data.year}`} aria-label={`Zurück zu ${data.year}`}><Icon name="left" /></a>
		<div>
			<h1>Unsere Orte {data.year}</h1>
			<p class="hand group-name">{data.group.name}</p>
		</div>
	</header>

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
		<YearMap places={data.places} groupId={data.group.id} year={data.year} tiles={data.tiles} attribution={data.attribution} maxZoom={data.maxZoom} />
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

	{#if s.hiddenMonths || s.withoutLocation}
		<p class="muted small note">
			{#if s.hiddenMonths}{s.hiddenMonths} {s.hiddenMonths === 1 ? 'Monat ist' : 'Monate sind'} noch verdeckt und fehlen auf der Karte, bis du dort hochlädst.{/if}
			{#if s.withoutLocation}{s.withoutLocation} {s.withoutLocation === 1 ? 'Bild hat' : 'Bilder haben'} keinen Aufnahmeort.{/if}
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
	.top {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	h1 {
		margin: 0;
		font-size: clamp(24px, 5vw, 34px);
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
		border: 2px solid #fffdf9;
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
</style>
