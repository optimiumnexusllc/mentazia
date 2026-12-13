import { Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { brandLinkParams } from "@workspace/lib/app-urls";
import type {
	ConnectionKey,
	ConnectionState,
	Portfolio,
	PortfolioBrand,
	RiskLevel,
	RiskReason,
} from "@workspace/lib/portfolio";
import { Badge } from "@workspace/ui/components/badge";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, CircleDashed, Minus, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { ago, deltaPoints, percent } from "./format";
import { Sparkline } from "./sparkline";

const PERCENT = 100;

type SortKey = "risk" | "name" | "visibility" | "delta" | "activity";
type RiskFilter = "all" | RiskLevel;

const RISK_LABEL: Record<RiskLevel, () => string> = {
	high: () => tl("À risque", "At Risk"),
	medium: () => tl("À surveiller", "Watch"),
	low: () => tl("Sain", "Healthy"),
};

const RISK_VARIANT: Record<RiskLevel, "destructive" | "secondary" | "outline"> = {
	high: "destructive",
	medium: "secondary",
	low: "outline",
};

const REASON_LABEL: Record<RiskReason, () => string> = {
	"no-recent-answers": () => tl("aucune réponse IA depuis 3 jours", "no AI answer in 3 days"),
	"visibility-drop": () => tl("visibilité en forte baisse", "visibility falling sharply"),
	"visibility-dip": () => tl("visibilité en baisse", "visibility down"),
	"accuracy-errors": () => tl("erreurs d’exactitude ouvertes", "open accuracy errors"),
	"robot-alerts": () => tl("alertes robots ouvertes", "open AI crawler alerts"),
	"lab-alerts": () => tl("alertes du labo cette semaine", "lab alerts this week"),
	"connection-errors": () => tl("connexion en erreur", "a connection is failing"),
};

const CONNECTION_LABEL: Record<ConnectionKey, () => string> = {
	ga4: () => "GA4",
	collector: () => tl("Collecteur", "Collector"),
	wordpress: () => "WordPress",
	"search-console": () => "Search Console",
	bing: () => "Bing",
};

const STATE_LABEL: Record<ConnectionState, () => string> = {
	ok: () => tl("fonctionne", "working"),
	error: () => tl("en erreur", "failing"),
	stale: () => tl("rien reçu depuis 7 jours", "nothing received in 7 days"),
	pending: () => tl("en attente", "pending"),
};

const STATE_ICON: Record<ConnectionState, typeof CheckCircle2> = {
	ok: CheckCircle2,
	error: XCircle,
	stale: AlertTriangle,
	pending: CircleDashed,
};

const SORTS: Record<SortKey, (a: PortfolioBrand, b: PortfolioBrand) => number> = {
	risk: () => 0,
	name: (a, b) => a.name.localeCompare(b.name),
	visibility: (a, b) => (b.visibility ?? -1) - (a.visibility ?? -1),
	delta: (a, b) => (a.visibilityDelta ?? 0) - (b.visibilityDelta ?? 0),
	activity: (a, b) => (b.lastAnswerAt ?? "").localeCompare(a.lastAnswerAt ?? ""),
};

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
	return (
		<Card>
			<CardContent className="space-y-1 py-4">
				<p className="text-sm text-muted-foreground">{label}</p>
				<p className="text-2xl font-semibold tabular-nums">{value}</p>
				{hint && <p className="text-xs text-muted-foreground">{hint}</p>}
			</CardContent>
		</Card>
	);
}

function deltaIcon(delta: number | null) {
	if (delta === null || delta === 0) return Minus;
	return delta > 0 ? ArrowUpRight : ArrowDownRight;
}

function Delta({ delta }: { delta: number | null }) {
	const Icon = deltaIcon(delta);
	return (
		<span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
			<Icon className="size-3.5" aria-hidden />
			{deltaPoints(delta)}
		</span>
	);
}

function Alerts({ brand }: { brand: PortfolioBrand }) {
	if (brand.alerts.total === 0) return <span className="text-sm text-muted-foreground">{tl("aucune", "none")}</span>;
	const parts = [
		[brand.alerts.accuracy, tl("exactitude", "accuracy")],
		[brand.alerts.robots, tl("robots", "crawlers")],
		[brand.alerts.lab, tl("labo", "lab")],
	] as const;
	return (
		<ul className="space-y-0.5 text-sm">
			{parts
				.filter(([count]) => count > 0)
				.map(([count, label]) => (
					<li key={label} className="tabular-nums">
						{count} {label}
					</li>
				))}
		</ul>
	);
}

function Kit({ kit }: { kit: PortfolioBrand["kit"] }) {
	if (!kit) return <span className="text-sm text-muted-foreground">{tl("pas commencé", "not started")}</span>;
	const ratio = kit.total > 0 ? kit.done / kit.total : 0;
	return (
		<div className="w-24 space-y-1">
			<p className="text-sm tabular-nums">
				{kit.done}/{kit.total}
			</p>
			<div
				className="h-1.5 rounded-full bg-muted"
				role="progressbar"
				aria-valuemin={0}
				aria-valuemax={kit.total}
				aria-valuenow={kit.done}
				aria-label={tl("Avancement du Kit GEO", "GEO Kit progress")}
			>
				<div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(ratio * PERCENT)}%` }} />
			</div>
		</div>
	);
}

function Connections({ connections }: { connections: PortfolioBrand["connections"] }) {
	if (connections.length === 0) return <span className="text-sm text-muted-foreground">—</span>;
	return (
		<ul className="space-y-0.5 text-sm">
			{connections.map((connection) => {
				const Icon = STATE_ICON[connection.state];
				return (
					<li key={connection.key} className="flex items-center gap-1.5">
						<Icon
							className={connection.state === "error" ? "size-3.5 text-destructive" : "size-3.5 text-muted-foreground"}
							aria-hidden
						/>
						<span>
							{CONNECTION_LABEL[connection.key]()}
							<span className="sr-only">: {STATE_LABEL[connection.state]()}</span>
						</span>
					</li>
				);
			})}
		</ul>
	);
}

function BrandRow({
	brand,
	organization,
	from,
}: {
	brand: PortfolioBrand;
	organization: { slug: string };
	from: string;
}) {
	const params = brandLinkParams(organization, { id: brand.brandId, slug: brand.slug });
	return (
		<tr className="border-b align-top last:border-0">
			<th scope="row" className="max-w-56 p-3 text-left font-normal">
				<Link to="/app/org/$org/brand/$brand" params={params} className="font-medium hover:underline">
					{brand.name}
				</Link>
				<div className="mt-1 flex flex-wrap items-center gap-1.5">
					<Badge variant={RISK_VARIANT[brand.risk.level]}>{RISK_LABEL[brand.risk.level]()}</Badge>
					{!brand.enabled && <Badge variant="outline">{tl("En pause", "Paused")}</Badge>}
				</div>
				{brand.risk.reasons.length > 0 && (
					<p className="mt-1 text-xs text-muted-foreground">
						{brand.risk.reasons.map((reason) => REASON_LABEL[reason]()).join(" ; ")}
					</p>
				)}
			</th>
			<td className="p-3">
				<p className="text-sm font-medium tabular-nums">{percent(brand.visibility)}</p>
				<Delta delta={brand.visibilityDelta} />
			</td>
			<td className="p-3">
				<Sparkline values={brand.trend} start={from} label={brand.name} />
			</td>
			<td className="p-3 text-sm tabular-nums">{percent(brand.shareOfVoice)}</td>
			<td className="p-3">
				<Alerts brand={brand} />
			</td>
			<td className="p-3">
				<Kit kit={brand.kit} />
			</td>
			<td className="p-3 text-sm">
				<p>{ago(brand.lastAnswerAt)}</p>
				{brand.lastTeamActionAt && (
					<p className="text-xs text-muted-foreground">
						{tl("action : ", "action: ")}
						{ago(brand.lastTeamActionAt)}
					</p>
				)}
			</td>
			<td className="p-3">
				<Connections connections={brand.connections} />
			</td>
		</tr>
	);
}

function Toolbar(props: {
	query: string;
	setQuery: (value: string) => void;
	risk: RiskFilter;
	setRisk: (value: RiskFilter) => void;
	sort: SortKey;
	setSort: (value: SortKey) => void;
}) {
	const riskItems = {
		all: tl("Toutes", "All"),
		high: RISK_LABEL.high(),
		medium: RISK_LABEL.medium(),
		low: RISK_LABEL.low(),
	};
	const sortItems: Record<SortKey, string> = {
		risk: tl("Risque d’abord", "Risk First"),
		name: tl("Nom", "Name"),
		visibility: tl("Visibilité", "Visibility"),
		delta: tl("Plus forte baisse", "Steepest Drop"),
		activity: tl("Activité récente", "Recent Activity"),
	};
	return (
		<div className="flex flex-wrap items-end gap-3">
			<div className="flex flex-col gap-2">
				<Label htmlFor="portfolio-search">{tl("Rechercher", "Search")}</Label>
				<Input
					id="portfolio-search"
					type="search"
					value={props.query}
					onChange={(event) => props.setQuery(event.target.value)}
					placeholder={tl("Nom ou site", "Name or site")}
					className="w-56"
				/>
			</div>
			<div className="flex flex-col gap-2">
				<Label htmlFor="portfolio-risk">{tl("Santé", "Health")}</Label>
				<Select items={riskItems} value={props.risk} onValueChange={(value) => props.setRisk(value as RiskFilter)}>
					<SelectTrigger id="portfolio-risk" className="w-40">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{Object.entries(riskItems).map(([value, label]) => (
							<SelectItem key={value} value={value}>
								{label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<div className="flex flex-col gap-2">
				<Label htmlFor="portfolio-sort">{tl("Trier par", "Sort By")}</Label>
				<Select items={sortItems} value={props.sort} onValueChange={(value) => props.setSort(value as SortKey)}>
					<SelectTrigger id="portfolio-sort" className="w-44">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{Object.entries(sortItems).map(([value, label]) => (
							<SelectItem key={value} value={value}>
								{label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
		</div>
	);
}

export function PortfolioView({ portfolio, organization }: { portfolio: Portfolio; organization: { slug: string } }) {
	const [query, setQuery] = useState("");
	const [risk, setRisk] = useState<RiskFilter>("all");
	const [sort, setSort] = useState<SortKey>("risk");
	const rows = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return portfolio.brands
			.filter((brand) => risk === "all" || brand.risk.level === risk)
			.filter(
				(brand) => !needle || brand.name.toLowerCase().includes(needle) || brand.website.toLowerCase().includes(needle),
			)
			.sort(SORTS[sort]);
	}, [portfolio.brands, query, risk, sort]);
	const { summary } = portfolio;

	return (
		<div className="space-y-6">
			<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<Stat label={tl("Marques suivies", "Tracked Brands")} value={String(summary.brands)} />
				<Stat
					label={tl("À risque", "At Risk")}
					value={String(summary.atRisk)}
					hint={tl("score de risque élevé", "high risk score")}
				/>
				<Stat
					label={tl("Alertes ouvertes", "Open Alerts")}
					value={String(summary.openAlerts)}
					hint={tl("exactitude, robots, labo", "accuracy, crawlers, lab")}
				/>
				<Stat
					label={tl("Visibilité moyenne", "Average Visibility")}
					value={percent(summary.averageVisibility)}
					hint={tl("7 derniers jours, moyenne des marques", "last 7 days, mean across brands")}
				/>
			</div>

			<Toolbar query={query} setQuery={setQuery} risk={risk} setRisk={setRisk} sort={sort} setSort={setSort} />

			{rows.length === 0 ? (
				<p className="rounded-md border p-6 text-center text-sm text-muted-foreground">
					{portfolio.brands.length === 0
						? tl("Aucune marque pour l’instant.", "No brand yet.")
						: tl("Aucune marque ne correspond à ces filtres.", "No brand matches these filters.")}
				</p>
			) : (
				<div className="overflow-x-auto rounded-md border">
					<table className="w-full min-w-[960px] text-left">
						<caption className="sr-only">
							{tl("Portefeuille de marques, les plus à risque en premier", "Brand portfolio, riskiest first")}
						</caption>
						<thead className="border-b bg-muted/40 text-xs text-muted-foreground">
							<tr>
								<th scope="col" className="p-3 font-medium">
									{tl("Marque", "Brand")}
								</th>
								<th scope="col" className="p-3 font-medium">
									{tl("Visibilité (7 j)", "Visibility (7 Days)")}
								</th>
								<th scope="col" className="p-3 font-medium">
									{tl("Tendance (28 j)", "Trend (28 Days)")}
								</th>
								<th scope="col" className="p-3 font-medium">
									{tl("Part de voix", "Share of Voice")}
								</th>
								<th scope="col" className="p-3 font-medium">
									{tl("Alertes ouvertes", "Open Alerts")}
								</th>
								<th scope="col" className="p-3 font-medium">
									{tl("Kit GEO", "GEO Kit")}
								</th>
								<th scope="col" className="p-3 font-medium">
									{tl("Dernière réponse IA", "Last AI Answer")}
								</th>
								<th scope="col" className="p-3 font-medium">
									{tl("Connexions", "Connections")}
								</th>
							</tr>
						</thead>
						<tbody>
							{rows.map((brand) => (
								<BrandRow key={brand.brandId} brand={brand} organization={organization} from={portfolio.from} />
							))}
						</tbody>
					</table>
				</div>
			)}
			<p className="text-xs text-muted-foreground">
				{tl(
					"Visibilité : part des réponses IA qui citent la marque (questions non marquées). Le score de risque additionne des signaux simples (baisse de visibilité, relevés arrêtés, alertes, connexions en erreur) : c’est une aide au tri, pas une prévision.",
					"Visibility: share of AI answers naming the brand (unbranded questions). The risk score adds up simple signals (visibility drop, stopped tracking, alerts, failing connections): a sorting aid, not a forecast.",
				)}
			</p>
		</div>
	);
}
