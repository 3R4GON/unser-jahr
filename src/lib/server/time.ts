// Zeitzone kommt über die Umgebungsvariable TZ (z. B. Europe/Berlin); Node wertet sie beim Start aus.
export function currentPeriod(now = new Date()) {
	return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

export function isFuture(year: number, month: number, now = new Date()) {
	const c = currentPeriod(now);
	return year * 12 + month > c.year * 12 + c.month;
}

export function isValidPeriod(year: number, month: number) {
	return Number.isInteger(year) && Number.isInteger(month) && year >= 1970 && year <= 9999 && month >= 1 && month <= 12;
}
