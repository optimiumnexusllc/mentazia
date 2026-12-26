import type { MissingEnvVar } from "@workspace/config/env";
import type { DeploymentMode } from "@workspace/config/types";
import { tl } from "@workspace/i18n";
import FullPageCard from "@/components/full-page-card";

interface MissingEnvPageProps {
	mode: DeploymentMode;
	missing: MissingEnvVar[];
}

export default function MissingEnvPage({ mode, missing }: MissingEnvPageProps) {
	const sortedMissing = [...missing].sort((a, b) => a.label.localeCompare(b.label));

	const localHint =
		mode === "local"
			? "Définissez-les via la CLI."
			: "Définissez-les dans l’environnement de déploiement, puis redéployez ou redémarrez.";

	return (
		<FullPageCard
			title="Configuration d’environnement manquante"
			subtitle={tl(`Mode de déploiement : ${mode}`, `Deployment mode: ${mode}`)}
			className="max-w-2xl"
		>
			<div className="space-y-4 text-sm">
				<p>{localHint}</p>
				{sortedMissing.length === 0 ? (
					<p className="text-muted-foreground">
						{tl(
							"La liste des réglages manquants est réservée à l’opérateur : connectez-vous avec un compte administrateur pour la voir.",
							"The list of missing settings is for the operator: sign in with an admin account to see it.",
						)}
					</p>
				) : null}
				{sortedMissing.length > 0 ? (
					<p className="text-muted-foreground">
						{tl(
							"Chaque variable est décrite en anglais, comme dans la référence des variables d’environnement.",
							"Each variable is described as in the environment variable reference.",
						)}
					</p>
				) : null}
				{sortedMissing.length > 0 ? (
					<ul className="space-y-3 rounded-md border bg-background p-4">
						{sortedMissing.map((item) => (
							<li key={item.id} className="flex flex-col gap-1">
								<span className="font-mono text-xs text-foreground">{item.label}</span>
								{item.description ? <span className="text-muted-foreground">{item.description}</span> : null}
							</li>
						))}
					</ul>
				) : null}
			</div>
		</FullPageCard>
	);
}
