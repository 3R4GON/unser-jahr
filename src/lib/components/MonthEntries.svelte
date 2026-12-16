<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import Icon from '#lib/Icon.svelte';
	import { COMMENT_MAX, REACTIONS } from '#lib/months.ts';
	import type { MonthPerson } from '#lib/server/month.ts';

	let {
		people,
		showAdmin = false,
		hideOwnMissing = false,
		onopen,
		onchanged

		/** Im Overlay: Daten selbst neu laden (Shallow-State wird nicht automatisch invalidiert) */
	}: { 
		people: MonthPerson[];
		showAdmin?: boolean;
		hideOwnMissing?: boolean;
		onopen: (photoId: string) => void;
		onchanged?: () => Promise<void>
	 } = $props();

	let pending = $state<string | null>(null);
	let commentErrors = $state<Record<string, string>>({});

	const refresh: SubmitFunction = ({ formElement, submitter, cancel }) => {
		const formKey = formElement.dataset.key ?? 'x';
		if (pending === formKey) return cancel(); // Doppelklick ignorieren
		pending = formKey;
		// Fokus merken: nach dem Neuladen der Daten wird das Element neu gerendert
		const focusKey = (submitter as HTMLElement | null)?.dataset.focusKey;
		return async ({ result, update }) => {
			const key = formElement.dataset.entry ?? '';
			if (result.type === 'failure' && key) {
				commentErrors = { ...commentErrors, [key]: String(result.data?.commentError ?? result.data?.error ?? 'Das hat nicht geklappt.') };
			} else if (key) {
				const { [key]: _, ...rest } = commentErrors;
				commentErrors = rest;
			}
			if (result.type === 'success' && formElement.classList.contains('comment-form')) formElement.reset();
			if (result.type === 'success' && onchanged) await onchanged();
			else await update({ reset: false });
			pending = null;
			if (focusKey && (!document.activeElement || document.activeElement === document.body)) {
				document.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus();
			}
		};
	};

	function summary(reactions: { type: string; name: string; mine: boolean }[]) {
		return REACTIONS.map((r) => {
			const who = reactions.filter((x) => x.type === r.key);
			return { ...r, count: who.length, names: who.map((x) => x.name), mine: who.some((x) => x.mine) };
		});
	}

	const shown = $derived(people.filter((p) => !(hideOwnMissing && p.isMe && p.status === 'missing')));

	const fmtDate = (d: Date | null) => d
		? new Date(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })
		: '';

	const tilt = (i: number) => i % 2 === 0 ? -1.5 : 1.5;
</script>

<div class="people">
	{#each shown as p, i (p.userId)}
		<article class="person" style:--tilt={`${tilt(i)}deg`}>
			{#if p.status === 'visible' && p.entry}
				{@const rs = summary(p.entry.reactions)}
				{@const myComment = p.entry.comments.find((c) => c.mine)}
				<button
					type="button"
					class="polaroid big as-button"
					onclick={() => p.entry?.main && onopen(p.entry.main.id)}
				>
					{#if p.entry.main}
						<img src={`/api/photos/${p.entry.main.id}/large`} alt="" />
					{/if}
					<span class="caption">{p.entry.title || (p.isMe ? 'Du' : p.name)}<span class="sr-only"> – Bild von {p.isMe ? 'dir' : p.name} groß anzeigen</span></span>
				</button>
				<div class="details">
					<span class="who">{p.isMe ? 'Du' : p.name}{#if p.entry.main?.takenAt}{' · '}{fmtDate(p.entry.main.takenAt)}{/if}</span>
					{#if p.entry.note}<p class="hand note">{p.entry.note}</p>{/if}
					{#if p.entry.extras.length}
						<div class="extras">
							{#each p.entry.extras as x, xi (x.id)}
								<button type="button" class="extra" onclick={() => onopen(x.id)} aria-label={`Extra-Bild ${xi + 1} von ${p.isMe ? 'dir' : p.name} öffnen`}>
									<img src={`/api/photos/${x.id}/thumb`} alt="" loading="lazy" />
								</button>
							{/each}
						</div>
					{/if}

					{#if p.isMe}
						{#if p.entry.reactions.length}
							<ul class="reactions received" aria-label="Reaktionen auf dein Bild">
								{#each rs.filter((r) => r.count) as r (r.key)}
									<li title={r.names.join(', ')}><span aria-hidden="true">{r.emoji}</span><span class="sr-only">{r.label} von</span> {r.names.join(', ')}</li>
								{/each}
							</ul>
						{/if}
					{:else}
						<form method="POST" action="?/react" use:enhance={refresh} class="reactions" data-key={`r-${p.entry.id}`}>
							<input type="hidden" name="entryId" value={p.entry.id} />
							{#each rs as r (r.key)}
								<button
									class="reaction"
									class:mine={r.mine}
									name="type"
									value={r.key}
									aria-pressed={r.mine}
									aria-label={`${r.label}${r.count ? ` (${r.names.join(', ')})` : ''}`}
									title={r.count ? r.names.join(', ') : r.label}
									aria-disabled={pending === `r-${p.entry.id}`}
									data-focus-key={`r-${p.entry.id}-${r.key}`}
								>
									<span aria-hidden="true">{r.emoji}</span>{#if r.count > 1}<span class="count" aria-hidden="true">{r.count}</span>{/if}
								</button>
							{/each}
						</form>
					{/if}

					{#if p.entry.comments.length}
						<ul class="comments">
							{#each p.entry.comments as c (c.id)}
								<li>
									<span class="c-name">{c.name}</span>
									<span class="c-text">{c.text}</span>
									{#if c.mine || showAdmin}
										<form method="POST" action="?/uncomment" use:enhance={refresh} data-key={`d-${c.id}`}>
											<input type="hidden" name="commentId" value={c.id} />
											<button class="c-del" type="submit" aria-label={c.mine ? 'Meinen Kommentar löschen' : `Kommentar von ${c.name} löschen (Admin)`} title="Löschen" disabled={pending === `d-${c.id}`}>
												<Icon name="close" size={14} />
											</button>
										</form>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}
					<form method="POST" action="?/comment" use:enhance={refresh} class="comment-form" data-key={`c-${p.entry.id}`} data-entry={p.entry.id}>
						<input type="hidden" name="entryId" value={p.entry.id} />
						<label class="sr-only" for={`c-${p.entry.id}`}>{myComment ? 'Deinen Kommentar ändern' : 'Kommentar schreiben'}</label>
						<input
							id={`c-${p.entry.id}`}
							name="text"
							maxlength={COMMENT_MAX}
							placeholder={myComment ? 'Kommentar ändern …' : p.isMe ? 'Antworten …' : 'Kurzer Kommentar …'}
							autocomplete="off"
							required
						/>
						<button class="btn" type="submit" disabled={pending === `c-${p.entry.id}`}>{myComment ? 'Ändern' : 'Senden'}</button>
					</form>
					{#if commentErrors[p.entry.id]}<p class="error" role="alert">{commentErrors[p.entry.id]}</p>{/if}
				</div>
			{:else if p.status === 'locked'}
				<div class="polaroid big">
					<div class="lock-frame">
						{#if p.lockedPreview}<img src={`/api/photos/${p.lockedPreview}/blur`} alt="" />{/if}
						<span class="lock-text"><Icon name="lock" size={26} />Wird aufgedeckt, sobald du hochlädst</span>
					</div>
					<span class="caption">{p.name}</span>
				</div>
			{:else}
				<div class="polaroid big">
					<div class="missing-frame">{p.isMe ? 'Dein Bild fehlt noch' : 'Noch nicht hochgeladen'}</div>
					<span class="caption">{p.isMe ? 'Du' : p.name}</span>
				</div>
			{/if}

			{#if showAdmin && p.entryIdForAdmin}
				<details class="admin">
					<summary>Admin: Eintrag entfernen</summary>
					<form method="POST" action="?/remove" use:enhance class="stack">
						<input type="hidden" name="entryId" value={p.entryIdForAdmin} />
						<label class="field">Grund (optional)<input name="reason" maxlength="300" /></label>
						<button
							class="btn danger"
							type="submit"
							onclick={(e) => {
								if (!confirm(`Eintrag von ${p.isMe ? 'dir' : p.name} wirklich entfernen?`)) e.preventDefault();
							}}><Icon name="trash" size={16} />Endgültig entfernen</button
						>
						<span class="muted small">Die Originale liegen danach 30 Tage im Papierkorb. {p.isMe ? 'Du kannst' : `${p.name} kann`} den Monat neu hochladen.</span>
					</form>
				</details>
			{/if}
		</article>
	{/each}
</div>

<style>
	.people {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
		gap: 36px 32px;
	}
	.person {
		display: flex;
		flex-direction: column;
		gap: 14px;
		max-width: 460px;
		width: 100%;
		margin: 0 auto;
	}
	.big {
		padding: 12px 12px 10px;
		transform: rotate(var(--tilt));
	}
	.as-button {
		border: 0;
		width: 100%;
		text-align: left;
		cursor: zoom-in;
		font: inherit;
	}
	.big img {
		display: block;
		width: 100%;
		max-height: 520px;
		object-fit: cover;
	}
	.big .caption {
		display: block;
		font-size: 26px;
	}
	.lock-frame,
	.missing-frame {
		position: relative;
		aspect-ratio: 4 / 5;
		overflow: hidden;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.lock-frame {
		background: #8e9dae;
	}
	.lock-frame img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		max-height: none;
		filter: blur(14px);
		transform: scale(1.2);
	}
	.lock-text {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 16px;
		text-align: center;
		color: #fffdf9;
		font-weight: 700;
		background: rgba(38, 34, 29, 0.45);
		border-radius: 12px;
	}
	.missing-frame {
		border: 1.5px dashed var(--line-strong);
		color: var(--muted);
		font-weight: 700;
		font-size: 14px;
	}
	.details {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 0 6px;
	}
	.who {
		font-size: 13px;
		font-weight: 700;
		color: var(--muted);
	}
	.note {
		margin: 0;
		font-size: 22px;
		line-height: 1.25;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.extras {
		display: flex;
		gap: 8px;
		margin-top: 4px;
	}
	.extra {
		padding: 0;
		border: 0;
		background: none;
		cursor: zoom-in;
		border-radius: 6px;
	}
	.extra img {
		width: 72px;
		height: 72px;
		object-fit: cover;
		border-radius: 6px;
		display: block;
	}
	.reactions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
	}
	.reaction {
		min-width: 44px;
		height: 44px;
		padding: 0 10px;
		border-radius: 22px;
		border: 1px solid var(--line-strong);
		background: var(--paper);
		font-size: 18px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 4px;
		cursor: pointer;
	}
	.reaction.mine {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 12%, var(--paper));
	}
	.reaction .count {
		font-size: 13px;
		font-weight: 700;
	}
	.received li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px;
		border-radius: 16px;
		background: var(--paper);
		font-size: 13px;
		color: var(--muted);
	}
	.comments {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.comments li {
		display: flex;
		align-items: baseline;
		gap: 8px;
		font-size: 15px;
		overflow-wrap: anywhere;
	}
	.c-name {
		font-weight: 700;
		flex-shrink: 0;
	}
	.c-text {
		flex: 1;
	}
	.c-del {
		width: 44px;
		height: 44px;
		margin: -10px -6px -10px 0;
		border: 0;
		border-radius: 22px;
		background: transparent;
		color: var(--muted);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}
	.c-del:hover {
		background: color-mix(in srgb, var(--ink) 8%, transparent);
	}
	.comment-form {
		display: flex;
		gap: 8px;
		margin-top: 4px;
	}
	.comment-form input {
		flex: 1;
		min-width: 0;
		min-height: 44px;
		border: 1px solid var(--line-strong);
		border-radius: 22px;
		background: var(--paper);
		padding: 0 14px;
		font-size: 15px;
	}
	.admin {
		padding: 0 6px;
		font-size: 14px;
	}
	.admin summary {
		cursor: pointer;
		color: var(--muted);
		min-height: 44px;
		display: flex;
		align-items: center;
	}
	.admin form {
		margin-top: 10px;
	}
	.small {
		font-size: 13px;
	}
</style>
