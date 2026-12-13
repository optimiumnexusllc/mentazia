import { createFileRoute } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { useState } from "react";
import { z } from "zod";
import FullPageCard from "@/components/full-page-card";
import { buildTitle } from "@/lib/route-head";
import { setDigestByTokenFn } from "@/server/notifications-fn";
import { describeUnsubscribeTokenFn, setReportSubscriptionByTokenFn } from "@/server/sharing-fn";

export const Route = createFileRoute("/unsubscribe")({
	validateSearch: z.object({ token: z.string().optional().catch(undefined) }),
	loaderDeps: ({ search }) => ({ token: search.token }),
	loader: ({ deps }) =>
		deps.token && deps.token.length >= 10 && deps.token.length <= 600
			? describeUnsubscribeTokenFn({ data: { token: deps.token } })
			: { kind: "invalid" as const },
	head: () => ({
		meta: [{ title: buildTitle("Désinscription", { appName: "Mentazia" }) }, { name: "robots", content: "noindex" }],
	}),
	component: UnsubscribePage,
});

type State = "idle" | "working" | "unsubscribed" | "subscribed" | "invalid";

function UnsubscribePage() {
	const { token } = Route.useSearch();
	const target = Route.useLoaderData();
	if (target.kind === "report") return <ReportUnsubscribe token={token ?? ""} brandName={target.brandName} />;
	return <DigestUnsubscribe token={target.kind === "digest" ? token : undefined} />;
}

function ReportUnsubscribe({ token, brandName }: { token: string; brandName: string }) {
	const [state, setState] = useState<State>("idle");

	async function apply(subscribe: boolean) {
		setState("working");
		try {
			const { ok } = await setReportSubscriptionByTokenFn({ data: { token, subscribe } });
			setState(ok ? (subscribe ? "subscribed" : "unsubscribed") : "invalid");
		} catch {
			setState("invalid");
		}
	}

	if (state === "invalid") {
		return (
			<FullPageCard
				title={tl("Lien invalide", "Invalid Link")}
				subtitle={tl(
					"Ce lien de désinscription est incomplet ou a expiré.",
					"This unsubscribe link is incomplete or has expired.",
				)}
			/>
		);
	}
	if (state === "unsubscribed") {
		return (
			<FullPageCard
				title={tl("C’est noté", "Done")}
				subtitle={tl(
					`Vous ne recevrez plus le rapport de visibilité IA de ${brandName}.`,
					`You will no longer receive the AI visibility report for ${brandName}.`,
				)}
			>
				<div className="flex justify-center">
					<Button variant="outline" onClick={() => apply(true)}>
						{tl("Me réabonner", "Resubscribe")}
					</Button>
				</div>
			</FullPageCard>
		);
	}
	if (state === "subscribed") {
		return (
			<FullPageCard
				title={tl("Réabonnement confirmé", "Resubscribed")}
				subtitle={tl(
					`Vous recevrez de nouveau le rapport de ${brandName}.`,
					`You will receive the ${brandName} report again.`,
				)}
			/>
		);
	}
	return (
		<FullPageCard
			title={tl("Ne plus recevoir ce rapport ?", "Stop Receiving This Report?")}
			subtitle={tl(
				`Vous ne recevrez plus le rapport périodique de visibilité IA de ${brandName}. Les autres destinataires ne sont pas concernés.`,
				`You will no longer receive the periodic AI visibility report for ${brandName}. Other recipients are not affected.`,
			)}
		>
			<div className="flex justify-center">
				<Button onClick={() => apply(false)} disabled={state === "working"}>
					{tl("Confirmer la désinscription", "Confirm Unsubscribe")}
				</Button>
			</div>
		</FullPageCard>
	);
}

function DigestUnsubscribe({ token }: { token: string | undefined }) {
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
