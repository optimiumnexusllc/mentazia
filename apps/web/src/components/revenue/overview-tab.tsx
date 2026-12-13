/** "Overview": what AI assistants brought in over the period, from visibility to revenue. */

import { IconAlertTriangle, IconInfoCircle } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { FunnelRow, RevenueView } from "@workspace/lib/revenue/view";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import type { ReactNode } from "react";
import { DailyStackChart, type Series } from "@/components/ai-traffic/daily-stack-chart";
import { assistantName, changeOf, hasUnconverted, money, moneyTotal, percent, rateSource } from "./format";

/** Fixed order, so an assistant keeps its color whatever the period shows; the rest fold into "Other". */
const CHART_ASSISTANTS = ["chatgpt", "perplexity", "gemini", "copilot", "claude"] as const;
const DAY_MS = 86_400_000;
const DAY_LENGTH = 10;
const POINTS = 100;
const R2_DIGITS = 2;

function Tile({ label, value, hint }: { label: string; value: string; hint?: ReactNode }) {
	return (
		<Card>
			<CardContent className="space-y-1 pt-5">
				<p className="text-xs font-medium text-muted-foreground uppercase">{label}</p>
				<p className="text-2xl font-bold tabular-nums">{value}</p>
				{hint && <div className="text-xs text-muted-foreground">{hint}</div>}
			</CardContent>
		</Card>
	);
}

function VsPrevious({ current, previous }: { current: number; previous: number }) {
	return (
		<span>
			<span className="sr-only">{tl("Par rapport à la période précédente : ", "Against the previous period: ")}</span>
			{changeOf(current, previous)} {tl("vs période précédente", "vs previous period")}
		</span>
	);
}

function roiHint(view: RevenueView): string {
	if (view.roi.current) {
		const basis = view.roi.current.basis === "margin" ? tl("sur la marge", "on margin") : tl("sur le CA", "on revenue");
		return tl(
			`${basis}, coût ${money(view.roi.current.cost, view.currency)}`,
			`${basis}, cost ${money(view.roi.current.cost, view.currency)}`,
		);
	}
	if (view.roi.missingMonths.length > 0) {
		return tl(
			`Coûts à saisir : ${view.roi.missingMonths.join(", ")}`,
			`Costs to enter: ${view.roi.missingMonths.join(", ")}`,
		);
	}
	return tl("Saisissez vos coûts dans « Coûts et rapport ».", "Enter your costs under “Costs and Report”.");
}

function Tiles({ view }: { view: RevenueView }) {
	const { current, previous, currency } = view;
	const store = current.store;
	return (
		<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
			<Tile
				label={tl("CA venu des IA", "Revenue From AI")}
				value={money(current.lastClick.revenue.amount, currency)}
				hint={<VsPrevious current={current.lastClick.revenue.amount} previous={previous.lastClick.revenue.amount} />}
			/>
			<Tile
				label={tl("Commandes", "Orders")}
				value={current.lastClick.orders.toLocaleString()}
				hint={<VsPrevious current={current.lastClick.orders} previous={previous.lastClick.orders} />}
			/>
			<Tile
				label={tl("Panier moyen", "Average Order")}
				value={current.lastClick.aov === null ? "—" : money(current.lastClick.aov, currency)}
				hint={tl("dernier clic IA", "last AI click")}
			/>
			<Tile
				label={tl("Part des ventes en ligne", "Share of Online Sales")}
				value={
					store && store.revenue.amount > 0 ? percent(current.lastClick.revenue.amount / store.revenue.amount) : "—"
				}
				hint={
					store
						? tl("commandes de la boutique", "store orders")
						: tl("connectez Shopify ou WooCommerce", "connect Shopify or WooCommerce")
				}
			/>
			<Tile
				label={view.roi.current?.basis === "margin" ? tl("ROI sur marge", "ROI on Margin") : tl("ROI", "ROI")}
				value={view.roi.current ? `${view.roi.current.roi > 0 ? "+" : ""}${percent(view.roi.current.roi)}` : "—"}
				hint={roiHint(view)}
			/>
		</div>
	);
}

function unconvertedOnly(view: RevenueView): string {
	return Object.entries(view.current.lastClick.revenue.unconverted)
		.filter(([, amount]) => amount > 0)
		.map(([code, amount]) => money(amount, code))
		.join(" + ");
}

function UnconvertedNotice({ view }: { view: RevenueView }) {
	if (!hasUnconverted(view.current.lastClick.revenue)) return null;
	return (
		<p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
			<IconAlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
			<span>
				{tl(
					`Une partie du CA n’a pas de taux de change daté vers ${view.currency} et n’est pas additionnée : ${unconvertedOnly(view)}. Ajoutez un taux dans « Coûts et rapport ».`,
					`Part of the revenue has no dated exchange rate to ${view.currency} and is not added: ${unconvertedOnly(view)}. Add a rate under “Costs and Report”.`,
				)}
			</span>
		</p>
	);
}

function dailyData(view: RevenueView) {
	const from = Date.parse(view.period.from);
	const amounts = new Map(view.current.daily.map((row) => [row.day, row.amounts]));
	return Array.from({ length: view.period.days }, (_, i) => {
		const day = new Date(from + (i + 1) * DAY_MS).toISOString().slice(0, DAY_LENGTH);
		const values = amounts.get(day) ?? {};
		const known = Object.fromEntries(CHART_ASSISTANTS.map((id) => [id, Math.round(values[id] ?? 0)]));
		const other = Object.entries(values)
			.filter(([id]) => !(CHART_ASSISTANTS as readonly string[]).includes(id))
			.reduce((sum, [, amount]) => sum + amount, 0);
		return { day, ...known, other: Math.round(other) };
	});
}

function DailyCard({ view }: { view: RevenueView }) {
	const series: Series[] = [
		...CHART_ASSISTANTS.map((id) => ({ key: id, label: assistantName(id) })),
		{ key: "other", label: tl("Autres", "Other") },
	];
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("CA venu des IA, jour par jour", "Revenue From AI, Day by Day")}</CardTitle>
				<CardDescription>
					{tl(
						`En ${view.currency}, par assistant du dernier clic, net des remboursements.`,
						`In ${view.currency}, by last-click assistant, net of refunds.`,
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<DailyStackChart
					data={dailyData(view)}
					series={series}
					caption={tl(`CA venu des IA par jour, en ${view.currency}`, `Revenue from AI per day, in ${view.currency}`)}
				/>
			</CardContent>
		</Card>
	);
}

function visibilityCell(row: FunnelRow) {
	if (row.visibility === null) return "—";
	const delta = row.previousVisibility === null ? null : Math.round((row.visibility - row.previousVisibility) * POINTS);
	return (
		<>
			{percent(row.visibility)}
			{delta !== null && delta !== 0 && (
				<span className="ml-1 text-xs text-muted-foreground">
					({delta > 0 ? "+" : ""}
					{delta} pt)
				</span>
			)}
		</>
	);
}

function FunnelCard({ view }: { view: RevenueView }) {
	const visitsLabel = view.sources.visits === "ga4" ? tl("Sessions GA4", "GA4 Sessions") : tl("Visites", "Visits");
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("De la visibilité au chiffre d’affaires", "From Visibility to Revenue")}</CardTitle>
				<CardDescription>
					{tl(
						"Par assistant : part des réponses suivies qui citent la marque, visites envoyées, conversions, commandes et CA (dernier clic IA).",
						"By assistant: share of tracked answers that mention the brand, visits sent, conversions, orders and revenue (last AI click).",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="overflow-x-auto">
				{view.funnel.length === 0 ? (
					<p className="text-sm text-muted-foreground">{tl("Rien sur la période.", "Nothing in this period.")}</p>
				) : (
					<Table>
						<caption className="sr-only">{tl("Entonnoir par assistant IA", "Funnel by AI assistant")}</caption>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Assistant", "Assistant")}</TableHead>
								<TableHead className="text-right">{tl("Visibilité", "Visibility")}</TableHead>
								<TableHead className="text-right">{visitsLabel}</TableHead>
								<TableHead className="text-right">{tl("Conversions", "Conversions")}</TableHead>
								<TableHead className="text-right">{tl("Commandes", "Orders")}</TableHead>
								<TableHead className="text-right">{tl("CA", "Revenue")}</TableHead>
								<TableHead className="text-right">{tl("Période préc.", "Previous")}</TableHead>
								<TableHead className="text-right">{tl("Panier moyen", "Avg. Order")}</TableHead>
								<TableHead className="text-right">{tl("Commandes / visite", "Orders per Visit")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{view.funnel.map((row) => (
								<TableRow key={row.assistant}>
									<TableCell className="font-medium">{assistantName(row.assistant)}</TableCell>
									<TableCell className="text-right tabular-nums">{visibilityCell(row)}</TableCell>
									<TableCell className="text-right tabular-nums">{row.visits.toLocaleString()}</TableCell>
									<TableCell className="text-right tabular-nums">{row.conversions.toLocaleString()}</TableCell>
									<TableCell className="text-right tabular-nums">{row.orders.toLocaleString()}</TableCell>
									<TableCell className="text-right tabular-nums">{moneyTotal(row.revenue, view.currency)}</TableCell>
									<TableCell className="text-right tabular-nums text-muted-foreground">
										{moneyTotal(row.previousRevenue, view.currency)}
									</TableCell>
									<TableCell className="text-right tabular-nums">
										{row.aov === null ? "—" : money(row.aov, view.currency)}
									</TableCell>
									<TableCell className="text-right tabular-nums">
										{row.visits > 0 ? percent(row.orders / row.visits) : "—"}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				)}
				<p className="mt-3 text-xs text-muted-foreground">
					{tl(
						"Visibilité : réponses suivies (questions sans le nom de la marque). Visites : extension WordPress, script ou journaux, sinon GA4, jamais les deux additionnés.",
						"Visibility: tracked answers (questions without the brand’s name). Visits: WordPress plugin, script or logs, else GA4, never both added up.",
					)}
				</p>
			</CardContent>
		</Card>
	);
}

function FirstTouchCard({ view }: { view: RevenueView }) {
	const { firstTouch, assisted } = view.current;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Premier contact IA", "First AI Contact")}</CardTitle>
				<CardDescription>
					{tl(
						"Commandes dont la première visite connue venait d’un assistant IA (parcours Shopify, session WooCommerce, première source GA4). Seulement quand la source le sait.",
						"Orders whose first known visit came from an AI assistant (Shopify journey, WooCommerce session, GA4 first user source). Only where the source knows it.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-4 sm:grid-cols-2">
				<div>
					<p className="text-xs text-muted-foreground uppercase">{tl("Premier contact IA", "First AI Contact")}</p>
					<p className="text-xl font-semibold tabular-nums">{moneyTotal(firstTouch.revenue, view.currency)}</p>
					<p className="text-xs text-muted-foreground">
						{tl(`${firstTouch.orders} commande(s)`, `${firstTouch.orders} order(s)`)}
					</p>
				</div>
				<div>
					<p className="text-xs text-muted-foreground uppercase">
						{tl("Conclues par un autre canal", "Closed by Another Channel")}
					</p>
					<p className="text-xl font-semibold tabular-nums">{moneyTotal(assisted.revenue, view.currency)}</p>
					<p className="text-xs text-muted-foreground">
						{tl(
							`${assisted.orders} commande(s) commencée(s) par une IA, absentes du dernier clic`,
							`${assisted.orders} order(s) started by AI, missing from last click`,
						)}
					</p>
				</div>
			</CardContent>
		</Card>
	);
}

function LandingCard({ view }: { view: RevenueView }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Pages d’arrivée qui vendent", "Landing Pages That Sell")}</CardTitle>
				<CardDescription>
					{tl(
						"Où arrivent les visiteurs envoyés par les IA qui commandent, et quelles questions suivies citent ces pages dans les réponses IA. Un lien, pas une attribution.",
						"Where AI-sent visitors who order land, and which tracked questions cite those pages in AI answers. A link, not an attribution.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="overflow-x-auto">
				{view.landing.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl("Aucune page d’arrivée connue.", "No known landing page.")}
					</p>
				) : (
					<Table>
						<caption className="sr-only">{tl("CA par page d’arrivée", "Revenue by landing page")}</caption>
						<TableHeader>
							<TableRow>
								<TableHead>{tl("Page", "Page")}</TableHead>
								<TableHead className="text-right">{tl("Visites IA", "AI Visits")}</TableHead>
								<TableHead className="text-right">{tl("Commandes", "Orders")}</TableHead>
								<TableHead className="text-right">{tl("CA", "Revenue")}</TableHead>
								<TableHead>{tl("Assistants", "Assistants")}</TableHead>
								<TableHead>{tl("Questions suivies qui la citent", "Tracked Questions Citing It")}</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{view.landing.map((row) => (
								<TableRow key={row.path}>
									<TableCell className="max-w-64 truncate font-mono text-xs" title={row.path}>
										{row.path}
									</TableCell>
									<TableCell className="text-right tabular-nums">{row.visits.toLocaleString()}</TableCell>
									<TableCell className="text-right tabular-nums">{row.orders.toLocaleString()}</TableCell>
									<TableCell className="text-right tabular-nums">{moneyTotal(row.revenue, view.currency)}</TableCell>
									<TableCell className="text-xs">{row.assistants.map(assistantName).join(", ")}</TableCell>
									<TableCell className="max-w-80 text-xs">
										{row.prompts.length === 0
											? "—"
											: row.prompts.map((prompt) => (
													<span key={prompt.promptId} className="block truncate" title={prompt.value}>
														{prompt.value} ({prompt.citations})
													</span>
												))}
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

function influenceText(view: RevenueView): string {
	const influence = view.influence;
	if (influence.status === "unavailable") {
		return influence.reason === "no-ga4"
			? tl(
					"Demande GA4 (revenus des canaux direct et naturel).",
					"Needs GA4 (revenue of the direct and organic channels).",
				)
			: tl("Devise GA4 non convertible.", "GA4 currency can’t be converted.");
	}
	if (influence.status === "insufficient") {
		const reasons: Record<typeof influence.reason, string> = {
			weeks: tl(
				`Pas assez de semaines (${influence.weeks} sur 12 nécessaires).`,
				`Not enough weeks (${influence.weeks} of the 12 needed).`,
			),
			"no-variation": tl(
				"La visibilité n’a pas assez varié pour conclure.",
				"Visibility did not vary enough to conclude.",
			),
			"not-significant": tl(
				"Aucun lien net entre visibilité et ventes directes ou naturelles : rien n’est affiché plutôt qu’un chiffre fragile.",
				"No clear link between visibility and direct or organic sales: nothing is shown rather than a fragile figure.",
			),
		};
		return reasons[influence.reason];
	}
	const m = (n: number) => money(n, influence.currency);
	return tl(
		`${m(influence.period.value)} de CA direct et naturel associé à la visibilité IA sur la période (fourchette à 95 % : ${m(influence.period.low)} à ${m(influence.period.high)}). Chaque point de visibilité va avec ${m(influence.perPoint.value)} par semaine. Régression sur ${influence.weeks} semaines, tendance retirée, R² ${influence.r2.toFixed(R2_DIGITS)}.`,
		`${m(influence.period.value)} of direct and organic revenue associated with AI visibility over the period (95% range: ${m(influence.period.low)} to ${m(influence.period.high)}). Each visibility point goes with ${m(influence.perPoint.value)} per week. Regression over ${influence.weeks} weeks, trend removed, R² ${influence.r2.toFixed(R2_DIGITS)}.`,
	);
}

function EstimatesCard({ view }: { view: RevenueView }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					{tl("Estimations", "Estimates")}
					<Badge variant="outline">{tl("estimation", "estimate")}</Badge>
				</CardTitle>
				<CardDescription>
					{tl(
						"Des ordres de grandeur, pas des mesures. Méthode indiquée.",
						"Orders of magnitude, not measurements. Method given.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4 text-sm">
				<section>
					<h3 className="font-medium">{tl("Valeur d’une citation", "Value of a Citation")}</h3>
					<p>
						{view.citationValue.value === null
							? tl(
									"Pas encore assez de réponses suivies citant la marque (10 au moins) ou de CA.",
									"Not yet enough tracked answers mentioning the brand (at least 10) or revenue.",
								)
							: tl(
									`${money(view.citationValue.value, view.currency)} par réponse suivie qui cite la marque (${view.citationValue.mentions} sur la période).`,
									`${money(view.citationValue.value, view.currency)} per tracked answer mentioning the brand (${view.citationValue.mentions} in the period).`,
								)}
					</p>
					<p className="text-xs text-muted-foreground">
						{tl(
							"Méthode : CA IA au dernier clic ÷ réponses suivies qui citent la marque. Dépend du nombre de questions suivies : comparez d’une période à l’autre, pas entre marques.",
							"Method: last-click AI revenue ÷ tracked answers mentioning the brand. Depends on how many questions are tracked: compare periods, not brands.",
						)}
					</p>
				</section>
				<section>
					<h3 className="font-medium">{tl("Influence IA", "AI Influence")}</h3>
					<p>{influenceText(view)}</p>
					<p className="text-xs text-muted-foreground">
						{tl(
							"Méthode : CA hebdomadaire des canaux direct et naturel (GA4) régressé sur la visibilité IA de la semaine, avec le numéro de semaine pour retirer la tendance commune. Affiché seulement si l’intervalle à 95 % reste au-dessus de zéro. Corrélation, pas preuve de causalité.",
							"Method: weekly direct and organic revenue (GA4) regressed on that week’s AI visibility, with the week number to remove a shared trend. Shown only when the 95% interval stays above zero. Correlation, not proof of cause.",
						)}
					</p>
				</section>
			</CardContent>
		</Card>
	);
}

function QualityNotes({ view }: { view: RevenueView }) {
	const notes: string[] = [];
	if (view.dedupe.duplicates > 0) {
		notes.push(
			tl(
				`${view.dedupe.duplicates} commande(s) vue(s) par plusieurs sources (boutique et GA4) comptée(s) une seule fois.`,
				`${view.dedupe.duplicates} order(s) seen by several sources (store and GA4) counted once.`,
			),
		);
	}
	if (view.dedupe.unmatched.orders > 0) {
		notes.push(
			tl(
				`${view.dedupe.unmatched.orders} vente(s) GA4 sans identifiant de transaction (${moneyTotal(view.dedupe.unmatched.revenue, view.currency)}) laissée(s) de côté : impossible de vérifier qu’elles ne sont pas déjà comptées par la boutique.`,
				`${view.dedupe.unmatched.orders} GA4 sale(s) with no transaction id (${moneyTotal(view.dedupe.unmatched.revenue, view.currency)}) left out: no way to check the store has not counted them already.`,
			),
		);
	}
	if (view.rates.length > 0) {
		const used = view.rates.map(
			(rate) =>
				`${rate.pair.replace(">", " → ")} ${rate.rate.toLocaleString()} (${rateSource(rate.source)}${rate.day ? `, ${rate.day}` : ""})`,
		);
		notes.push(tl(`Taux de change utilisés : ${used.join(" ; ")}.`, `Exchange rates used: ${used.join("; ")}.`));
	}
	notes.push(
		tl(
			"Un minimum : beaucoup d’assistants n’envoient pas de référent (applis mobiles, lien copié). CA net des remboursements, compté le jour de la commande ; commandes en attente, annulées et de test exclues.",
			"A floor: many assistants send no referrer (mobile apps, copied links). Revenue net of refunds, counted on the order day; pending, cancelled and test orders left out.",
		),
	);
	return (
		<ul className="space-y-1 text-xs text-muted-foreground">
			{notes.map((note) => (
				<li key={note} className="flex gap-2">
					<IconInfoCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
					<span>{note}</span>
				</li>
			))}
		</ul>
	);
}

export function EmptyRevenue({ onSetup }: { onSetup: () => void }) {
	return (
		<Card>
			<CardContent className="space-y-3 py-8 text-center">
				<p className="font-medium">
					{tl("Aucune vente ni visite venue des IA pour l’instant.", "No sale or visit from AI yet.")}
				</p>
				<p className="text-sm text-muted-foreground">
					{tl(
						"Reliez votre boutique Shopify ou WooCommerce, ou GA4, pour voir le chiffre d’affaires que les assistants IA vous apportent.",
						"Connect your Shopify or WooCommerce store, or GA4, to see the revenue AI assistants bring you.",
					)}
				</p>
				<Button onClick={onSetup}>{tl("Connecter une source", "Connect a Source")}</Button>
			</CardContent>
		</Card>
	);
}

export function OverviewTab({ view }: { view: RevenueView }) {
	return (
		<div className="space-y-6">
			<Tiles view={view} />
			<UnconvertedNotice view={view} />
			<DailyCard view={view} />
			<FunnelCard view={view} />
			<div className="grid gap-6 lg:grid-cols-2">
				<FirstTouchCard view={view} />
				<EstimatesCard view={view} />
			</div>
			<LandingCard view={view} />
			<QualityNotes view={view} />
		</div>
	);
}
