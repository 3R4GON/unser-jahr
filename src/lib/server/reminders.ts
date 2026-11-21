import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from './db';
import { config } from './config';
import { sendToUser } from './notify';
import { monthName } from '#lib/months.ts';
import { promptFor } from './prompts';
import { runYearAgo, runYearReview } from './couple-notify';

const now = () => (config.reminders.testNow ? new Date(config.reminders.testNow) : new Date());

/**
 * Erinnert jede Person, die im laufenden Monat in einer Gruppe noch nichts hochgeladen hat –
 * ab `daysBefore` Tagen vor Monatsende (am ersten Tag ab `hour` Uhr), pro Gruppe und Monat einmal.
 */
export async function runReminders(at = now()) {
	const year = at.getFullYear();
	const month = at.getMonth() + 1;
	const lastDay = new Date(year, month, 0).getDate();
	const startDay = Math.max(1, lastDay - config.reminders.daysBefore);
	if (at.getDate() < startDay || (at.getDate() === startDay && at.getHours() < config.reminders.hour)) return { sent: 0, due: 0 };

	const due = db
		.select({ userId: schema.memberships.userId, groupId: schema.memberships.groupId, groupName: schema.groups.name, prompts: schema.groups.prompts })
		.from(schema.memberships)
		.innerJoin(schema.groups, eq(schema.groups.id, schema.memberships.groupId))
		.innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
		.where(
			and(
				eq(schema.users.notifyReminder, true),
				sql`not exists (select 1 from ${schema.entries} e where e.group_id = ${schema.memberships.groupId} and e.user_id = ${schema.memberships.userId} and e.year = ${year} and e.month = ${month})`,
				sql`not exists (select 1 from ${schema.reminderLog} r where r.group_id = ${schema.memberships.groupId} and r.user_id = ${schema.memberships.userId} and r.year = ${year} and r.month = ${month})`
			)
		)
		.all();

	let sent = 0;
	const daysLeft = lastDay - at.getDate();
	for (const d of due) {
		const left = daysLeft === 0 ? 'Heute ist der letzte Tag.' : daysLeft === 1 ? 'Noch 1 Tag.' : `Noch ${daysLeft} Tage.`;
		const { total, ok } = await sendToUser(d.userId, {
			title: `Dein Bild für ${monthName(month)} fehlt noch`,
			body: `In „${d.groupName}“ fehlt noch dein Monatsbild. ${left}${d.prompts ? `\nFrage des Monats: ${promptFor(d.groupId, year, month)}` : ''}`,
			url: config.publicOrigin ? `${config.publicOrigin}/g/${d.groupId}/${year}/${month}` : undefined,
			tag: 'reminder'
		});
		// Nur protokollieren, wenn mindestens ein Kanal geklappt hat – sonst beim nächsten Lauf erneut versuchen
		if (total > 0 && ok > 0) {
			db.insert(schema.reminderLog).values({ userId: d.userId, groupId: d.groupId, year, month, sentAt: new Date() }).onConflictDoNothing().run();
			sent++;
		}
	}
	return { sent, due: due.length };
}

let started = false;
export function startReminderScheduler() {
	if (started) return;
	started = true;
	if (process.env.UJ_DISABLE_SCHEDULER === '1') return; // nur für Tests
	let running = false;
	const tick = async () => {
		if (running) return;
		running = true;
		try {
			const at = now();
			const r = await runReminders(at);
			if (r.sent) console.log(`Erinnerungen verschickt: ${r.sent}`);
			const ago = await runYearAgo(at);
			if (ago) console.log(`„Vor einem Jahr“ verschickt: ${ago}`);
			const review = await runYearReview(at);
			if (review) console.log(`Jahresrückblick-Nachrichten verschickt: ${review}`);
		} catch (e) {
			console.error('Erinnerungslauf fehlgeschlagen', e);
		} finally {
			running = false;
		}
	};
	setTimeout(tick, config.reminders.testNow ? 500 : 30_000).unref();
	setInterval(tick, Math.max(5, config.reminders.checkSeconds) * 1000).unref();
}
