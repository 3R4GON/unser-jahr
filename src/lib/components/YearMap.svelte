<script lang="ts">
	import { onMount } from 'svelte';
	import 'leaflet/dist/leaflet.css';
	import { monthName } from '#lib/months.ts';
	import type { Place } from '#lib/server/year-map.ts';

	let {
		places,
		groupId,
		year,
		tiles,
		attribution,
		maxZoom
	}: { places: Place[]; groupId: string; year: number; tiles: boolean; attribution: string; maxZoom: number } = $props();

	let el: HTMLDivElement;
	let focusPlace: (i: number) => void = () => {};

	const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

	/** Popup-Inhalt als DOM – Titel kommen von Nutzer:innen und werden nie als HTML eingesetzt */
	function popup(p: Place) {
		const box = document.createElement('div');
		box.className = 'map-popup';
		const img = document.createElement('img');
		img.src = `/api/photos/${encodeURIComponent(p.photoId)}/thumb`;
		img.alt = p.title || `Bild von ${p.name}`;
		img.width = 160;
		img.loading = 'lazy';
		const meta = document.createElement('strong');
		meta.textContent = `${monthName(p.month)} · ${p.name}`;
		box.append(img, meta);
		if (p.title) {
			const t = document.createElement('span');
			t.className = 'map-popup-title';
			t.textContent = p.title;
			box.append(t);
		}
		const a = document.createElement('a');
		a.href = `/g/${encodeURIComponent(groupId)}/${year}/${p.month}`;
		a.textContent = 'Monat öffnen';
		box.append(a);
		return box;
	}

	onMount(() => {
		let map: import('leaflet').Map | undefined;
		let cancelled = false;
		(async () => {
			const L = (await import('leaflet')).default;
			if (cancelled || !places.length) return;
			map = L.map(el, { zoomControl: true, attributionControl: true, worldCopyJump: true });
			map.attributionControl.setPrefix(false);
			if (tiles) L.tileLayer('/api/tiles/{z}/{x}/{y}.png', { maxZoom, attribution: escapeHtml(attribution) }).addTo(map);

			// Weg pro Person durch das Jahr (Hauptbilder in Monatsreihenfolge)
			const byPerson = new Map<string, Place[]>();
			for (const p of places) if (p.main) byPerson.set(p.userId, [...(byPerson.get(p.userId) ?? []), p]);
			for (const route of byPerson.values())
				if (route.length > 1)
					L.polyline(route.map((p) => [p.lat, p.lng] as [number, number]), { color: route[0].accent, weight: 2, opacity: 0.45, dashArray: '4 6', interactive: false }).addTo(map);

			const markers = places.map((p) =>
				L.circleMarker([p.lat, p.lng], {
					radius: p.main ? 9 : 6,
					color: '#FFFDF9',
					weight: 2,
					fillColor: p.accent,
					fillOpacity: 0.95
				})
					.bindPopup(() => popup(p), { minWidth: 160, maxWidth: 200 })
					.bindTooltip(`${monthName(p.month)} · ${p.name}`)
					.addTo(map!)
			);
			const bounds = L.latLngBounds(places.map((p) => [p.lat, p.lng] as [number, number]));
			if (places.length === 1 || bounds.getNorthEast().distanceTo(bounds.getSouthWest()) < 500) map.setView(bounds.getCenter(), 13);
			else map.fitBounds(bounds, { padding: [32, 32], maxZoom: 14 });

			focusPlace = (i) => {
				el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
				map!.setView([places[i].lat, places[i].lng], Math.max(map!.getZoom(), 12));
				markers[i].openPopup();
			};
		})();
		return () => {
			cancelled = true;
			map?.remove();
		};
	});

	const months = $derived([...new Set(places.map((p) => p.month))]);
</script>

<div class="map" bind:this={el} role="region" aria-label={`Karte mit ${places.length} Bildern aus ${year}`}></div>

<section class="list" aria-labelledby="places-h">
	<h2 id="places-h">Nach Monat</h2>
	<ol>
		{#each months as m (m)}
			<li>
				<a class="month" href={`/g/${groupId}/${year}/${m}`}>{monthName(m)}</a>
				<ul>
					{#each places as p, i (p.photoId)}
						{#if p.month === m}
							<li>
								<button type="button" class="place" onclick={() => focusPlace(i)}>
									<span class="dot" style:background={p.accent} aria-hidden="true"></span>
									<span>{p.name}{p.title ? ` – ${p.title}` : ''}{p.main ? '' : ' (Extra)'}</span>
									<span class="sr-only">auf der Karte zeigen</span>
								</button>
							</li>
						{/if}
					{/each}
				</ul>
			</li>
		{/each}
	</ol>
</section>

<style>
	.map {
		height: min(70vh, 560px);
		min-height: 320px;
		border-radius: 16px;
		overflow: hidden;
		background: #e8e2d6;
		box-shadow: var(--shadow, 0 1px 3px rgba(0, 0, 0, 0.1));
		z-index: 0;
	}
	.list h2 {
		font-size: 18px;
		margin: 24px 0 8px;
	}
	.list ol,
	.list ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.list > ol > li {
		display: grid;
		grid-template-columns: minmax(90px, 120px) 1fr;
		gap: 4px 12px;
		padding: 8px 0;
		border-bottom: 1px solid var(--line, #d6cec0);
	}
	.month {
		font-weight: 700;
		color: var(--ink);
		padding: 10px 0;
	}
	.place {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 44px;
		padding: 6px 8px;
		border: 0;
		border-radius: 10px;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}
	.place:hover,
	.place:focus-visible {
		background: var(--paper, #fffdf9);
	}
	.dot {
		flex: none;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		border: 2px solid #fffdf9;
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.2);
	}
	@media (max-width: 480px) {
		.list > ol > li {
			grid-template-columns: 1fr;
		}
		.month {
			padding: 4px 0 0;
		}
	}
	:global(.map-popup) {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-family: var(--sans, inherit);
	}
	:global(.map-popup img) {
		width: 160px;
		height: auto;
		border-radius: 6px;
	}
	:global(.map-popup a) {
		color: var(--accent-text);
		font-weight: 700;
		padding: 6px 0;
	}
	:global(.map-popup-title) {
		font-family: var(--hand);
		font-size: 18px;
	}
</style>
