/** Conversions between ISO dates and the value of an <input type="datetime-local">, in local time. */

/** ISO → "YYYY-MM-DDTHH:mm" in local time, for a datetime-local input. */
export function toLocalInput(iso: string | null): string {
	if (!iso) return "";
	const date = new Date(iso);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): string | null {
	if (!value) return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
