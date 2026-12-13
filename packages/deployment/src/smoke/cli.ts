/** Argument parsing and output of `pnpm --filter @workspace/deployment smoke`; the script wires in the real world. */

import {
	buildReport,
	type CheckResult,
	exitCode,
	formatReport,
	type IntegrationCheck,
	type RunOptions,
	redact,
	runChecks,
	type SmokeReport,
} from "@workspace/lib/proof";

export interface SmokeArgs {
	only: string[];
	json: boolean;
	freeOnly: boolean;
	record: boolean;
	list: boolean;
	help: boolean;
}

const SMOKE_USAGE = `Banc d’essai des intégrations Mentazia (lecture seule, coût minimal).

  smoke                      Teste toutes les intégrations configurées
  smoke --provider <nom>     Seulement celle-ci (répétable, ou noms séparés par des virgules) :
                             openai-api, cloro, dataforseo, stripe, resend, google-search-console…
  smoke --free               Seulement les essais gratuits (sans requête IA facturée)
  smoke --json               Rapport JSON sur la sortie standard
  smoke --list               Liste les essais disponibles
  smoke --no-record          N’enregistre pas le résultat dans l’historique de /admin/integrations

Code de sortie : 0 si aucune intégration configurée n’est en échec, 1 sinon, 2 si les arguments sont invalides.`;

const FLAGS: Record<string, (args: SmokeArgs) => void> = {
	"--json": (args) => {
		args.json = true;
	},
	"--free": (args) => {
		args.freeOnly = true;
	},
	"--no-record": (args) => {
		args.record = false;
	},
	"--list": (args) => {
		args.list = true;
	},
	"--help": (args) => {
		args.help = true;
	},
	"-h": (args) => {
		args.help = true;
	},
};

function providerValue(argv: readonly string[], index: number): { names: string[]; consumed: number } | null {
	const arg = argv[index] ?? "";
	if (arg.startsWith("--provider=")) return { names: arg.slice("--provider=".length).split(","), consumed: 0 };
	if (arg !== "--provider" && arg !== "-p") return null;
	const value = argv[index + 1];
	if (!value || value.startsWith("-")) throw new Error("--provider attend un nom");
	return { names: value.split(","), consumed: 1 };
}

export function parseArgs(argv: readonly string[]): SmokeArgs {
	const args: SmokeArgs = { only: [], json: false, freeOnly: false, record: true, list: false, help: false };
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index] ?? "";
		const flag = Object.hasOwn(FLAGS, arg) ? FLAGS[arg] : undefined;
		const provider = flag ? null : providerValue(argv, index);
		if (flag) flag(args);
		else if (provider) {
			args.only.push(...provider.names);
			index += provider.consumed;
		} else if (arg !== "--") throw new Error(`argument inconnu : ${arg}`);
	}
	args.only = args.only.map((value) => value.trim()).filter(Boolean);
	return args;
}

export interface SmokeIo {
	out: (text: string) => void;
	err: (text: string) => void;
	color: boolean;
}

export interface SmokeDeps {
	checks: IntegrationCheck[];
	fetch?: typeof fetch;
	now?: () => Date;
	record?: (report: SmokeReport) => Promise<void>;
}

function listChecks(checks: readonly IntegrationCheck[]): string {
	return checks
		.map((check) => `${check.id.padEnd(28)} ${check.cost === "paid" ? "payant " : "gratuit"}  ${check.label}`)
		.join("\n");
}

/** Runs the bench and prints it; returns the exit code. */
export async function runSmoke(argv: readonly string[], deps: SmokeDeps, io: SmokeIo): Promise<number> {
	let args: SmokeArgs;
	try {
		args = parseArgs(argv);
	} catch (error) {
		io.err(`${error instanceof Error ? error.message : String(error)}\n\n${SMOKE_USAGE}`);
		return 2;
	}
	if (args.help) {
		io.out(SMOKE_USAGE);
		return 0;
	}
	if (args.list) {
		io.out(listChecks(deps.checks));
		return 0;
	}
	const options: RunOptions = { only: args.only, freeOnly: args.freeOnly, fetch: deps.fetch };
	const now = deps.now ?? (() => new Date());
	const started = now();
	const results: CheckResult[] = await runChecks(deps.checks, options);
	if (results.length === 0) {
		io.err(`Aucun essai ne correspond à « ${args.only.join(", ")} ». Essais disponibles :\n${listChecks(deps.checks)}`);
		return 2;
	}
	const report = buildReport(results, started, now());
	io.out(args.json ? JSON.stringify(report, null, 2) : formatReport(report, { color: io.color }));
	if (args.record && deps.record) {
		await deps.record(report).catch((error: unknown) => {
			io.err(redact(`Historique non enregistré (${error instanceof Error ? error.message : String(error)})`));
		});
	}
	return exitCode(report);
}
