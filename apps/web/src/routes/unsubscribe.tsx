import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import { useState } from "react";
import { z } from "zod";
import FullPageCard from "@/components/full-page-card";
import { buildTitle } from "@/lib/route-head";
import { setDigestByTokenFn } from "@/server/notifications-fn";

export const Route = createFileRoute("/unsubscribe")({
	validateSearch: z.object({ token: z.string().optional().catch(undefined) }),
	head: () => ({
		meta: [{ title: buildTitle("Désinscription", { appName: "Mentazia" }) }, { name: "robots", content: "noindex" }],
	}),
	component: UnsubscribePage,
});

type State = "idle" | "working" | "unsubscribed" | "subscribed" | "invalid";

function UnsubscribePage() {
	const { token } = Route.useSearch();
	const [state, setState] = useState<State>(token ? "idle" : "invalid");

	async function apply(subscribe: boolean) {
		if (!token) return;
		setState("working");
		try {
			const { ok } = await setDigestByTokenFn({ data: { token, subscribe } });
			setState(ok ? (subscribe ? "subscribed" : "unsubscribed") : "invalid");
		} catch {
			setState("invalid");
		}
	}

	if (state === "invalid") {
		return (
			<FullPageCard
				title="Lien invalide"
				subtitle="Ce lien de désinscription est incomplet ou a expiré. Vous pouvez gérer vos e-mails depuis les paramètres de l’application."
				showBackButton
				backButtonHref="/app"
				backButtonText="Ouvrir Mentazia"
			/>
		);
	}

	if (state === "unsubscribed") {
		return (
			<FullPageCard title="C’est noté" subtitle="Vous ne recevrez plus le bilan hebdomadaire de visibilité IA.">
				<div className="flex justify-center">
					<Button variant="outline" onClick={() => apply(true)}>
						Me réabonner
					</Button>
				</div>
			</FullPageCard>
		);
	}

	if (state === "subscribed") {
		return (
			<FullPageCard
				title="Réabonnement confirmé"
				subtitle="Vous recevrez de nouveau le bilan chaque lundi matin."
				showBackButton
				backButtonHref="/app"
				backButtonText="Ouvrir Mentazia"
			/>
		);
	}

	return (
		<FullPageCard
			title="Se désabonner du bilan hebdomadaire ?"
			subtitle="Vous ne recevrez plus l’e-mail du lundi qui résume votre visibilité dans ChatGPT, Gemini, Perplexity et les autres assistants IA."
		>
			<div className="flex justify-center">
				<Button onClick={() => apply(false)} disabled={state === "working"}>
					Confirmer la désinscription
				</Button>
			</div>
		</FullPageCard>
	);
}
