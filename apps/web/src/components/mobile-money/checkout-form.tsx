import {
	extendPrepaid,
	isCheckoutUrl,
	type MobileMoneyCurrency,
	PREPAID_GRACE_DAYS,
	PREPAID_MONTHS,
	type PrepaidMonths,
	prepaidAmount,
} from "@workspace/config/mobile-money";
import { isPaidPlanKey, type PaidPlanKey, PLAN_KEYS, PLANS } from "@workspace/config/plans";
import { getLocale, tl } from "@workspace/i18n";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Label } from "@workspace/ui/components/label";
import { Spinner } from "@workspace/ui/components/spinner";
import { cn } from "@workspace/ui/lib/utils";
import { useId, useMemo, useState } from "react";
import { ChoiceGroup } from "@/components/choice-group";
import { money } from "@/components/currency";
import { useWriteErrorMessage } from "@/lib/write-errors";
import type { WalletView } from "@/server/mobile-money-core";
import { type MobileMoneyPage, startMobileMoneyCheckoutFn } from "@/server/mobile-money-fn";
import { formatDay } from "./format";

const FULL_YEAR: PrepaidMonths = 12;
const DEFAULT_MONTHS: PrepaidMonths = 1;

function cfa(amount: number, currency: MobileMoneyCurrency): string {
	return money(amount, currency === "XOF" ? "xof" : "xaf");
}

function monthsLabel(months: PrepaidMonths): string {
	if (months === FULL_YEAR) return tl("12 mois (2 offerts)", "12 Months (2 Free)");
	return months === 1 ? tl("1 mois", "1 Month") : tl(`${months} mois`, `${months} Months`);
}

function initialPlan(page: MobileMoneyPage): PaidPlanKey {
	const current = page.prepaid?.plan ?? page.planKey ?? "";
	return isPaidPlanKey(current) ? current : "pro";
}

/** When the period bought now would end, by the same rule the server applies. */
function projectedEnd(page: MobileMoneyPage, plan: PaidPlanKey, months: PrepaidMonths): Date {
	const current =
		page.prepaid && isPaidPlanKey(page.prepaid.plan)
			? {
					plan: page.prepaid.plan,
					periodStart: new Date(page.prepaid.periodEnd),
					periodEnd: new Date(page.prepaid.periodEnd),
				}
			: null;
	const notBefore = page.startsAfter ? new Date(page.startsAfter) : null;
	return extendPrepaid({ current, plan, months, now: new Date(), notBefore }).periodEnd;
}

export function MobileMoneyCheckoutForm({ page }: { page: MobileMoneyPage }) {
	const countryId = useId();
	const writeError = useWriteErrorMessage();
	const [country, setCountry] = useState(page.suggestedCountry ?? page.countries[0]?.code ?? "");
	const [plan, setPlan] = useState<PaidPlanKey>(initialPlan(page));
	const [months, setMonths] = useState<PrepaidMonths>(DEFAULT_MONTHS);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const selected = page.countries.find((entry) => entry.code === country) ?? null;
	const providerInfo = selected?.providers[0] ?? null;
	const providerId = providerInfo?.id;
	const amount = selected ? prepaidAmount(plan, months, selected.currency) : null;
	const ends = useMemo(() => projectedEnd(page, plan, months), [page, plan, months]);
	const disabled = !page.isOrgAdmin || !page.emailVerified || page.blocker !== null || busy;

	const pay = async () => {
		if (!selected || !providerId) return;
		setBusy(true);
		setError(null);
		try {
			const { url } = await startMobileMoneyCheckoutFn({
				data: { organizationId: page.organization.id, plan, months, country: selected.code, provider: providerId },
			});
			if (!isCheckoutUrl(url)) throw new Error("unexpected_checkout_url");
			window.location.assign(url);
		} catch (cause) {
			setError(writeError(cause, tl("Impossible d’ouvrir la page de paiement", "Couldn’t open the payment page")));
			setBusy(false);
		}
	};

	return (
		<form
			className="space-y-6"
			onSubmit={(event) => {
				event.preventDefault();
				void pay();
			}}
		>
			<div className="space-y-2">
				<Label htmlFor={countryId}>{tl("Pays du portefeuille mobile money", "Mobile Money Wallet Country")}</Label>
				<select
					id={countryId}
					className="h-9 w-full max-w-sm rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
					value={country}
					onChange={(event) => setCountry(event.target.value)}
				>
					{page.countries.map((entry) => (
						<option key={entry.code} value={entry.code}>
							{getLocale() === "en" ? entry.name.en : entry.name.fr} ({entry.currency})
						</option>
					))}
				</select>
				{providerInfo && (
					<p className="text-sm text-muted-foreground">
						{tl("Portefeuilles acceptés :", "Accepted wallets:")} {providerInfo.wallets.join(", ")}
					</p>
				)}
			</div>

			<fieldset className="space-y-2">
				<legend className="text-sm font-medium">{tl("Offre", "Plan")}</legend>
				<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
					{PLAN_KEYS.map((key) => (
						<PlanOption
							key={key}
							plan={key}
							selected={plan === key}
							monthly={selected ? prepaidAmount(key, 1, selected.currency) : null}
							currency={selected?.currency ?? "XOF"}
							onSelect={() => setPlan(key)}
						/>
					))}
				</div>
			</fieldset>

			<div className="space-y-2">
				<p className="text-sm font-medium">{tl("Durée payée d’avance", "Prepaid Period")}</p>
				<ChoiceGroup
					label={tl("Durée payée d’avance", "Prepaid period")}
					value={months}
					options={PREPAID_MONTHS.map((value) => ({ value, label: monthsLabel(value) }))}
					onChange={setMonths}
				/>
			</div>

			{selected && amount !== null && (
				<Summary amount={amount} currency={selected.currency} plan={plan} months={months} ends={ends} />
			)}

			{providerInfo && amount !== null && <WalletNotices wallets={providerInfo.walletDetails} amount={amount} />}

			{error && (
				<Alert variant="destructive">
					<AlertTitle>{tl("Le paiement n’a pas pu commencer", "The Payment Couldn’t Start")}</AlertTitle>
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}

			<PayFooter
				disabled={disabled || !selected || amount === null}
				busy={busy}
				price={amount !== null && selected ? cfa(amount, selected.currency) : null}
				providerLabel={providerInfo?.label ?? null}
			/>
		</form>
	);
}

/** Operators that are down, slow, or cannot take this amount, as pawaPay last reported them. */
function WalletNotices({ wallets, amount }: { wallets: WalletView[]; amount: number }) {
	const notices = wallets.flatMap((wallet) => {
		if (wallet.status === "CLOSED") {
			return [tl(`${wallet.name} est momentanément indisponible.`, `${wallet.name} is unavailable for now.`)];
		}
		if (wallet.maxAmount !== null && amount > wallet.maxAmount) {
			return [
				tl(
					`${wallet.name} n’accepte pas un montant aussi élevé : choisissez une durée plus courte ou un autre portefeuille.`,
					`${wallet.name} doesn’t accept an amount this large: choose a shorter period or another wallet.`,
				),
			];
		}
		if (wallet.status === "DELAYED") {
			return [
				tl(
					`${wallet.name} connaît des retards : la confirmation peut prendre plus longtemps.`,
					`${wallet.name} is running late: confirmation may take longer.`,
				),
			];
		}
		return [];
	});
	if (notices.length === 0) return null;
	return (
		<Alert>
			<AlertTitle>{tl("État des opérateurs", "Operator Status")}</AlertTitle>
			<AlertDescription>
				<ul className="list-disc space-y-1 pl-4">
					{notices.map((notice) => (
						<li key={notice}>{notice}</li>
					))}
				</ul>
			</AlertDescription>
		</Alert>
	);
}

function Summary({
	amount,
	currency,
	plan,
	months,
	ends,
}: {
	amount: number;
	currency: MobileMoneyCurrency;
	plan: PaidPlanKey;
	months: PrepaidMonths;
	ends: Date;
}) {
	return (
		<div className="space-y-1 rounded-md border bg-muted/40 p-4" aria-live="polite">
			<p className="text-2xl font-bold tabular-nums">{cfa(amount, currency)}</p>
			<p className="text-sm text-muted-foreground">
				{tl(
					`${PLANS[plan].name}, ${monthsLabel(months)}. Offre active jusqu’au ${formatDay(ends)}, sans renouvellement automatique.`,
					`${PLANS[plan].name}, ${monthsLabel(months)}. Plan active until ${formatDay(ends)}, with no automatic renewal.`,
				)}
			</p>
		</div>
	);
}

function PayFooter({
	disabled,
	busy,
	price,
	providerLabel,
}: {
	disabled: boolean;
	busy: boolean;
	price: string | null;
	providerLabel: string | null;
}) {
	const provider = providerLabel ?? tl("notre prestataire", "our provider");
	return (
		<div className="space-y-2">
			<Button type="submit" disabled={disabled}>
				{busy ? <Spinner /> : null}
				{price ? tl(`Payer ${price}`, `Pay ${price}`) : tl("Payer", "Pay")}
			</Button>
			<p className="max-w-2xl text-sm text-muted-foreground">
				{tl(
					`Vous allez sur la page sécurisée de ${provider} pour choisir votre portefeuille et confirmer sur votre téléphone. Mentazia ne voit jamais votre code secret. L’offre s’active dès que le prestataire nous confirme le paiement, en général en moins d’une minute. Sans renouvellement, le suivi continue ${PREPAID_GRACE_DAYS} jours après la fin, puis s’arrête (vos données restent consultables).`,
					`You go to ${provider}’s secure page to pick your wallet and confirm on your phone. Mentazia never sees your PIN. The plan starts as soon as the provider confirms the payment to us, usually within a minute. Without a renewal, tracking goes on for ${PREPAID_GRACE_DAYS} days after the end, then stops (your data stays readable).`,
				)}
			</p>
		</div>
	);
}

function PlanOption({
	plan,
	selected,
	monthly,
	currency,
	onSelect,
}: {
	plan: PaidPlanKey;
	selected: boolean;
	monthly: number | null;
	currency: MobileMoneyCurrency;
	onSelect: () => void;
}) {
	const definition = PLANS[plan];
	return (
		<button
			type="button"
			aria-pressed={selected}
			onClick={onSelect}
			className={cn(
				"flex cursor-pointer flex-col items-start gap-1 rounded-md border p-3 text-left text-sm transition-colors",
				selected ? "border-primary ring-1 ring-primary" : "hover:border-foreground/30",
			)}
		>
			<span className="flex w-full items-center justify-between font-semibold">
				{definition.name}
				{selected && <span className="text-xs font-medium text-primary">{tl("Choisie", "Selected")}</span>}
			</span>
			{monthly !== null && (
				<span className="tabular-nums">
					{cfa(monthly, currency)} {tl("/mois", "/month")}
				</span>
			)}
			<span className="text-muted-foreground">
				{tl(
					`${definition.maxBrands} marque${definition.maxBrands > 1 ? "s" : ""} · ${definition.maxPrompts} prompts`,
					`${definition.maxBrands} brand${definition.maxBrands > 1 ? "s" : ""} · ${definition.maxPrompts} prompts`,
				)}
			</span>
		</button>
	);
}
