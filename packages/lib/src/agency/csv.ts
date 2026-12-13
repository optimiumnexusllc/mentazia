/**
 * CSV for spreadsheets (RFC 4180, comma-separated, CRLF). Text cells that a
 * spreadsheet would run as a formula are prefixed with an apostrophe; numbers
 * are written as numbers, so a negative sentiment stays a value.
 */

export type CsvCell = string | number | null;

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: CsvCell): string {
	if (value === null) return "";
	if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
	const safe = FORMULA_START.test(value) ? `'${value}` : value;
	return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
	return [header, ...rows]
		.map((row) => row.map(csvCell).join(","))
		.join("\r\n")
		.concat("\r\n");
}
