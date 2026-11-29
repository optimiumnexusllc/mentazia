import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { orgLinkParams } from "@workspace/lib/app-urls";
import { CodeBlock, InlineCode } from "@/components/code-block";
import { useOrganization } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";

const INSTALL_COMMAND = "npx skills add elmohq/elmo";
const SKILL_URL = "https://github.com/elmohq/elmo/tree/main/skills/aeo";
const LAUNCH_POST_URL = "https://www.elmohq.com/blog/aeo-skill";

const EXAMPLE_ASKS = [
	"Comment se porte notre marque dans la recherche IA cette semaine ?",
	"Pourquoi notre visibilité dans Google AI Overviews a-t-elle baissé le mois dernier ?",
	"Audite l’accès de notre site pour les robots IA et corrige ce qui les bloque.",
	"Quelles pages les moteurs citent-ils quand nous perdons, et comment y figurer ?",
];

export const Route = createFileRoute("/_authed/app/org/$org/settings/skill")({
	staticData: { crumb: "Skill" },
	beforeLoad: ({ context }) => {
		if (context.clientConfig?.mode === "whitelabel") {
			throw notFound();
		}
	},
	head: pageHead({ description: "Installez le skill aeo pour Claude Code, Cursor, Codex et d’autres agents." }),
	component: SkillPage,
});

function SkillPage() {
	const linkParams = orgLinkParams(useOrganization());

	return (
		<div className="max-w-4xl space-y-8">
			<header className="space-y-1">
				<h1 className="text-3xl font-bold">Skill</h1>
				<p className="max-w-2xl text-muted-foreground">
					Le skill <InlineCode>aeo</InlineCode> apprend à Claude Code, Cursor, Codex et d’autres agents une méthode
					d’optimisation pour les moteurs de réponse fondée sur les données : mesurer, diagnostiquer, corriger, puis
					mesurer à nouveau.
				</p>
			</header>

			<section className="space-y-3">
				<h2 className="text-lg font-semibold">Installer</h2>
				<CodeBlock code={INSTALL_COMMAND} />
				<p className="text-sm text-muted-foreground">
					La CLI skills détecte les agents de votre machine et installe le skill pour chacun. Pour l’installer à la
					main, copiez{" "}
					<a href={SKILL_URL} target="_blank" rel="noreferrer" className="underline underline-offset-4">
						skills/aeo
					</a>{" "}
					dans le dossier skills de votre agent.
				</p>
			</section>

			<section className="space-y-3">
				<h2 className="text-lg font-semibold">Connectez-le à vos données</h2>
				<p className="text-sm text-muted-foreground">
					Avec cette plateforme connectée via{" "}
					<Link to="/app/org/$org/settings/mcp" params={linkParams} className="underline underline-offset-4">
						MCP
					</Link>
					, l’agent lit votre visibilité, vos citations et vos requêtes suivies au lieu de deviner. Sinon, le skill
					échantillonne les réponses à la main.
				</p>
			</section>

			<section className="space-y-3">
				<h2 className="text-lg font-semibold">Essayez de demander</h2>
				<ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
					{EXAMPLE_ASKS.map((ask) => (
						<li key={ask}>{ask}</li>
					))}
				</ul>
			</section>

			<p className="text-sm text-muted-foreground">
				Le skill est sous licence MIT.{" "}
				<a href={LAUNCH_POST_URL} target="_blank" rel="noreferrer" className="underline underline-offset-4">
					Comparer avec d’autres skills AEO
				</a>
				.
			</p>
		</div>
	);
}
