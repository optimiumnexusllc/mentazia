import {
	COUNTRY_NAMES,
	isCheckoutUrl,
	MOBILE_MONEY_PROVIDER_LABELS,
	type MobileMoneyProviderId,
} from "@workspace/config/mobile-money";
import { getLocale, tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Spinner } from "@workspace/ui/components/spinner";
import { Textarea } from "@workspace/ui/components/textarea";
import { useId, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import {
	type AdminProviderView,
	rotateMobileMoneyWebhookFn,
	saveMobileMoneyProviderFn,
	setMobileMoneyProviderEnabledFn,
	startMobileMoneyTestPaymentFn,
	testMobileMoneyProviderFn,
} from "@/server/mobile-money-admin-fn";
import { ConfirmDialog } from "./confirm-dialog";
import { PawaPayAccountSection, PawaPaySigningSection } from "./pawapay-sections";

const FIELDS: Record<MobileMoneyProviderId, { key: string; label: () => string; help: () => string }[]> = {
	pawapay: [
		{
			key: "apiToken",
			label: () => tl("Jeton d’API", "API Token"),
			help: () =>
				tl(
					"pawaPay › Configuration système › Jetons d’API. Un jeton du bac à sable pour « Sandbox », un jeton de production pour « Production ». Chiffré, jamais réaffiché.",
					"pawaPay › System configuration › API tokens. A sandbox token for “Sandbox”, a production token for “Production”. Encrypted, never shown again.",
				),
		},
	],
	flutterwave: [
		{
			key: "secretKey",
			label: () => tl("Clé secrète", "Secret Key"),
			help: () => tl("FLWSECK_TEST-… en test, FLWSECK-… en live.", "FLWSECK_TEST-… for test, FLWSECK-… for live."),
		},
		{
			key: "secretHash",
			label: () => tl("Secret hash des webhooks", "Webhook Secret Hash"),
			help: () =>
				tl(
					"Une valeur longue et aléatoire, saisie à l’identique dans Paramètres › Webhooks de Flutterwave.",
					"A long random value, entered identically under Settings › Webhooks in Flutterwave.",
				),
		},
	],
	cinetpay: [
		{
			key: "apiKey",
			label: () => tl("Clé API (apikey)", "API Key"),
			help: () => tl("Menu Intégrations de CinetPay.", "CinetPay Integrations menu."),
		},
		{
			key: "siteId",
			label: () => tl("Identifiant du site (site_id)", "Site ID"),
			help: () => tl("Menu Intégrations de CinetPay.", "CinetPay Integrations menu."),
		},
		{
			key: "secretKey",
			label: () => tl("Clé secrète (HMAC)", "Secret Key (HMAC)"),
			help: () => tl("Signe les notifications (en-tête x-token).", "Signs notifications (x-token header)."),
		},
	],
};

const TEST_AMOUNT = 100;

function countryName(code: string): string {
	const name = COUNTRY_NAMES[code];
	if (!name) return code;
	return getLocale() === "en" ? name.en : name.fr;
}

function roleOf(provider: MobileMoneyProviderId): string {
	return provider === "pawapay"
		? tl(
				"Prestataire principal : mobile money dans tous les pays ouverts sur le compte.",
				"Main provider: mobile money in every country open on the account.",
			)
		: tl(
				"En réserve, désactivé par défaut : seulement pour un pays que pawaPay ne couvre pas. Si les deux couvrent un pays, pawaPay est utilisé.",
				"Fallback, off by default: only for a country pawaPay doesn’t cover. Where both cover a country, pawaPay is used.",
			);
}

function modeLabel(config: AdminProviderView): string {
	if (config.provider === "pawapay") return config.mode === "live" ? "Production" : "Sandbox";
	return config.mode === "live" ? "Live" : "Test";
}

export function ProviderCard({ config, onChange }: { config: AdminProviderView; onChange: () => void }) {
	const label = MOBILE_MONEY_PROVIDER_LABELS[config.provider];
	const pawaPay = config.provider === "pawapay";
	return (
		<Card className={pawaPay ? "lg:col-span-2" : undefined}>
			<CardHeader>
				<CardTitle className="flex flex-wrap items-center gap-2">
					{label}
					{pawaPay && <Badge variant="secondary">{tl("Principal", "Main")}</Badge>}
					<Badge variant={config.mode === "live" ? "destructive" : "outline"}>{modeLabel(config)}</Badge>
					<Badge variant={config.enabled ? "secondary" : "outline"}>
						{config.enabled ? tl("Actif", "Active") : tl("Inactif", "Inactive")}
					</Badge>
				</CardTitle>
				<CardDescription>
					<span className="block">{roleOf(config.provider)}</span>
					{config.configured
						? tl(`Clés enregistrées : ${config.credentialHint}`, `Stored keys: ${config.credentialHint}`)
						: tl("Aucune clé enregistrée.", "No keys stored.")}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				<ProviderForm config={config} onChange={onChange} />
				<ConnectionControls config={config} onChange={onChange} />
				{pawaPay && <PawaPayAccountSection config={config} onChange={onChange} />}
				{config.webhookUrl && <WebhookSection config={config} webhookUrl={config.webhookUrl} onChange={onChange} />}
				{pawaPay && config.configured && <PawaPaySigningSection config={config} onChange={onChange} />}
				{config.configured && (
					<TestPayment provider={config.provider} countries={config.countries} live={config.mode === "live"} />
				)}
			</CardContent>
		</Card>
	);
}

function ProviderForm({ config, onChange }: { config: AdminProviderView; onChange: () => void }) {
	const formId = useId();
	const [credentials, setCredentials] = useState<Record<string, string>>({});
	const [countries, setCountries] = useState<string[]>(config.countries);
	const [mode, setMode] = useState(config.mode);
	const [testOrganizations, setTestOrganizations] = useState(config.testOrganizationIds.join("\n"));
	const [confirming, setConfirming] = useState(false);
	const typedCredentials = Object.values(credentials).some((value) => value.trim());
	const label = MOBILE_MONEY_PROVIDER_LABELS[config.provider];

	const save = async (confirmText: string) => {
		await saveMobileMoneyProviderFn({
			data: {
				provider: config.provider,
				mode,
				countries,
				credentials: typedCredentials ? credentials : null,
				testOrganizationIds: testOrganizations
					.split(/[\s,]+/)
					.map((entry) => entry.trim())
					.filter(Boolean),
				confirmText,
			},
		});
		setCredentials({});
		onChange();
	};

	return (
		<form
			id={formId}
			className="space-y-4"
			autoComplete="off"
			onSubmit={(event) => {
				event.preventDefault();
				setConfirming(true);
			}}
		>
			{FIELDS[config.provider].map((field) => (
				<div key={field.key} className="space-y-1">
					<Label htmlFor={`${formId}-${field.key}`}>{field.label()}</Label>
					<Input
						id={`${formId}-${field.key}`}
						type={field.key === "siteId" ? "text" : "password"}
						autoComplete="off"
						placeholder={config.configured ? tl("Inchangé si vide", "Unchanged if empty") : ""}
						value={credentials[field.key] ?? ""}
						onChange={(event) => setCredentials({ ...credentials, [field.key]: event.target.value })}
					/>
					<p className="text-xs text-muted-foreground">{field.help()}</p>
				</div>
			))}
			{config.provider !== "flutterwave" && (
				<ModeChoice name={`${formId}-mode`} mode={mode} pawaPay={config.provider === "pawapay"} onChange={setMode} />
			)}
			{config.provider !== "pawapay" && (
				<CountryChoice supported={config.supportedCountries} countries={countries} onChange={setCountries} />
			)}
			<div className="space-y-1">
				<Label htmlFor={`${formId}-test-orgs`}>{tl("Organisations de test", "Test Organizations")}</Label>
				<Textarea
					id={`${formId}-test-orgs`}
					rows={2}
					value={testOrganizations}
					onChange={(event) => setTestOrganizations(event.target.value)}
				/>
				<p className="text-xs text-muted-foreground">
					{tl(
						"Identifiants d’organisation, un par ligne. En mode test (sandbox), seules ces organisations voient ce prestataire, car les paiements de test se confirment seuls ; leurs paiements de test activent l’offre. Ignoré en mode live (production).",
						"Organization IDs, one per line. In test mode (sandbox) only these organizations see this provider, since test payments confirm by themselves; their test payments start the plan. Ignored in live mode (production).",
					)}
				</p>
			</div>
			<Button type="submit" size="sm">
				{tl("Enregistrer", "Save")}
			</Button>
			<ConfirmDialog
				open={confirming}
				title={tl(`Enregistrer ${label}`, `Save ${label}`)}
				description={tl(
					"Changer les clés ou le mode désactive le prestataire jusqu’à un nouveau test réussi.",
					"Changing the keys or the mode disables the provider until a new test passes.",
				)}
				subject={config.provider}
				live={mode === "live"}
				actionLabel={tl("Enregistrer", "Save")}
				onConfirm={save}
				onClose={() => setConfirming(false)}
			/>
		</form>
	);
}

function ModeChoice({
	name,
	mode,
	pawaPay,
	onChange,
}: {
	name: string;
	mode: "test" | "live";
	pawaPay: boolean;
	onChange: (mode: "test" | "live") => void;
}) {
	const labels = pawaPay
		? { test: tl("Sandbox", "Sandbox"), live: tl("Production (argent réel)", "Production (real money)") }
		: { test: tl("Test", "Test"), live: tl("Live (argent réel)", "Live (real money)") };
	return (
		<fieldset className="space-y-1">
			<legend className="text-sm font-medium">{tl("Mode du compte", "Account Mode")}</legend>
			{(["test", "live"] as const).map((value) => (
				<label key={value} className="mr-4 inline-flex items-center gap-2 text-sm">
					<input type="radio" name={name} checked={mode === value} onChange={() => onChange(value)} />
					{labels[value]}
				</label>
			))}
		</fieldset>
	);
}

function CountryChoice({
	supported,
	countries,
	onChange,
}: {
	supported: string[];
	countries: string[];
	onChange: (countries: string[]) => void;
}) {
	return (
		<fieldset className="space-y-1">
			<legend className="text-sm font-medium">
				{tl("Pays ouverts sur votre compte", "Countries Open on Your Account")}
			</legend>
			<div className="flex flex-wrap gap-x-4 gap-y-1">
				{supported.map((code) => (
					<label key={code} className="inline-flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={countries.includes(code)}
							onChange={(event) =>
								onChange(event.target.checked ? [...countries, code] : countries.filter((entry) => entry !== code))
							}
						/>
						{countryName(code)}
					</label>
				))}
			</div>
		</fieldset>
	);
}

function testSummary(config: AdminProviderView): string {
	if (!config.testedAt) {
		return tl(
			"Jamais testé : un prestataire ne peut être activé qu’après un test réussi.",
			"Never tested: a provider can be enabled only after a successful test.",
		);
	}
	const when = new Date(config.testedAt).toLocaleString(getLocale() === "en" ? "en-GB" : "fr-FR");
	return config.testOk
		? tl(`Dernier test réussi (${when})`, `Last test passed (${when})`)
		: tl(`Dernier test échoué (${when})`, `Last test failed (${when})`);
}

function ConnectionControls({ config, onChange }: { config: AdminProviderView; onChange: () => void }) {
	const label = MOBILE_MONEY_PROVIDER_LABELS[config.provider];
	const [testing, setTesting] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const shown = message ?? config.testMessage;

	const test = async () => {
		setTesting(true);
		setMessage(null);
		try {
			const result = await testMobileMoneyProviderFn({ data: { provider: config.provider } });
			setMessage(result.testMessage);
			onChange();
		} catch (cause) {
			setMessage(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setTesting(false);
		}
	};

	const toggle = async (confirmText: string) => {
		await setMobileMoneyProviderEnabledFn({
			data: { provider: config.provider, enabled: !config.enabled, confirmText },
		});
		onChange();
	};

	return (
		<div className="space-y-3 border-t pt-4">
			<div className="flex flex-wrap items-center gap-2">
				<Button size="sm" variant="outline" disabled={!config.configured || testing} onClick={() => void test()}>
					{testing ? <Spinner /> : null}
					{tl("Tester la connexion", "Test Connection")}
				</Button>
				<Button
					size="sm"
					variant={config.enabled ? "outline" : "default"}
					disabled={!config.configured || (!config.enabled && (!config.testOk || config.mode !== "live"))}
					onClick={() => setConfirming(true)}
				>
					{config.enabled ? tl("Désactiver", "Disable") : tl("Activer", "Enable")}
				</Button>
				<span className="text-sm text-muted-foreground">{testSummary(config)}</span>
			</div>
			{config.mode !== "live" && (
				<p className="text-xs text-muted-foreground">
					{tl(
						"Un compte de test ne peut pas être activé pour les clients : essayez-le avec « Paiement d’essai » ou les organisations de test.",
						"A test account can’t be enabled for customers: try it with “Test Payment” or the test organizations.",
					)}
				</p>
			)}
			{shown && (
				<Alert variant={config.testOk ? "default" : "destructive"}>
					<AlertDescription>{shown}</AlertDescription>
				</Alert>
			)}
			<ConfirmDialog
				open={confirming}
				title={
					config.enabled ? tl(`Désactiver ${label}`, `Disable ${label}`) : tl(`Activer ${label}`, `Enable ${label}`)
				}
				description={
					config.enabled
						? tl(
								"Les clients ne pourront plus payer avec ce prestataire.",
								"Customers will no longer be able to pay with this provider.",
							)
						: tl(
								"Les clients des pays ouverts pourront payer avec ce prestataire.",
								"Customers in the open countries will be able to pay with this provider.",
							)
				}
				subject={config.provider}
				live={config.mode === "live"}
				actionLabel={config.enabled ? tl("Désactiver", "Disable") : tl("Activer", "Enable")}
				destructive={config.enabled}
				onConfirm={toggle}
				onClose={() => setConfirming(false)}
			/>
		</div>
	);
}

function webhookHelp(provider: MobileMoneyProviderId): string {
	if (provider === "pawapay") {
		return tl(
			"À coller dans pawaPay › Configuration système › URL de callback, pour les dépôts et les remboursements (la même adresse pour les deux). Les callbacks signés y sont vérifiés avec la clé publique de pawaPay.",
			"Paste it in pawaPay › System configuration › Callback URLs, for deposits and refunds (the same address for both). Signed callbacks are checked there with pawaPay’s public key.",
		);
	}
	if (provider === "flutterwave") {
		return tl(
			"À coller dans Paramètres › Webhooks de Flutterwave.",
			"Paste it under Settings › Webhooks in Flutterwave.",
		);
	}
	return tl(
		"Envoyée automatiquement à CinetPay avec chaque paiement (notify_url).",
		"Sent to CinetPay automatically with each payment (notify_url).",
	);
}

function WebhookSection({
	config,
	webhookUrl,
	onChange,
}: {
	config: AdminProviderView;
	webhookUrl: string;
	onChange: () => void;
}) {
	const [confirming, setConfirming] = useState(false);
	const rotate = async (confirmText: string) => {
		await rotateMobileMoneyWebhookFn({ data: { provider: config.provider, confirmText } });
		onChange();
	};
	return (
		<div className="space-y-2 border-t pt-4">
			<p className="text-sm font-medium">{tl("Adresse des webhooks", "Webhook URL")}</p>
			<div className="flex items-center gap-2">
				<code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs">{webhookUrl}</code>
				<CopyButton value={webhookUrl} label={tl("Copier l’adresse", "Copy URL")} />
				<Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
					{tl("Changer l’adresse", "Rotate URL")}
				</Button>
			</div>
			<p className="text-xs text-muted-foreground">{webhookHelp(config.provider)}</p>
			<ConfirmDialog
				open={confirming}
				title={tl("Changer l’adresse des webhooks", "Rotate the Webhook URL")}
				description={tl(
					"L’ancienne adresse cessera aussitôt de fonctionner : mettez la nouvelle dans le tableau de bord du prestataire.",
					"The old address stops working at once: put the new one in the provider’s dashboard.",
				)}
				subject={config.provider}
				live={config.mode === "live"}
				actionLabel={tl("Changer", "Rotate")}
				onConfirm={rotate}
				onClose={() => setConfirming(false)}
			/>
		</div>
	);
}

/** A small real payment through the provider, end to end; it grants no plan. */
function TestPayment({
	provider,
	countries,
	live,
}: {
	provider: MobileMoneyProviderId;
	countries: string[];
	live: boolean;
}) {
	const id = useId();
	const [country, setCountry] = useState(countries[0] ?? "");
	const [amount, setAmount] = useState(String(TEST_AMOUNT));
	const [confirming, setConfirming] = useState(false);
	if (countries.length === 0) return null;
	const label = MOBILE_MONEY_PROVIDER_LABELS[provider];

	const start = async (confirmText: string) => {
		const { url } = await startMobileMoneyTestPaymentFn({
			data: { provider, country, amount: Number(amount), confirmText },
		});
		if (!isCheckoutUrl(url, provider)) {
			throw new Error(
				tl("Adresse de paiement inattendue : rien n’a été ouvert.", "Unexpected payment address: nothing was opened."),
			);
		}
		window.open(url, "_blank", "noopener");
	};

	return (
		<div className="space-y-2 border-t pt-4">
			<p className="text-sm font-medium">{tl("Paiement d’essai", "Test Payment")}</p>
			<p className="text-xs text-muted-foreground">
				{tl(
					"Ouvre la page de paiement du prestataire pour un petit montant, sans offre à la clé, et suit sa confirmation dans le tableau ci-dessous.",
					"Opens the provider’s payment page for a small amount, with no plan attached, and tracks its confirmation in the table below.",
				)}
			</p>
			<div className="flex flex-wrap items-end gap-2">
				<div className="space-y-1">
					<Label htmlFor={`${id}-country`}>{tl("Pays", "Country")}</Label>
					<select
						id={`${id}-country`}
						className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
						value={country}
						onChange={(event) => setCountry(event.target.value)}
					>
						{countries.map((code) => (
							<option key={code} value={code}>
								{countryName(code)}
							</option>
						))}
					</select>
				</div>
				<div className="space-y-1">
					<Label htmlFor={`${id}-amount`}>{tl("Montant (FCFA)", "Amount (CFA)")}</Label>
					<Input
						id={`${id}-amount`}
						className="w-28"
						type="number"
						min={TEST_AMOUNT}
						step={5}
						value={amount}
						onChange={(event) => setAmount(event.target.value)}
					/>
				</div>
				<Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
					{tl("Ouvrir le paiement d’essai", "Open Test Payment")}
				</Button>
			</div>
			<ConfirmDialog
				open={confirming}
				title={tl(`Paiement d’essai ${label}`, `${label} Test Payment`)}
				description={
					live
						? tl(
								`Compte live : ${amount} FCFA seront réellement débités du portefeuille utilisé. Le paiement n’accorde aucune offre ; remboursez-le ensuite si besoin.`,
								`Live account: ${amount} CFA will really be taken from the wallet used. The payment grants no plan; refund it afterwards if needed.`,
							)
						: tl(
								"Compte de test : aucun argent réel ne circule et le paiement n’accorde aucune offre.",
								"Test account: no real money moves and the payment grants no plan.",
							)
				}
				subject={provider}
				live={live}
				actionLabel={tl("Ouvrir", "Open")}
				onConfirm={start}
				onClose={() => setConfirming(false)}
			/>
		</div>
	);
}
