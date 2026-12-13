/**
 * The AI shopping report: how often tracked answers recommend products, whose
 * products they are, which come back, where they are sold and at what price.
 */

import { getLocale, tl } from "@workspace/i18n";
import type { OwnerShare, ProductOwner, ShoppingView, TopProduct } from "@workspace/lib/shopping/view";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Progress } from "@workspace/ui/components/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { cn } from "@workspace/ui/lib/utils";
import { getModelDisplayName } from "@/lib/utils";

const ISO_CURRENCY = /^[A-Z]{3}$/;
const PRICE_DECIMALS = 2;
const PERCENT = 100;
/** The view groups by day up to a month, by week beyond. */
const DAILY_UP_TO_DAYS = 31;

function locale(): string {
	return getLocale() === "en" ? "en-GB" : "fr-FR";
}

export function formatNumber(value: number): string {
	return new Intl.NumberFormat(locale()).format(value);
}

export function formatPercent(ratio: number | null): string {
	if (ratio === null) return "—";
	return new Intl.NumberFormat(locale(), { style: "percent", maximumFractionDigits: 0 }).format(ratio);
}

export function formatPrice(amount: number, currency: string | null): string {
	if (currency && ISO_CURRENCY.test(currency) && currency !== "XOF" && currency !== "XAF") {
		try {
			return new Intl.NumberFormat(locale(), {
				style: "currency",
				currency,
				maximumFractionDigits: PRICE_DECIMALS,
			}).format(amount);
		} catch {
			// An unknown code falls back to the amount and its label.
		}
	}
	const number = new Intl.NumberFormat(locale(), { maximumFractionDigits: PRICE_DECIMALS }).format(amount);
	return currency ? `${number} ${currency}` : number;
}

function priceRange(product: TopProduct): string {
	if (product.minPrice === null) return "—";
	const low = formatPrice(product.minPrice, product.currency);
	if (product.maxPrice === null || product.maxPrice === product.minPrice) return low;
	return `${low} – ${formatPrice(product.maxPrice, product.currency)}`;
}

const OWNER_STYLE: Record<ProductOwner, string> = {
	brand: "bg-emerald-100 text-emerald-900",
	competitor: "bg-amber-100 text-amber-900",
	other: "bg-muted text-muted-foreground",
};

export function OwnerBadge({ owner, name }: { owner: ProductOwner; name: string | null }) {
	const labels: Record<ProductOwner, () => string> = {
		brand: () => tl("Vous", "You"),
		competitor: () => name ?? tl("Concurrent", "Competitor"),
		other: () => tl("Autre marque", "Other brand"),
	};
	return (
		<span className={cn("rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", OWNER_STYLE[owner])}>
			{labels[owner]()}
		</span>
	);
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
	return (
		<Card>
			<CardContent className="space-y-1 pt-5">
				<p className="text-xs font-medium text-muted-foreground uppercase">{label}</p>
				<p className="text-3xl font-bold">{value}</p>
				{hint && <p className="text-xs text-muted-foreground">{hint}</p>}
			</CardContent>
		</Card>
	);
}

export function SummaryTiles({ view }: { view: ShoppingView }) {
	const brand = view.owners.find((row) => row.owner === "brand");
	return (
		<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
			<Tile
				label={tl("Réponses avec produits", "Answers With Products")}
				value={formatPercent(view.recommendationRate)}
				hint={tl(
					`${formatNumber(view.runsWithProducts)} sur ${formatNumber(view.analysedRuns)} réponses suivies`,
					`${formatNumber(view.runsWithProducts)} of ${formatNumber(view.analysedRuns)} tracked answers`,
				)}
			/>
			<Tile
				label={tl("Vos produits recommandés", "Your Products Recommended")}
				value={formatNumber(view.runsWithBrandProduct)}
				hint={tl("réponses citant au moins un de vos produits", "answers naming at least one of your products")}
			/>
			<Tile
				label={tl("Part de vos produits", "Your Share of Products")}
				value={formatPercent(brand?.share ?? 0)}
				hint={tl(
					`${formatNumber(brand?.count ?? 0)} sur ${formatNumber(view.productMentions)} produits recommandés`,
					`${formatNumber(brand?.count ?? 0)} of ${formatNumber(view.productMentions)} products recommended`,
				)}
			/>
			<Tile
				label={tl("Lus dans le texte", "Read From the Text")}
				value={formatPercent(view.textShare)}
				hint={tl(
					"Estimation prudente quand l’IA ne fournit pas de fiches produits",
					"A cautious estimate when the AI gives no product cards",
				)}
			/>
		</div>
	);
}

function ownerLabel(row: OwnerShare): string {
	if (row.owner === "other") return tl("Autres marques", "Other brands");
	return row.owner === "brand" ? tl(`${row.name} (vous)`, `${row.name} (you)`) : row.name;
}

export function OwnerShares({ owners }: { owners: OwnerShare[] }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Part des marques", "Share by Brand")}</CardTitle>
				<CardDescription>
					{tl(
						"À qui appartiennent les produits que les IA recommandent : votre marque, vos concurrents ou d’autres.",
						"Whose products AI assistants recommend: your brand, your competitors or others.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3">
				{owners.map((row) => (
					<div key={`${row.owner}:${row.name}`} className="space-y-1">
						<div className="flex justify-between gap-2 text-sm">
							<span className={cn(row.owner === "brand" && "font-semibold")}>{ownerLabel(row)}</span>
							<span className="tabular-nums">
								{formatPercent(row.share)} · {formatNumber(row.count)}
							</span>
						</div>
						<Progress value={Math.round(row.share * PERCENT)} aria-label={ownerLabel(row)} />
					</div>
				))}
			</CardContent>
		</Card>
	);
}

export function TopProducts({ products }: { products: TopProduct[] }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Produits les plus recommandés", "Most Recommended Products")}</CardTitle>
				<CardDescription>
					{tl(
						"Classés par nombre de réponses qui les citent, puis par position moyenne.",
						"Ranked by the number of answers naming them, then by average position.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="overflow-x-auto">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Produit", "Product")}</TableHead>
							<TableHead>{tl("Marque", "Brand")}</TableHead>
							<TableHead className="text-right">{tl("Réponses", "Answers")}</TableHead>
							<TableHead className="text-right">{tl("Position moy.", "Avg. Position")}</TableHead>
							<TableHead>{tl("Prix", "Price")}</TableHead>
							<TableHead>{tl("Marchands", "Merchants")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{products.map((product) => (
							<TableRow key={product.name}>
								<TableCell className="max-w-72">
									{product.url ? (
										<a
											href={product.url}
											target="_blank"
											rel="noopener noreferrer nofollow"
											className="font-medium underline-offset-4 hover:underline"
										>
											{product.name}
										</a>
									) : (
										<span className="font-medium">{product.name}</span>
									)}
									{product.fromText && (
										<span className="ml-2 text-xs text-muted-foreground">
											{tl("(lu dans le texte)", "(from the text)")}
										</span>
									)}
								</TableCell>
								<TableCell>
									<OwnerBadge owner={product.owner} name={product.competitorName ?? product.productBrand} />
								</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(product.answers)}</TableCell>
								<TableCell className="text-right tabular-nums">{product.avgPosition.toFixed(1)}</TableCell>
								<TableCell className="whitespace-nowrap tabular-nums">{priceRange(product)}</TableCell>
								<TableCell className="text-sm text-muted-foreground">{product.merchants.join(", ") || "—"}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}

export function Merchants({ view }: { view: ShoppingView }) {
	if (view.merchants.length === 0) return null;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Marchands", "Merchants")}</CardTitle>
				<CardDescription>
					{tl("Où les IA envoient acheter les produits recommandés.", "Where AI assistants send people to buy.")}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Marchand", "Merchant")}</TableHead>
							<TableHead className="text-right">{tl("Recommandations", "Recommendations")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{view.merchants.map((merchant) => (
							<TableRow key={merchant.name}>
								<TableCell>
									<span className="mr-2">{merchant.name}</span>
									{merchant.owner !== "other" && <OwnerBadge owner={merchant.owner} name={merchant.name} />}
								</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(merchant.count)}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}

function formatPeriod(start: string, days: number): string {
	const date = new Date(`${start}T00:00:00Z`);
	const label = date.toLocaleDateString(locale(), { day: "numeric", month: "short", timeZone: "UTC" });
	return days > DAILY_UP_TO_DAYS ? tl(`Semaine du ${label}`, `Week of ${label}`) : label;
}

export function Trend({ view }: { view: ShoppingView }) {
	const points = view.trend.filter((point) => point.runs > 0);
	if (points.length === 0) return null;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Évolution", "Trend")}</CardTitle>
			</CardHeader>
			<CardContent className="overflow-x-auto">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{tl("Période", "Period")}</TableHead>
							<TableHead className="text-right">{tl("Réponses", "Answers")}</TableHead>
							<TableHead className="text-right">{tl("Avec produits", "With Products")}</TableHead>
							<TableHead className="text-right">{tl("Vos produits", "Your Products")}</TableHead>
							<TableHead className="text-right">{tl("Produits concurrents", "Competitor Products")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{points.map((point) => (
							<TableRow key={point.start}>
								<TableCell>{formatPeriod(point.start, view.days)}</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(point.runs)}</TableCell>
								<TableCell className="text-right tabular-nums">
									{formatNumber(point.withProducts)} ({formatPercent(point.withProducts / point.runs)})
								</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(point.brandProducts)}</TableCell>
								<TableCell className="text-right tabular-nums">{formatNumber(point.competitorProducts)}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</CardContent>
		</Card>
	);
}

export function ByModelAndPrompt({ view }: { view: ShoppingView }) {
	return (
		<div className="grid gap-4 lg:grid-cols-2">
			<Card>
				<CardHeader>
					<CardTitle>{tl("Par IA", "By AI")}</CardTitle>
				</CardHeader>
				<CardContent>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("IA", "AI")}</TableHead>
								<TableHead className="text-right">{tl("Réponses", "Answers")}</TableHead>
								<TableHead className="text-right">{tl("Avec produits", "With Products")}</TableHead>
								<TableHead className="text-right">{tl("Avec les vôtres", "With Yours")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{view.models.map((row) => (
								<TableRow key={row.key}>
									<TableCell>{getModelDisplayName(row.key)}</TableCell>
									<TableCell className="text-right tabular-nums">{formatNumber(row.runs)}</TableCell>
									<TableCell className="text-right tabular-nums">
										{formatPercent(row.withProducts / row.runs)}
									</TableCell>
									<TableCell className="text-right tabular-nums">{formatNumber(row.brandProducts)}</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle>{tl("Prompts qui déclenchent des produits", "Prompts That Trigger Products")}</CardTitle>
				</CardHeader>
				<CardContent>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Prompt", "Prompt")}</TableHead>
								<TableHead className="text-right">{tl("Avec produits", "With Products")}</TableHead>
								<TableHead className="text-right">{tl("Avec les vôtres", "With Yours")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{view.prompts.map((row) => (
								<TableRow key={row.key}>
									<TableCell className="max-w-80 truncate" title={row.label}>
										{row.label || "—"}
									</TableCell>
									<TableCell className="text-right tabular-nums">{formatNumber(row.withProducts)}</TableCell>
									<TableCell className="text-right tabular-nums">{formatNumber(row.brandProducts)}</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</CardContent>
			</Card>
		</div>
	);
}

export function ShoppingReport({ view }: { view: ShoppingView }) {
	return (
		<div className="space-y-6">
			<SummaryTiles view={view} />
			<div className="grid gap-4 lg:grid-cols-3">
				<div className="lg:col-span-1">
					<OwnerShares owners={view.owners} />
				</div>
				<div className="lg:col-span-2">
					<Merchants view={view} />
				</div>
			</div>
			<TopProducts products={view.topProducts} />
			<Trend view={view} />
			<ByModelAndPrompt view={view} />
		</div>
	);
}
