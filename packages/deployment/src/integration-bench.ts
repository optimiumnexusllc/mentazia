/** Runs the integration bench, keeps its history and tells the operator when a probe breaks. */

import { BRAND } from "@workspace/config/brand";
import { tl } from "@workspace/i18n";
import { buildReport, type CheckResult, type RunOptions, runChecks, type SmokeReport } from "@workspace/lib/proof";
import {
	latestRun,
	markAlerted,
	operatorRecipients,
	type RunSource,
	recordRun,
	regressions,
	type StoredRun,
} from "@workspace/lib/proof/store";
import { type EmailContent, escapeHtml } from "./email-templates";
import { allIntegrationChecks } from "./integration-checks";

export async function runBench(options: RunOptions = {}): Promise<SmokeReport> {
	const started = new Date();
	const results = await runChecks(allIntegrationChecks(), options);
	return buildReport(results, started, new Date());
}

export async function runAndRecord(source: RunSource, options: RunOptions = {}): Promise<StoredRun> {
	return recordRun(await runBench(options), source);
}

export function integrationAlertEmail(input: { broken: readonly CheckResult[]; adminUrl: string }): EmailContent {
	const subject = tl(
		`Mentazia : ${input.broken.length} intégration(s) en panne`,
		`Mentazia: ${input.broken.length} integration(s) down`,
	);
	const items = input.broken
		.map((result) => `<li><strong>${escapeHtml(result.label)}</strong> : ${escapeHtml(result.message)}</li>`)
		.join("");
	const html = `
		<div style="font-family: sans-serif; max-width: 560px; margin: 0 auto;">
			<p style="font-size: 18px; font-weight: 700; color: #4338ca; margin: 0 0 16px;">Mentazia</p>
			<h1 style="font-size: 20px;">${escapeHtml(subject)}</h1>
			<p>${escapeHtml(
				tl(
					"La vérification quotidienne des intégrations a trouvé ces services en panne alors qu’ils fonctionnaient au dernier essai :",
					"The daily integration check found these services down although they worked at the last check:",
				),
			)}</p>
			<ul>${items}</ul>
			<p><a href="${escapeHtml(input.adminUrl)}">${escapeHtml(tl("Ouvrir l’état des intégrations", "Open integration status"))}</a></p>
			<p style="color: #9ca3af; font-size: 12px;">${escapeHtml(
				tl(
					"Vous recevez cet e-mail en tant qu’opérateur de cette instance. Une panne n’est signalée qu’une fois.",
					"You receive this e-mail as this instance’s operator. Each outage is reported once.",
				),
			)}</p>
		</div>`.trim();
	const text = [
		subject,
		"",
		...input.broken.map((result) => `- ${result.label} : ${result.message}`),
		"",
		input.adminUrl,
	].join("\n");
	return { subject, html, text };
}

export interface DailyCheckResult {
	run: StoredRun;
	broken: CheckResult[];
	alerted: number;
}

/** The daily task: free probes only, compared with the previous daily run; e-mails the operator on a regression. */
export async function dailyIntegrationCheck(
	deps: { sendEmail?: (to: string, content: EmailContent) => Promise<void>; fetch?: typeof fetch } = {},
): Promise<DailyCheckResult> {
	const previous = await latestRun("worker");
	const run = await runAndRecord("worker", { freeOnly: true, fetch: deps.fetch });
	const broken = regressions(run.results, previous?.results ?? null);
	if (broken.length === 0 || !deps.sendEmail) return { run, broken, alerted: 0 };
	const recipients = await operatorRecipients();
	const content = integrationAlertEmail({
		broken,
		adminUrl: `${(process.env.APP_URL || BRAND.appUrl).replace(/\/+$/, "")}/admin/integrations`,
	});
	let alerted = 0;
	for (const to of recipients) {
		try {
			await deps.sendEmail(to, content);
			alerted += 1;
		} catch (error) {
			console.error("[integrations] alert e-mail failed:", error instanceof Error ? error.message : error);
		}
	}
	if (alerted > 0) await markAlerted(run.id);
	return { run, broken, alerted };
}
