import { IconRefresh, IconUpload } from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { getLocale, tl } from "@workspace/i18n";
import { issueMessage } from "@workspace/lib/agentic/copy";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Switch } from "@workspace/ui/components/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";
import { CopyField } from "@/components/copy-button";
import { type AgentsPageData, refreshFeedFn, saveFeedSettingsFn } from "@/server/agentic-fn";

type Feed = AgentsPageData["feed"];
type Row = AgentsPageData["rows"][number];

const SOURCES = ["auto", "shopify", "woocommerce", "jsonld", "csv"] as const;
type Source = (typeof SOURCES)[number];
const MAX_CSV_BYTES = 2_000_000;
const SHOWN_ISSUES = 3;

function sourceLabel(source: string): string {
	const labels: Record<Source, () => string> = {
		auto: () => tl("Détection automatique", "Detect Automatically"),
		shopify: () => "Shopify",
		woocommerce: () => "WooCommerce",
		jsonld: () => tl("Pages du site (données structurées)", "Site Pages (Structured Data)"),
		csv: () => tl("Fichier CSV", "CSV File"),
	};
	return labels[source as Source]?.() ?? source;
}

interface FormState {
	enabled: boolean;
	source: Source;
	sourceUrl: string;
	sellerName: string;
	storeCountry: string;
	targetCountries: string;
	currency: string;
	shippingPrice: string;
	returns: "unknown" | "yes" | "no";
	returnDays: string;
	returnPolicyUrl: string;
	privacyUrl: string;
	termsUrl: string;
}

const RETURNS: Record<FormState["returns"], boolean | null> = { unknown: null, yes: true, no: false };
const RETURN_CHOICE: Record<string, FormState["returns"]> = { true: "yes", false: "no" };

function initialState(feed: Feed): FormState {
	return {
		enabled: feed.enabled,
		source: (SOURCES as readonly string[]).includes(feed.source) ? (feed.source as Source) : "auto",
		sourceUrl: feed.sourceUrl,
		sellerName: feed.sellerName,
		storeCountry: feed.storeCountry,
		targetCountries: feed.targetCountries.join(", "),
		currency: feed.currency,
		shippingPrice: feed.shippingPrice,
		returns: RETURN_CHOICE[String(feed.acceptsReturns)] ?? "unknown",
		returnDays: feed.returnDays?.toString() ?? "",
		returnPolicyUrl: feed.returnPolicyUrl,
		privacyUrl: feed.privacyUrl,
		termsUrl: feed.termsUrl,
	};
}

function TextField(props: {
	id: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	hint?: string;
	disabled: boolean;
	type?: string;
}) {
	return (
		<div className="space-y-1.5">
			<Label htmlFor={props.id}>{props.label}</Label>
			<Input
				id={props.id}
				type={props.type ?? "text"}
				value={props.value}
				disabled={props.disabled}
				aria-describedby={props.hint ? `${props.id}-hint` : undefined}
				onChange={(event) => props.onChange(event.target.value)}
			/>
			{props.hint && (
				<p id={`${props.id}-hint`} className="text-xs text-muted-foreground">
					{props.hint}
				</p>
			)}
		</div>
	);
}

function SettingsCard({ brandId, feed, isAdmin }: { brandId: string; feed: Feed; isAdmin: boolean }) {
	const queryClient = useQueryClient();
	const [form, setForm] = useState<FormState>(() => initialState(feed));
	const set =
		<K extends keyof FormState>(key: K) =>
		(value: FormState[K]) =>
			setForm((current) => ({ ...current, [key]: value }));
	const save = useMutation({
		mutationFn: () =>
			saveFeedSettingsFn({
				data: {
					brandId,
					enabled: form.enabled,
					source: form.source,
					sourceUrl: form.sourceUrl.trim(),
					sellerName: form.sellerName,
					storeCountry: form.storeCountry,
					targetCountries: form.targetCountries
						.split(",")
						.map((code) => code.trim())
						.filter(Boolean),
					currency: form.currency,
					shippingPrice: form.shippingPrice.trim(),
					acceptsReturns: RETURNS[form.returns],
					returnDays: form.returnDays ? Number(form.returnDays) : null,
					returnPolicyUrl: form.returnPolicyUrl.trim(),
					privacyUrl: form.privacyUrl.trim(),
					termsUrl: form.termsUrl.trim(),
				},
			}),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents", brandId] }),
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		save.mutate();
	};
	const disabled = !isAdmin;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Réglages du flux", "Feed Settings")}</CardTitle>
				<CardDescription>
					{tl(
						"Ce qui manque aux fiches de votre boutique (pays, livraison, retours) est complété avec ces valeurs.",
						"Whatever your shop’s product data leaves out (country, shipping, returns) is filled in with these values.",
					)}
					{!isAdmin &&
						` ${tl("Seul un administrateur de la marque peut les modifier.", "Only a brand admin can change them.")}`}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<form onSubmit={submit} className="space-y-6">
					<div className="flex items-center gap-3">
						<Switch id="feed-enabled" checked={form.enabled} disabled={disabled} onCheckedChange={set("enabled")} />
						<Label htmlFor="feed-enabled">{tl("Publier le flux", "Publish the Feed")}</Label>
					</div>
					<div className="grid gap-4 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="feed-source">{tl("Source des produits", "Product Source")}</Label>
							<Select value={form.source} disabled={disabled} onValueChange={(value) => set("source")(value as Source)}>
								<SelectTrigger id="feed-source" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{SOURCES.map((source) => (
										<SelectItem key={source} value={source}>
											{sourceLabel(source)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<TextField
							id="feed-source-url"
							label={tl("Adresse de la boutique", "Shop Address")}
							value={form.sourceUrl}
							onChange={set("sourceUrl")}
							disabled={disabled}
							hint={tl("Vide : le site de la marque.", "Empty: the brand’s website.")}
						/>
						<TextField
							id="feed-seller"
							label={tl("Nom du vendeur", "Seller Name")}
							value={form.sellerName}
							onChange={set("sellerName")}
							disabled={disabled}
						/>
						<TextField
							id="feed-currency"
							label={tl("Devise par défaut", "Default Currency")}
							value={form.currency}
							onChange={set("currency")}
							disabled={disabled}
							hint={tl("Code à trois lettres : XOF, EUR, MAD…", "Three-letter code: XOF, EUR, USD…")}
						/>
						<TextField
							id="feed-store-country"
							label={tl("Pays de la boutique", "Store Country")}
							value={form.storeCountry}
							onChange={set("storeCountry")}
							disabled={disabled}
							hint={tl("Code à deux lettres : SN, CI, FR…", "Two-letter code: SN, CI, FR…")}
						/>
						<TextField
							id="feed-target-countries"
							label={tl("Pays de livraison", "Countries Served")}
							value={form.targetCountries}
							onChange={set("targetCountries")}
							disabled={disabled}
							hint={tl("Séparés par des virgules : SN, CI, ML", "Comma-separated: SN, CI, ML")}
						/>
						<TextField
							id="feed-shipping"
							label={tl("Frais de livraison", "Shipping Price")}
							value={form.shippingPrice}
							onChange={set("shippingPrice")}
							disabled={disabled}
							hint={tl(
								"Montant et devise, par exemple « 2000 XOF ». 0 si gratuite.",
								"Amount and currency, e.g. “4.90 EUR”. 0 if free.",
							)}
						/>
						<div className="space-y-1.5">
							<Label htmlFor="feed-returns">{tl("Retours acceptés", "Returns Accepted")}</Label>
							<Select
								value={form.returns}
								disabled={disabled}
								onValueChange={(value) => set("returns")(value as FormState["returns"])}
							>
								<SelectTrigger id="feed-returns" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="unknown">{tl("Non précisé", "Not Stated")}</SelectItem>
									<SelectItem value="yes">{tl("Oui", "Yes")}</SelectItem>
									<SelectItem value="no">{tl("Non", "No")}</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<TextField
							id="feed-return-days"
							type="number"
							label={tl("Délai de retour (jours)", "Return Window (Days)")}
							value={form.returnDays}
							onChange={set("returnDays")}
							disabled={disabled || form.returns !== "yes"}
						/>
						<TextField
							id="feed-return-url"
							label={tl("Page des retours", "Returns Page")}
							value={form.returnPolicyUrl}
							onChange={set("returnPolicyUrl")}
							disabled={disabled}
						/>
						<TextField
							id="feed-terms-url"
							label={tl("Conditions générales de vente", "Terms of Sale")}
							value={form.termsUrl}
							onChange={set("termsUrl")}
							disabled={disabled}
						/>
						<TextField
							id="feed-privacy-url"
							label={tl("Politique de confidentialité", "Privacy Policy")}
							value={form.privacyUrl}
							onChange={set("privacyUrl")}
							disabled={disabled}
						/>
					</div>
					{save.error && (
						<p role="alert" className="text-sm text-destructive">
							{save.error.message}
						</p>
					)}
					{save.isSuccess && <p className="text-sm text-green-700">{tl("Réglages enregistrés.", "Settings saved.")}</p>}
					{isAdmin && (
						<Button type="submit" disabled={save.isPending}>
							{tl("Enregistrer les réglages", "Save Settings")}
						</Button>
					)}
				</form>
			</CardContent>
		</Card>
	);
}

function ImportCard({ brandId, feed, isAdmin }: { brandId: string; feed: Feed; isAdmin: boolean }) {
	const queryClient = useQueryClient();
	const [csvError, setCsvError] = useState<string | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);
	const refresh = useMutation({
		mutationFn: (csv?: string) => refreshFeedFn({ data: { brandId, csv } }),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agents", brandId] }),
	});
	const upload = async (event: ChangeEvent<HTMLInputElement>) => {
		const input = event.currentTarget;
		const file = input.files?.[0];
		// Cleared so choosing the same file again re-imports it.
		input.value = "";
		if (!file) return;
		if (file.size > MAX_CSV_BYTES) {
			setCsvError(tl("Fichier trop lourd (2 Mo au plus).", "File too large (2 MB at most)."));
			return;
		}
		setCsvError(null);
		refresh.mutate(await file.text());
	};
	const stats = feed.stats;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Import des produits", "Product Import")}</CardTitle>
				<CardDescription>
					{feed.source === "csv"
						? tl(
								"Colonnes reconnues : id, title, description, link, image_link, price, availability, brand, gtin… (ou leurs équivalents français). Séparateur virgule, point-virgule ou tabulation.",
								"Recognized columns: id, title, description, link, image_link, price, availability, brand, gtin… Comma, semicolon or tab separated.",
							)
						: tl(
								"Le flux est relu chaque nuit depuis votre boutique. Vous pouvez aussi le mettre à jour maintenant.",
								"The feed is read again from your shop every night. You can also update it now.",
							)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{isAdmin && (
					<div className="flex flex-wrap gap-2">
						{feed.source === "csv" ? (
							<>
								<input
									ref={fileInput}
									id="feed-csv"
									type="file"
									accept=".csv,.tsv,text/csv,text/tab-separated-values"
									className="sr-only"
									tabIndex={-1}
									aria-hidden="true"
									onChange={upload}
								/>
								<Button variant="outline" disabled={refresh.isPending} onClick={() => fileInput.current?.click()}>
									<IconUpload />
									{tl("Importer un fichier CSV", "Import a CSV File")}
								</Button>
							</>
						) : (
							<Button variant="outline" onClick={() => refresh.mutate(undefined)} disabled={refresh.isPending}>
								<IconRefresh className={refresh.isPending ? "animate-spin" : undefined} />
								{tl("Mettre à jour le flux", "Update the Feed")}
							</Button>
						)}
					</div>
				)}
				{(refresh.error || csvError) && (
					<p role="alert" className="text-sm text-destructive">
						{csvError ?? refresh.error?.message}
					</p>
				)}
				{feed.error && !refresh.error && (
					<p className="text-sm text-amber-700">
						{tl(
							"La dernière mise à jour a échoué ; le flux précédent reste publié.",
							"The last update failed; the previous feed stays published.",
						)}
					</p>
				)}
				{stats ? (
					<p className="text-sm">
						{tl(
							`${stats.valid} produits publiés sur ${stats.total} (dont ${stats.withWarnings} avec des points à améliorer), ${stats.rejected} refusés. Source : ${sourceLabel(stats.source)}.`,
							`${stats.valid} of ${stats.total} products published (${stats.withWarnings} with things to improve), ${stats.rejected} rejected. Source: ${sourceLabel(stats.source)}.`,
						)}
						{feed.refreshedAt && (
							<span className="block text-xs text-muted-foreground">
								{tl("Mis à jour le", "Updated on")}{" "}
								{new Date(feed.refreshedAt).toLocaleString(getLocale() === "en" ? "en-US" : "fr-FR")}
							</span>
						)}
					</p>
				) : (
					<p className="text-sm text-muted-foreground">
						{tl("Aucun produit importé pour l’instant.", "No products imported yet.")}
					</p>
				)}
			</CardContent>
		</Card>
	);
}

function AddressesCard({ feed }: { feed: Feed }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Adresses du flux et soumission", "Feed Addresses and Submission")}</CardTitle>
				<CardDescription>
					{feed.enabled
						? tl(
								"Ces adresses sont stables : soumettez-les une fois, elles suivent vos mises à jour.",
								"These addresses are stable: submit them once, they follow your updates.",
							)
						: tl(
								"Le flux n’est pas publié : ces adresses répondent « introuvable » tant que vous ne l’activez pas.",
								"The feed isn’t published: these addresses answer “not found” until you turn it on.",
							)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="space-y-2">
					<p className="text-sm font-medium">
						{tl("ChatGPT (spécification OpenAI)", "ChatGPT (OpenAI Specification)")}
					</p>
					<CopyField value={feed.urls.jsonl} label={tl("Flux JSON Lines", "JSON Lines feed")} />
					<CopyField value={feed.urls.tsv} label={tl("Flux TSV", "TSV feed")} />
					<CopyField value={feed.urls.json} label={tl("Flux JSON", "JSON feed")} />
					<p className="text-sm text-muted-foreground">
						{tl(
							"Dans le Business Hub de ChatGPT (chatgpt.com/business-hub), vérifiez votre entreprise puis choisissez « URL hébergée » et collez l’adresse JSON Lines. Le paiement intégré à ChatGPT demande en plus une intégration Agentic Commerce Protocol : ce flux reste en mode « découverte ».",
							"In ChatGPT’s Business Hub (chatgpt.com/business-hub), verify your business, choose “hosted URL” and paste the JSON Lines address. Checkout inside ChatGPT also needs an Agentic Commerce Protocol integration: this feed stays in “discovery” mode.",
						)}
					</p>
				</div>
				<div className="space-y-2">
					<p className="text-sm font-medium">Google Merchant Center</p>
					<CopyField value={feed.urls.xml} label={tl("Flux Google Merchant", "Google Merchant feed")} />
					<p className="text-sm text-muted-foreground">
						{tl(
							"Dans Merchant Center : Produits › Ajouter des produits › Ajouter un fichier › « Ajouter une URL de fichier », avec une récupération quotidienne. Les fiches servent aussi à AI Mode et Gemini.",
							"In Merchant Center: Products › Add products › Add a file › “Add a file link”, fetched daily. Listings also feed AI Mode and Gemini.",
						)}
					</p>
				</div>
			</CardContent>
		</Card>
	);
}

function RecommendedCard({ recommended }: { recommended: AgentsPageData["recommended"] }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Vos produits recommandés par les IA", "Your Products Recommended by AI")}</CardTitle>
				<CardDescription>
					{tl(
						"Produits du flux que les réponses suivies (page Achats IA) ont recommandés ces 30 derniers jours.",
						"Feed products the tracked answers (AI Shopping page) recommended in the last 30 days.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{recommended.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Aucun produit du flux n’a encore été recommandé. Ajoutez des questions d’achat dans vos prompts suivis pour le mesurer.",
							"No feed product has been recommended yet. Add shopping questions to your tracked prompts to measure it.",
						)}
					</p>
				) : (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Produit", "Product")}</TableHead>
								<TableHead className="text-right">{tl("Réponses", "Answers")}</TableHead>
								<TableHead className="text-right">{tl("Meilleure position", "Best Position")}</TableHead>
								<TableHead>{tl("Modèles", "Models")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{recommended.map((product) => (
								<TableRow key={product.itemId}>
									<TableCell>
										<a href={product.url} target="_blank" rel="noreferrer" className="hover:underline">
											{product.title}
										</a>
									</TableCell>
									<TableCell className="text-right tabular-nums">{product.answers}</TableCell>
									<TableCell className="text-right tabular-nums">{product.bestPosition}</TableCell>
									<TableCell className="text-xs text-muted-foreground">{product.models.join(", ")}</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				)}
			</CardContent>
		</Card>
	);
}

function RowStatus({ row }: { row: Row }) {
	if (!row.valid) return <Badge variant="destructive">{tl("Refusé", "Rejected")}</Badge>;
	if (row.issues.length > 0) return <Badge variant="outline">{tl("À améliorer", "To Improve")}</Badge>;
	return (
		<Badge variant="secondary" className="text-green-700">
			{tl("Valide", "Valid")}
		</Badge>
	);
}

function ProductsCard({ rows }: { rows: Row[] }) {
	const [onlyIssues, setOnlyIssues] = useState(false);
	const shown = onlyIssues ? rows.filter((row) => row.issues.length > 0) : rows;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Produits du flux", "Feed Products")}</CardTitle>
				<CardDescription>
					{tl(
						"Chaque produit est vérifié champ par champ selon la spécification d’OpenAI. Un produit refusé n’est pas publié ; les autres le sont.",
						"Each product is checked field by field against OpenAI’s specification. A rejected product isn’t published; the others are.",
					)}
				</CardDescription>
				<div className="flex items-center gap-2 pt-2">
					<Switch id="feed-only-issues" checked={onlyIssues} onCheckedChange={setOnlyIssues} />
					<Label htmlFor="feed-only-issues">{tl("Seulement les produits à corriger", "Only Products to Fix")}</Label>
				</div>
			</CardHeader>
			<CardContent>
				{shown.length === 0 ? (
					<p className="text-sm text-muted-foreground">{tl("Aucun produit à afficher.", "No products to show.")}</p>
				) : (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Produit", "Product")}</TableHead>
								<TableHead>{tl("Prix", "Price")}</TableHead>
								<TableHead>{tl("Statut", "Status")}</TableHead>
								<TableHead>{tl("Points relevés", "Findings")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{shown.map((row) => (
								<TableRow key={row.itemId} className="align-top">
									<TableCell className="max-w-64">
										<span className="block truncate font-medium" title={row.item.title}>
											{row.item.title || row.itemId}
										</span>
										<span className="block truncate text-xs text-muted-foreground">{row.itemId}</span>
									</TableCell>
									<TableCell className="whitespace-nowrap tabular-nums">
										{row.item.sale_price ?? row.item.price}
									</TableCell>
									<TableCell>
										<RowStatus row={row} />
									</TableCell>
									<TableCell className="whitespace-normal text-xs">
										<ul className="space-y-1">
											{row.issues.slice(0, SHOWN_ISSUES).map((issue) => (
												<li
													key={`${issue.field}-${issue.code}`}
													className={issue.level === "error" ? "text-destructive" : undefined}
												>
													{issueMessage(issue)}
												</li>
											))}
											{row.issues.length > SHOWN_ISSUES && (
												<li className="text-muted-foreground">
													{tl(
														`et ${row.issues.length - SHOWN_ISSUES} autre(s)`,
														`and ${row.issues.length - SHOWN_ISSUES} more`,
													)}
												</li>
											)}
										</ul>
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				)}
			</CardContent>
		</Card>
	);
}

export function FeedTab({ brandId, data }: { brandId: string; data: AgentsPageData }) {
	return (
		<div className="space-y-6">
			<p className="max-w-2xl text-sm text-muted-foreground">
				{tl(
					"Un flux produits est un fichier de votre catalogue que ChatGPT et Google lisent pour proposer vos produits dans leurs réponses d’achat. Mentazia le fabrique depuis votre boutique et l’héberge à une adresse fixe.",
					"A product feed is a file of your catalog that ChatGPT and Google read to suggest your products in shopping answers. Mentazia builds it from your shop and hosts it at a fixed address.",
				)}
			</p>
			<div className="grid gap-6 lg:grid-cols-2">
				<ImportCard brandId={brandId} feed={data.feed} isAdmin={data.isAdmin} />
				<AddressesCard feed={data.feed} />
			</div>
			<RecommendedCard recommended={data.recommended} />
			<ProductsCard rows={data.rows} />
			<SettingsCard key={data.feed.refreshedAt ?? "new"} brandId={brandId} feed={data.feed} isAdmin={data.isAdmin} />
		</div>
	);
}
