import type { CheckResult, CheckStatus } from "./checks";

export interface SmokeReport {
	startedAt: string;
	finishedAt: string;
	summary: Record<CheckStatus, number>;
	results: CheckResult[];
}

export function buildReport(results: readonly CheckResult[], startedAt: Date, finishedAt: Date): SmokeReport {
	const summary: Record<CheckStatus, number> = { ok: 0, warn: 0, ko: 0, "not-configured": 0 };
	for (const result of results) summary[result.status] += 1;
	return { startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), summary, results: [...results] };
}

/** 1 when a configured integration failed, so a deploy script can stop; warnings and gaps do not fail it. */
export function exitCode(report: SmokeReport): number {
	return report.summary.ko > 0 ? 1 : 0;
}

const LABELS: Record<CheckStatus, string> = {
	ok: "OK",
	warn: "ATTENTION",
	ko: "KO",
	"not-configured": "NON CONFIGURÉ",
};
const COLORS: Record<CheckStatus, string> = {
	ok: "\u001b[32m",
	warn: "\u001b[33m",
	ko: "\u001b[31m",
	"not-configured": "\u001b[2m",
};
const RESET = "\u001b[0m";
const SHAPE: Record<CheckResult["shape"], string> = { valid: "format OK", invalid: "FORMAT CHANGÉ", unchecked: "" };

function pad(value: string, width: number): string {
	return value.length >= width ? value : value + " ".repeat(width - value.length);
}

export function formatReport(report: SmokeReport, options: { color?: boolean } = {}): string {
	const width = Math.max(12, ...report.results.map((result) => result.label.length));
	const lines = report.results.map((result) => {
		const tag = pad(LABELS[result.status], 13);
		const status = options.color ? `${COLORS[result.status]}${tag}${RESET}` : tag;
		const duration = result.status === "not-configured" ? "" : `${result.durationMs} ms`;
		const shape = SHAPE[result.shape];
		const meta = [duration, shape].filter(Boolean).join(", ");
		return `${status} ${pad(result.label, width)}  ${result.message}${meta ? `  (${meta})` : ""}`;
	});
	const { ok, warn, ko } = report.summary;
	const footer = `${ok} OK · ${warn} à surveiller · ${ko} KO · ${report.summary["not-configured"]} non configuré(s)`;
	return [...lines, "", footer].join("\n");
}
