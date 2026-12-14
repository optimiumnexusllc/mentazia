/**
 * Operator commands for the security features. Run inside the tools container
 * with the production environment:
 *
 *   pnpm -C packages/lib run security check            settings to fix before going live (exit 1 if blocking)
 *   pnpm -C packages/lib run security reset-2fa <email> remove an admin's lost second factor and sign them out
 *   pnpm -C packages/lib run security reseal           rewrite stored secrets under the current BETTER_AUTH_SECRET
 *   pnpm -C packages/lib run security purge-events     apply SECURITY_EVENTS_RETENTION_DAYS now
 */
import { resetTwoFactorByEmail } from "../src/security/admin-mfa";
import { purgeSecurityEvents, securityRetentionDays } from "../src/security/audit";
import { securityPosture } from "../src/security/posture";
import { resealAllSecrets } from "../src/security/reseal";

// An e-mail address, loosely: matches "admin@example.com", rejects "admin" or "a b@c".
// https://regex101.com/?regex=%5E%5B%5E%40%5Cs%5D%2B%40%5B%5E%40%5Cs%5D%2B%24
const EMAIL = /^[^@\s]+@[^@\s]+$/;
const EXIT_USAGE = 2;
const FIRST_ARGUMENT = 2;

async function check(): Promise<number> {
	const findings = securityPosture();
	findings.forEach((finding) => {
		console.log(`[${finding.level}] ${finding.fr}`);
	});
	if (findings.length === 0) console.log("Aucun réglage de sécurité à corriger.");
	return findings.some((finding) => finding.level === "blocking") ? 1 : 0;
}

async function resetTwoFactor(email: string | undefined): Promise<number> {
	if (!email || !EMAIL.test(email)) {
		console.error("Usage : security reset-2fa <email>");
		return EXIT_USAGE;
	}
	const result = await resetTwoFactorByEmail(email);
	if (!result) {
		console.error(`Aucun compte pour ${email}.`);
		return 1;
	}
	console.log(
		`Second facteur retiré pour ${email}, toutes ses sessions fermées. À la prochaine connexion, il devra en activer un nouveau.`,
	);
	return 0;
}

async function reseal(): Promise<number> {
	const reports = await resealAllSecrets();
	reports.forEach((report) => {
		console.log(
			`${report.column}: ${report.resealed} rechiffré(s), ${report.unreadable} illisible(s) sur ${report.total}`,
		);
	});
	const unreadable = reports.reduce((sum, report) => sum + report.unreadable, 0);
	if (unreadable > 0) {
		console.error(
			`${unreadable} valeur(s) illisible(s) : gardez BETTER_AUTH_SECRET_PREVIOUS tant qu’elles n’ont pas été ressaisies ou supprimées.`,
		);
		return 1;
	}
	console.log("Tout est chiffré avec le secret actuel : BETTER_AUTH_SECRET_PREVIOUS peut être retiré.");
	return 0;
}

async function purge(): Promise<number> {
	const days = securityRetentionDays();
	const deleted = await purgeSecurityEvents(days);
	console.log(`${deleted} événement(s) de plus de ${days} jours supprimé(s).`);
	return 0;
}

const COMMANDS: Record<string, (arg: string | undefined) => Promise<number>> = {
	check: () => check(),
	"reset-2fa": resetTwoFactor,
	reseal: () => reseal(),
	"purge-events": () => purge(),
};

const [command, argument] = process.argv.slice(FIRST_ARGUMENT);
const run = command ? COMMANDS[command] : undefined;
if (!run) {
	console.error(`Usage : security <${Object.keys(COMMANDS).join("|")}> [email]`);
	process.exit(EXIT_USAGE);
}
run(argument)
	.then((code) => process.exit(code))
	.catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
