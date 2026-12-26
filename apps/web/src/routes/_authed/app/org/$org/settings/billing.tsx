import { IconArrowUpRight, IconChevronDown, IconExternalLink } from "@tabler/icons-react";
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { planPrice, priceFor, subscriptionCostIn } from "@workspace/config/currency";
import type { Entitlements } from "@workspace/config/entitlements";
import {
	PLAN_KEYS,
	PLANS,
	type PlanDefinition,
	PREMIUM_ADDON_MONTHLY_USD,
	planDisplayName,
	summarizeSubscriptionCost,
} from "@workspace/config/plans";
import { isOrgAdminRole } from "@workspace/config/roles";
import { intlLocale, tl } from "@workspace/i18n";
import { authClient } from "@workspace/lib/auth/client";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@workspace/ui/components/collapsible";
import { Input } from "@workspace/ui/components/input";
import { Progress } from "@workspace/ui/components/progress";
import { Spinner } from "@workspace/ui/components/spinner";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { money, usePreferredCurrency } from "@/components/currency";
import {
	MobileMoneyBillingSection,
	prepaidCadenceLine,
	prepaidInEffect,
} from "@/components/mobile-money/billing-section";
import { PlanFeatureTable } from "@/components/plan-comparison";
import { authErrorMessage } from "@/lib/auth/error-messages";
import { pageHead } from "@/lib/route-head";
import { useWriteErrorMessage } from "@/lib/write-errors";
import { type BillingState, getBillingStateFn, setPremiumAddonQuantityFn } from "@/server/billing";

export const Route = createFileRoute("/_authed/app/org/$org/settings/billing")({
	staticData: { crumb: "Facturation" },
	loader: async ({ params, context }): Promise<BillingState> => {
		if (!context.clientConfig?.features.billing) {
			throw redirect({ to: "/app/org/$org", params: { org: params.org } });
		}
		return getBillingStateFn({ data: { organizationId: context.organization.id } });
	},
	head: pageHead({ description: "Gérez votre abonnement, votre consommation et votre facturation." }),
	component: BillingSettingsPage,
});

function formatDate(iso: string | null): string {
	if (!iso) return "—";
	return new Date(iso).toLocaleDateString(intlLocale(), { year: "numeric", month: "long", day: "numeric" });
}

function BillingSettingsPage() {
	const state = Route.useLoaderData();
	const router = useRouter();
	const isAdmin = isOrgAdminRole(state.organization.role);
	const { entitlements } = state;
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const openPortal = async () => {
		setBusy("portal");
		setError(null);
		const { error: portalError } = await authClient.subscription.billingPortal({
			referenceId: state.organization.id,
			customerType: "organization",
			returnUrl: window.location.href,
		});
		if (portalError) {
			setError(
				authErrorMessage(
					portalError,
					tl("Impossible d’ouvrir le portail de facturation.", "Could not open the billing portal."),
				),
			);
			setBusy(null);
		}
	};

	const changePlan = async (plan: string) => {
		setBusy(`plan-${plan}`);
		setError(null);
		const { error: upgradeError } = await authClient.subscription.upgrade({
			plan,
			annual: state.subscription?.billingInterval === "year",
			referenceId: state.organization.id,
			customerType: "organization",
			...(state.subscription?.stripeSubscriptionId && { subscriptionId: state.subscription.stripeSubscriptionId }),
			successUrl: window.location.href,
			cancelUrl: window.location.href,
			returnUrl: window.location.href,
			disableRedirect: false,
		});
		if (upgradeError) {
			setError(authErrorMessage(upgradeError, tl("Impossible de changer d’offre.", "Could not change the plan.")));
		}
		setBusy(null);
		router.invalidate();
	};

	// A past-due subscription can't be switched in place; the plugin would open a second checkout beside it.
	// The free plan has no subscription to switch: picking a plan opens a first checkout.
	// A running prepaid period is paid for: no card checkout until it ends.
	const showPlans =
		isAdmin &&
		!prepaidInEffect(state) &&
		(state.subscription?.status === "active" ||
			state.subscription?.status === "trialing" ||
			(entitlements.planKey === "free" && !state.subscription));
	const meters = showMeters(entitlements);

	return (
		<div className="max-w-6xl space-y-8">
			<div>
				<h1 className="text-3xl font-bold">Facturation</h1>
				<p className="text-muted-foreground">Votre abonnement, son coût et votre consommation.</p>
			</div>

			<StandingAlerts state={state} error={error} />

			<Card className="gap-0 py-0">
				<div className={cn("grid", meters && "md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]")}>
					<SubscriptionSummary
						state={state}
						isAdmin={isAdmin}
						busy={busy}
						onOpenPortal={openPortal}
						onChoosePlan={() => router.navigate({ to: "/choose-plan", search: { org: state.organization.id } })}
					/>
					{meters && <UsagePanel state={state} />}
				</div>
				{state.premiumAddonAvailable && (
					<PremiumAddonSection
						organizationId={state.organization.id}
						quantity={state.premiumAddonQuantity}
						isAdmin={isAdmin}
						hasSubscription={state.subscription !== null}
					/>
				)}
			</Card>

			<MobileMoneyBillingSection
				organizationId={state.organization.id}
				prepaid={state.prepaid}
				hasCardSubscription={Boolean(
					// A card refused at renewal can be ended from the mobile money page.
					state.subscription && !state.subscription.cancelAtPeriodEnd && state.subscription.status !== "past_due",
				)}
				available={state.mobileMoneyAvailable}
				isAdmin={isAdmin}
			/>

			{showPlans && (
				<PlanPicker
					annual={state.subscription?.billingInterval === "year"}
					activePlan={entitlements.planKey}
					subscribed={state.subscription !== null}
					busy={busy}
					onSwitch={changePlan}
				/>
			)}

			{entitlements.planKey !== "custom" && <CustomPlanCallout />}
		</div>
	);
}

function StandingAlerts({ state, error }: { state: BillingState; error: string | null }) {
	const { entitlements, subscription } = state;
	const cancelling = subscription?.cancelAtPeriodEnd && entitlements.standing === "active";
	if (entitlements.standing === "active" && !cancelling && !error) return null;

	return (
		<div className="space-y-3">
			{entitlements.standing === "grace" && !prepaidInEffect(state) && (
				<Alert variant="destructive">
					<AlertTitle>Échec du paiement</AlertTitle>
					<AlertDescription>
						Nous n’avons pas pu renouveler votre abonnement. Le suivi continue quelques jours pendant que Stripe
						réessaie : mettez à jour votre carte dans le portail de facturation pour éviter une interruption.
					</AlertDescription>
				</Alert>
			)}
			{entitlements.standing === "paused" && (
				<Alert variant="destructive">
					<AlertTitle>Suivi en pause</AlertTitle>
					<AlertDescription>
						Le paiement a plus d’une semaine de retard, le suivi est donc en pause. Vos données restent consultables ;
						régularisez le paiement dans le portail de facturation et le suivi reprendra automatiquement.
					</AlertDescription>
				</Alert>
			)}
			{entitlements.standing === "none" && (
				<Alert variant="destructive">
					<AlertTitle>Aucun abonnement actif</AlertTitle>
					<AlertDescription>Le suivi est arrêté jusqu’au choix d’une offre.</AlertDescription>
				</Alert>
			)}
			{cancelling && (
				<Alert>
					<AlertDescription>
						Votre abonnement sera résilié le {formatDate(subscription.periodEnd)}. Vous pouvez le réactiver depuis le
						portail de facturation.
					</AlertDescription>
				</Alert>
			)}
			{error && (
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}
		</div>
	);
}

/** Only a self-serve plan has a published price; custom agreements are billed
 *  outside Stripe, so there is no total to compute. */
function resolveSubscriptionCost(state: BillingState, annual: boolean) {
	const { entitlements, subscription } = state;
	if (!subscription || entitlements.planKey === null || entitlements.planKey === "custom") return null;

	return summarizeSubscriptionCost({
		plan: entitlements.planKey,
		interval: annual ? "annual" : "monthly",
		addonQuantity: state.premiumAddonQuantity,
	});
}

function billingCadenceLine(state: BillingState, annual: boolean): string {
	const { entitlements, subscription } = state;
	if (subscription) {
		const renews = formatDate(subscription.periodEnd);
		return annual
			? tl(`Facturation annuelle · renouvellement le ${renews}`, `Annual billing · renews ${renews}`)
			: tl(`Facturation mensuelle · renouvellement le ${renews}`, `Monthly billing · renews ${renews}`);
	}
	if (state.prepaid && prepaidInEffect(state)) return prepaidCadenceLine(state.prepaid);
	if (entitlements.planKey === "custom") return "Contrat sur mesure facturé hors abonnement en ligne.";
	if (entitlements.planKey === "free") return tl("Offre gratuite, sans carte bancaire.", "Free plan, no card on file.");
	return "Aucun abonnement enregistré.";
}

function BillingAction({
	hasSubscription,
	hasBillingAccount,
	hidePlanChoice,
	busy,
	onOpenPortal,
	onChoosePlan,
}: {
	hasSubscription: boolean;
	hasBillingAccount: boolean;
	hidePlanChoice: boolean;
	busy: string | null;
	onOpenPortal: () => void;
	onChoosePlan: () => void;
}) {
	// A custom agreement is billed outside self-serve, and the free plan picks from the plans shown below.
	const canChoosePlan = !hasSubscription && !hidePlanChoice;
	if (!hasBillingAccount && !canChoosePlan) return null;
	return (
		<div className="flex flex-wrap gap-2">
			{canChoosePlan && (
				<Button size="sm" onClick={onChoosePlan}>
					Choisir une offre
				</Button>
			)}
			{hasBillingAccount && (
				<Button variant="outline" size="sm" onClick={onOpenPortal} disabled={busy !== null}>
					{busy === "portal" ? <Spinner /> : <IconExternalLink className="h-4 w-4" />}
					Gérer la facturation
				</Button>
			)}
		</div>
	);
}

/** Which plan, whether it is healthy, what it bills, and the way in to Stripe. */
function SubscriptionSummary({
	state,
	isAdmin,
	busy,
	onOpenPortal,
	onChoosePlan,
}: {
	state: BillingState;
	isAdmin: boolean;
	busy: string | null;
	onOpenPortal: () => void;
	onChoosePlan: () => void;
}) {
	const { entitlements, subscription } = state;
	const annual = subscription?.billingInterval === "year";
	const cost = resolveSubscriptionCost(state, annual);
	const { currency } = usePreferredCurrency();
	const planKey = state.entitlements.planKey;
	const local =
		cost && planKey && planKey !== "custom"
			? subscriptionCostIn(
					{ plan: planKey, interval: annual ? "annual" : "monthly", addonQuantity: state.premiumAddonQuantity },
					currency,
				)
			: null;

	return (
		<div className="flex flex-col justify-between gap-5 p-6">
			<div className="space-y-1">
				<div className="flex flex-wrap items-center gap-2">
					<h2 className="font-semibold">
						{entitlements.planKey === null
							? "Aucune offre"
							: tl(`Offre ${planDisplayName(entitlements.planKey)}`, `${planDisplayName(entitlements.planKey)} plan`)}
					</h2>
					{subscription && (
						<Badge variant={entitlements.standing === "active" ? "secondary" : "destructive"}>
							{humanizeStatus(subscription.status)}
						</Badge>
					)}
				</div>
				<p className="text-sm text-muted-foreground">{billingCadenceLine(state, annual)}</p>
			</div>

			{cost && (
				<div>
					<span className="text-3xl font-bold tabular-nums">{money(local?.total ?? cost.totalUsd, currency)}</span>
					<span className="text-muted-foreground"> {annual ? tl("/an", "/year") : tl("/mois", "/month")}</span>
					{/* The plan price is on its card; the breakdown only earns a line
					    once an add-on makes the total differ from it. */}
					{cost.lines.length > 1 && (
						<p className="text-sm text-muted-foreground">
							{cost.lines
								.map((line, index) => `${line.label} ${money(local?.lines[index]?.amount ?? line.amountUsd, currency)}`)
								.join(" + ")}
						</p>
					)}
				</div>
			)}

			{isAdmin ? (
				<div>
					<BillingAction
						hasSubscription={Boolean(subscription)}
						hasBillingAccount={state.hasBillingAccount}
						hidePlanChoice={
							entitlements.planKey === "custom" || entitlements.planKey === "free" || prepaidInEffect(state)
						}
						busy={busy}
						onOpenPortal={onOpenPortal}
						onChoosePlan={onChoosePlan}
					/>
				</div>
			) : (
				<p className="text-sm text-muted-foreground">
					Seuls les administrateurs de l’organisation peuvent changer d’offre.
				</p>
			)}
		</div>
	);
}

function showMeters(entitlements: Entitlements): boolean {
	return !entitlements.unlimited && entitlements.planKey !== null;
}

function UsagePanel({ state }: { state: BillingState }) {
	const { entitlements } = state;
	return (
		<div className="flex flex-col gap-5 border-t p-6 md:border-t-0 md:border-l">
			<h2 className="font-semibold">Consommation</h2>
			<UsageMeter label="Marques" used={state.usage.brands} limit={entitlements.maxBrands} />
			<UsageMeter label="Prompts suivis" used={state.usage.enabledPrompts} limit={entitlements.maxPrompts} />
			{entitlements.premiumPool > 0 && (
				<UsageMeter
					label={
						state.premiumAddonQuantity > 0
							? `Premium pairings (${state.premiumAddonQuantity} purchased)`
							: "Associations premium"
					}
					used={state.usage.premiumAssigned}
					limit={entitlements.premiumPool}
				/>
			)}
		</div>
	);
}

/** Stripe's status ids are snake_case and lowercase; a badge shouldn't be. */
function humanizeStatus(status: string): string {
	const words = status.replaceAll("_", " ");
	return words.charAt(0).toUpperCase() + words.slice(1);
}

function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
	const percent = limit && limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
	const over = used > (limit ?? Number.POSITIVE_INFINITY);
	return (
		<div className="space-y-2">
			<div className="flex items-baseline justify-between gap-3 text-sm">
				<span className="text-muted-foreground">{label}</span>
				<span className={cn("font-medium tabular-nums", over && "text-destructive")}>
					{used} / {limit ?? "∞"}
				</span>
			</div>
			<Progress value={percent} />
		</div>
	);
}

function PremiumAddonSection({
	organizationId,
	quantity,
	isAdmin,
	hasSubscription,
}: {
	organizationId: string;
	quantity: number;
	isAdmin: boolean;
	hasSubscription: boolean;
}) {
	const router = useRouter();
	const [value, setValue] = useState(String(quantity));
	const writeError = useWriteErrorMessage();
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const parsed = Number.parseInt(value, 10);
	const valid = Number.isInteger(parsed) && parsed >= 0 && parsed <= 1000;
	const changed = valid && parsed !== quantity;

	const save = async () => {
		setSaving(true);
		setError(null);
		try {
			await setPremiumAddonQuantityFn({ data: { organizationId, quantity: parsed } });
			router.invalidate();
		} catch (err) {
			setError(writeError(err, "Impossible de mettre à jour l’option"));
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="space-y-4 border-t p-6">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 className="font-semibold">Associations premium supplémentaires</h2>
					<p className="text-sm text-muted-foreground">
						{hasSubscription
							? tl(
									`${PREMIUM_ADDON_MONTHLY_USD} $ par association et par mois, au-delà de ce qu’inclut votre offre.`,
									`$${PREMIUM_ADDON_MONTHLY_USD} per pairing per month, beyond what your plan includes.`,
								)
							: "Un abonnement actif est nécessaire pour acheter l’option."}
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Input
						aria-label="Associations achetées"
						type="number"
						min={0}
						max={1000}
						className="w-20 tabular-nums"
						value={value}
						disabled={!isAdmin || !hasSubscription || saving}
						onChange={(event) => setValue(event.target.value)}
					/>
					<Button variant="outline" onClick={save} disabled={!isAdmin || !hasSubscription || !changed || saving}>
						{saving ? <Spinner /> : "Mettre à jour"}
					</Button>
				</div>
			</div>
			{error && (
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}
		</div>
	);
}

/**
 * The plans a switch could reach, each with its headline limits. The full
 * comparison is folded away: the card above already answers what the org is
 * on, so the table is only for someone weighing a change.
 */
function PlanPicker({
	annual,
	activePlan,
	subscribed,
	busy,
	onSwitch,
}: {
	annual: boolean;
	activePlan: Entitlements["planKey"];
	/** Without a card subscription, choosing a plan starts a first payment: nothing to prorate. */
	subscribed: boolean;
	busy: string | null;
	onSwitch: (plan: string) => void;
}) {
	return (
		<section className="space-y-4">
			<div>
				<h2 className="text-lg font-semibold">Offres</h2>
				{subscribed && (
					<p className="text-sm text-muted-foreground">
						Le changement est immédiat ; Stripe calcule la différence au prorata.
					</p>
				)}
			</div>
			<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
				{PLAN_KEYS.map((key) => (
					<PlanCard
						key={key}
						plan={PLANS[key]}
						annual={annual}
						active={activePlan === key}
						busy={busy}
						onSwitch={onSwitch}
					/>
				))}
			</div>
			<Collapsible>
				<CollapsibleTrigger
					className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "group -ml-2 text-muted-foreground")}
				>
					Comparer toutes les fonctionnalités
					<IconChevronDown className="h-4 w-4 transition-transform group-data-[panel-open]:rotate-180" />
				</CollapsibleTrigger>
				<CollapsibleContent className="pt-2">
					<PlanFeatureTable />
				</CollapsibleContent>
			</Collapsible>
		</section>
	);
}

function PlanCard({
	plan,
	annual,
	active,
	busy,
	onSwitch,
}: {
	plan: PlanDefinition;
	annual: boolean;
	active: boolean;
	busy: string | null;
	onSwitch: (plan: string) => void;
}) {
	const { currency } = usePreferredCurrency();
	return (
		<Card className={cn("gap-3 py-4", active && "border-primary ring-1 ring-primary")}>
			<CardHeader className="px-4">
				<CardTitle className="flex items-center gap-1.5 text-base">
					{plan.name}
					{active && <Badge>Actuel</Badge>}
				</CardTitle>
			</CardHeader>
			<CardContent className="space-y-3 px-4">
				<div className="flex items-baseline gap-1">
					<span className="text-2xl font-bold tabular-nums whitespace-nowrap">
						{money(priceFor(planPrice(plan.key, currency), annual ? "annual" : "monthly"), currency)}
					</span>
					<span className="text-sm text-muted-foreground">{annual ? tl("/an", "/yr") : tl("/mois", "/mo")}</span>
				</div>
				<p className="text-sm text-muted-foreground">
					{plan.maxBrands} {plan.maxBrands === 1 ? "brand" : "brands"} · {plan.maxPrompts} prompts
					{plan.premiumIncluded > 0 && ` · ${plan.premiumIncluded} premium`}
				</p>
			</CardContent>
			<CardFooter className="px-4">
				{active ? (
					<Button className="w-full" size="sm" variant="outline" disabled>
						Votre offre
					</Button>
				) : (
					<Button
						className="w-full"
						size="sm"
						variant="secondary"
						// The card title carries the plan name; on its own the button
						// would just be one of three reading "Switch".
						aria-label={tl(`Passer à ${plan.name}`, `Switch to ${plan.name}`)}
						disabled={busy !== null}
						onClick={() => onSwitch(plan.key)}
					>
						{busy === `plan-${plan.key}` ? <Spinner /> : "Changer"}
					</Button>
				)}
			</CardFooter>
		</Card>
	);
}

function CustomPlanCallout() {
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed p-4">
			<div>
				<p className="text-sm font-medium">Besoin d’une offre sur mesure ?</p>
				<p className="text-sm text-muted-foreground">
					Plus de marques, d’autres modèles, plus d’échantillons, SSO, marque blanche ou limites personnalisées.
				</p>
			</div>
			<a
				className={buttonVariants({ variant: "outline", size: "sm" })}
				href="mailto:contact@mentazia.com?subject=Offre%20sur%20mesure%20Mentazia"
			>
				Contactez-nous
				<IconArrowUpRight className="h-4 w-4" />
			</a>
		</div>
	);
}
