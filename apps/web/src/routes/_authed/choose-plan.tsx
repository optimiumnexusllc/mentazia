/**
 * /choose-plan — checkout-first cloud onboarding.
 *
 * An authenticated org with no active subscription lands here (redirected from
 * the app routes) and can't reach anything else until Stripe Checkout
 * completes. The plan catalog renders straight from packages/config/plans —
 * pricing changes never touch this file. After Checkout returns
 * (?status=success) the page polls until the webhook lands, then enters the
 * app.
 */

import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { isPlanKey, PLANS, type PlanKey } from "@workspace/config/plans";
import { tl } from "@workspace/i18n";
import { authClient } from "@workspace/lib/auth/client";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Spinner } from "@workspace/ui/components/spinner";
import { Switch } from "@workspace/ui/components/switch";
import { trackAdConversion } from "@workspace/ui/lib/ad-tags";
import { useEffect, useState } from "react";
import { z } from "zod";
import { LegalConsentNotice } from "@/components/legal-consent-notice";
import { MobileMoneyPaywallLink } from "@/components/mobile-money/paywall-link";
import { PlanComparison } from "@/components/plan-comparison";
import { forgetPaywall } from "@/lib/billing/queries";
import { pageHead } from "@/lib/route-head";
import { getBillingStateFn, getPaywallStateFn, type PaywallRequired, type PaywallState } from "@/server/billing";
import { activateFreePlanFn } from "@/server/free-plan-fn";

const searchSchema = z.object({
	status: z.enum(["success"]).optional(),
	org: z.string().optional(),
});

export const Route = createFileRoute("/_authed/choose-plan")({
	staticData: { crumb: "Choisir une offre", shell: "account" },
	validateSearch: searchSchema,
	loaderDeps: ({ search }) => ({ status: search.status, org: search.org }),
	// The explicit return type breaks the type-inference cycle created by this
	// loader and the app loaders redirecting into each other's typed routes.
	loader: async ({ deps }): Promise<PaywallState> => {
		const paywall = await getPaywallStateFn({ data: { organizationId: deps.org } });
		// Already entitled (or not a cloud deployment): nothing to choose. Asking
		// about the same org the gate asked about is what keeps this from bouncing
		// the user back and forth with a gate that disagrees.
		if (!paywall.needsPlan && deps.status !== "success") {
			throw redirect({ to: "/app" });
		}
		return paywall;
	},
	head: pageHead({ description: "Choisissez une offre pour suivre ce que les IA disent de votre marque." }),
	component: ChoosePlanPage,
});

function ChoosePlanPage() {
	const paywall = Route.useLoaderData();
	const { status, org } = Route.useSearch();

	// The loader redirects an entitled org away unless it is returning from
	// checkout, which the first branch handles.
	const body =
		status === "success" ? (
			<ActivatingOrganization organizationId={org} />
		) : paywall.needsPlan ? (
			<PlanPicker paywall={paywall} />
		) : null;

	return body;
}

/** Read back what the webhook recorded rather than trusting the success URL. */
async function reportPurchase(organizationId: string, email: string): Promise<void> {
	const { subscription } = await getBillingStateFn({ data: { organizationId } });
	if (!subscription?.stripeSubscriptionId || !isPlanKey(subscription.plan)) return;
	const plan = PLANS[subscription.plan];
	trackAdConversion("purchase", {
		id: subscription.stripeSubscriptionId,
		valueUsd: subscription.billingInterval === "year" ? plan.annualPriceUsd : plan.monthlyPriceUsd,
		email,
	});
}

/** Post-checkout: wait for the Stripe webhook to record the subscription. */
function ActivatingOrganization({ organizationId }: { organizationId?: string }) {
	const { session } = Route.useRouteContext();
	const email = session.user.email;
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	useEffect(() => {
		let cancelled = false;
		const poll = async () => {
			for (let i = 0; i < 30 && !cancelled; i++) {
				const state = await getPaywallStateFn({ data: { organizationId } });
				if (!state.needsPlan) {
					if (organizationId) void reportPurchase(organizationId, email);
					forgetPaywall(queryClient);
					navigate({ to: "/app" });
					return;
				}
				await new Promise((resolve) => setTimeout(resolve, 2000));
			}
		};
		void poll();
		return () => {
			cancelled = true;
		};
	}, [navigate, organizationId, queryClient, email]);

	return (
		<div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-8 text-center">
			<Spinner className="size-8 text-muted-foreground" />
			<h1 className="text-2xl font-bold">Activation de votre organisation…</h1>
			<p className="text-muted-foreground">Paiement reçu, finalisation en cours. Cela prend quelques secondes.</p>
		</div>
	);
}

function PlanPicker({ paywall }: { paywall: PaywallRequired }) {
	const { session } = Route.useRouteContext();
	const { id: userId, email } = session.user;
	const [annual, setAnnual] = useState(false);
	const [subscribing, setSubscribing] = useState<PlanKey | null>(null);
	const [error, setError] = useState<string | null>(null);
	const isAdmin = paywall.isOrgAdmin;

	// Every new cloud account lands here first, whether it signed up with a
	// password or with Google, so this is where a signup is complete.
	useEffect(() => {
		trackAdConversion("sign_up", { id: userId, email });
	}, [userId, email]);

	const subscribe = async (plan: PlanKey) => {
		setSubscribing(plan);
		setError(null);
		const origin = window.location.origin;
		const { error: upgradeError } = await authClient.subscription.upgrade({
			plan,
			annual,
			referenceId: paywall.organizationId,
			customerType: "organization",
			successUrl: `${origin}/choose-plan?status=success&org=${encodeURIComponent(paywall.organizationId)}`,
			cancelUrl: `${origin}/choose-plan?org=${encodeURIComponent(paywall.organizationId)}`,
			disableRedirect: false,
		});
		if (upgradeError) {
			setError(upgradeError.message ?? "Impossible de lancer le paiement");
			setSubscribing(null);
		}
	};

	return (
		<div className="mx-auto max-w-6xl space-y-8 p-8">
			<div className="space-y-2 text-center">
				<h1 className="text-3xl font-bold">Choisissez votre offre</h1>
				<p className="text-muted-foreground">Commencez à suivre ce que les IA disent de votre marque.</p>
				<div className="flex items-center justify-center gap-3 pt-2">
					<span className={annual ? "text-muted-foreground" : "font-medium"}>Mensuel</span>
					<Switch checked={annual} onCheckedChange={setAnnual} aria-label="Facturation annuelle" />
					<span className={annual ? "font-medium" : "text-muted-foreground"}>
						Annuel <Badge variant="secondary">2 mois offerts</Badge>
					</span>
				</div>
			</div>

			{!isAdmin && (
				<Alert>
					<AlertDescription>
						Seul un administrateur peut choisir une offre. Demandez à la personne qui a créé cette organisation.
					</AlertDescription>
				</Alert>
			)}
			{error && (
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}

			<PlanComparison
				annual={annual}
				highlightPlan="pro"
				renderAction={(plan) => (
					<Button
						className="w-full"
						size="sm"
						// The column header carries the plan name; a screen reader
						// reaching the button on its own would hear four of "Subscribe".
						aria-label={tl(`S’abonner à ${plan.name}`, `Subscribe to ${plan.name}`)}
						disabled={!isAdmin || subscribing !== null}
						onClick={() => subscribe(plan.key)}
					>
						{subscribing === plan.key ? <Spinner /> : "S’abonner"}
					</Button>
				)}
			/>

			<MobileMoneyPaywallLink organizationId={paywall.organizationId} disabled={!isAdmin || subscribing !== null} />

			<FreePlanCard organizationId={paywall.organizationId} disabled={!isAdmin || subscribing !== null} />

			<LegalConsentNotice action="vous abonnant," />

			<p className="text-center text-sm text-muted-foreground">
				Besoin de plus de marques, d’autres modèles, de plus d’échantillons, du SSO, de la marque blanche ou de limites
				sur mesure ?{" "}
				<a className="underline" href="mailto:contact@mentazia.com?subject=Offre%20sur%20mesure%20Mentazia">
					Parlons d’une offre sur mesure
				</a>
				.
			</p>
		</div>
	);
}

function FreePlanCard({ organizationId, disabled }: { organizationId: string; disabled: boolean }) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [working, setWorking] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const free = PLANS.free;

	const start = async () => {
		setWorking(true);
		setError(null);
		try {
			await activateFreePlanFn({ data: { organizationId } });
			forgetPaywall(queryClient);
			navigate({ to: "/app" });
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: tl("Impossible d’activer l’offre gratuite", "Couldn’t start the free plan"),
			);
			setWorking(false);
		}
	};

	return (
		<div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-muted/40 p-5">
			<div className="space-y-1">
				<p className="font-semibold">
					{tl("Commencer gratuitement, sans carte bancaire", "Start Free, No Card Needed")}
				</p>
				<p className="text-sm text-muted-foreground">
					{tl(
						`${free.maxBrands} marque, ${free.maxPrompts} questions suivies sur ChatGPT, relevé une fois par semaine. Passez à une offre payante quand vous voulez.`,
						`${free.maxBrands} brand, ${free.maxPrompts} tracked questions on ChatGPT, checked once a week. Upgrade whenever you like.`,
					)}
				</p>
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
			</div>
			<Button variant="outline" disabled={disabled || working} onClick={start}>
				{working ? <Spinner /> : tl("Choisir l’offre gratuite", "Choose the Free Plan")}
			</Button>
		</div>
	);
}
