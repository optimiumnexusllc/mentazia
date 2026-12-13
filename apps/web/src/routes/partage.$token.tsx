/**
 * A read-only dashboard shared by link: one brand's AI visibility, in the
 * agency's colors, for a client who has no account. The token is the only key,
 * so the page is kept out of search engines and never sends it on as a referrer.
 */

import { createFileRoute, Link } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { cn } from "@workspace/ui/lib/utils";
import { z } from "zod";
import { LanguageSwitcher } from "@/components/language-switcher";
import { LineChart } from "@/components/line-chart";
import { Logo } from "@/components/logo";
import {
	DEFAULT_SHARE_PERIOD,
	MAX_PUBLIC_TOKEN_LENGTH,
	SHARE_PERIODS,
	type SharePeriod,
	sharePeriodSchema,
} from "@/lib/share-periods";
import type { SharedBranding, SharedDashboardData, SharedQuote } from "@/server/sharing";
import { getSharedDashboardFn } from "@/server/sharing-fn";

// A "#rrggbb" color such as "#0f766e"; "red" or "#fff" fall back to the default.
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const MIN_TREND_POINTS = 2;
const FALLBACK_COLOR = "#4338ca";
const CHART_HEIGHT = 260;
const PERCENT = 100;

export const Route = createFileRoute("/partage/$token")({
	validateSearch: z.object({
		jours: sharePeriodSchema.optional().catch(undefined),
	}),
	loaderDeps: ({ search }) => ({ days: search.jours ?? DEFAULT_SHARE_PERIOD }),
	loader: ({ params, deps }) =>
		getSharedDashboardFn({ data: { token: params.token.slice(0, MAX_PUBLIC_TOKEN_LENGTH), days: deps.days } }),
	head: ({ loaderData }) => ({
		meta: [
			{
				title:
					loaderData?.status === "ok"
						? tl(
								`${loaderData.data.brandName} · Visibilité dans les IA`,
								`${loaderData.data.brandName} · AI Visibility`,
							)
						: tl("Tableau de bord partagé", "Shared Dashboard"),
			},
			{ name: "robots", content: "noindex, nofollow, noarchive" },
			{ name: "referrer", content: "no-referrer" },
		],
	}),
	component: SharedDashboardPage,
});

function pct(value: number | null): string {
	if (value === null) return "—";
	const rounded = Math.round(value * PERCENT);
	return getLocale() === "fr" ? `${rounded} %` : `${rounded}%`;
}

function points(delta: number | null): string {
	if (delta === null) return tl("pas de période précédente", "no previous period");
	if (delta === 0) return tl("stable", "steady");
	const value = Math.abs(delta).toLocaleString(getLocale() === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: 1 });
	return delta > 0
		? tl(`en hausse de ${value} pt`, `up ${value} pt`)
		: tl(`en baisse de ${value} pt`, `down ${value} pt`);
}

function formatDate(iso: string): string {
	return new Intl.DateTimeFormat(getLocale() === "en" ? "en-US" : "fr-FR", {
		dateStyle: "medium",
		timeZone: "UTC",
	}).format(new Date(iso));
}

function safeColor(color: string): string {
	return HEX_COLOR.test(color) ? color : FALLBACK_COLOR;
}

function Header({ branding }: { branding: SharedBranding | null }) {
	return (
		<header className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-5">
			{branding?.agencyName ? (
				<div className="flex items-center gap-3">
					{branding.logoDataUrl && (
						<img src={branding.logoDataUrl} alt="" className="h-10 w-auto max-w-40 object-contain" />
					)}
					<span className="text-lg font-semibold">{branding.agencyName}</span>
				</div>
			) : (
				<Logo />
			)}
			<LanguageSwitcher />
		</header>
	);
}

function Message({ title, body }: { title: string; body: string }) {
	return (
		<Card>
			<CardContent className="space-y-3 py-10 text-center">
				<h1 className="text-2xl font-bold">{title}</h1>
				<p className="text-muted-foreground">{body}</p>
			</CardContent>
		</Card>
	);
}

function PeriodPicker({ token, days, color }: { token: string; days: SharePeriod; color: string }) {
	return (
		<nav aria-label={tl("Période", "Period")} className="inline-flex rounded-md border bg-background p-0.5">
			{SHARE_PERIODS.map((value) => (
				<Link
					key={value}
					to="/partage/$token"
					params={{ token }}
					search={{ jours: value }}
					aria-current={value === days ? "page" : undefined}
					className={cn(
						"rounded px-3 py-1 text-sm",
						value === days ? "font-semibold text-white" : "text-muted-foreground hover:text-foreground",
					)}
					style={value === days ? { backgroundColor: color } : undefined}
				>
					{tl(`${value} jours`, `${value} days`)}
				</Link>
			))}
		</nav>
	);
}

function Kpi({ label, value, detail }: { label: string; value: string; detail?: string }) {
	return (
		<div className="rounded-lg border bg-background p-4">
			<dt className="text-sm text-muted-foreground">{label}</dt>
			<dd className="mt-1 text-3xl font-bold">{value}</dd>
			{detail && <dd className="mt-1 text-sm text-muted-foreground">{detail}</dd>}
		</div>
	);
}

function Bar({ value, color, label }: { value: number; color: string; label: string }) {
	return (
		<div className="h-2 w-full rounded-full bg-muted" role="img" aria-label={label}>
			<div className="h-2 rounded-full" style={{ width: `${Math.round(value * PERCENT)}%`, backgroundColor: color }} />
		</div>
	);
}

function Trend({ data, color, brandName }: { data: SharedDashboardData; color: string; brandName: string }) {
	const rows = data.trend
		.filter((point) => point.visibility !== null)
		.map((point) => ({ date: point.date, brand: Math.round((point.visibility ?? 0) * PERCENT) }));
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Évolution de la visibilité", "Visibility Over Time")}</CardTitle>
				<CardDescription>
					{tl(
						"Part des réponses IA qui citent la marque, jour par jour.",
						"Share of AI answers that mention the brand, day by day.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{rows.length < MIN_TREND_POINTS ? (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Pas encore assez de jours mesurés pour tracer une courbe.",
							"Not enough measured days yet to draw a line.",
						)}
					</p>
				) : (
					<div className="flex flex-col" style={{ height: CHART_HEIGHT }}>
						<LineChart
							data={rows}
							series={[{ id: "brand", label: brandName, color, primary: true }]}
							activeSeries={null}
						/>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

function Models({ data, color }: { data: SharedDashboardData; color: string }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Visibilité par assistant IA", "Visibility by AI Assistant")}</CardTitle>
			</CardHeader>
			<CardContent>
				{data.models.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl("Aucune réponse sur la période.", "No answers in this period.")}
					</p>
				) : (
					<ul className="space-y-3">
						{data.models.map((model) => (
							<li key={model.model} className="space-y-1">
								<div className="flex justify-between text-sm">
									<span>{model.label}</span>
									<span className="font-semibold">
										{pct(model.visibility)}{" "}
										<span className="font-normal text-muted-foreground">({points(model.delta)})</span>
									</span>
								</div>
								<Bar value={model.visibility ?? 0} color={color} label={`${model.label} : ${pct(model.visibility)}`} />
							</li>
						))}
					</ul>
				)}
			</CardContent>
		</Card>
	);
}

function ShareOfVoice({ data, color }: { data: SharedDashboardData; color: string }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Part de voix face aux concurrents", "Share of Voice vs Competitors")}</CardTitle>
				<CardDescription>
					{tl(
						"Parmi les réponses qui citent la marque ou un concurrent suivi, la part de chacun.",
						"Among answers naming the brand or a tracked competitor, each one’s share.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<ul className="space-y-3">
					{data.shareOfVoice.map((entry) => (
						<li key={entry.name} className="space-y-1">
							<div className="flex justify-between text-sm">
								<span className={entry.isBrand ? "font-semibold" : undefined}>
									{entry.name}
									{entry.isBrand && <span className="sr-only"> {tl("(la marque)", "(the brand)")}</span>}
								</span>
								<span className="font-semibold">{pct(entry.share)}</span>
							</div>
							<Bar
								value={entry.share}
								color={entry.isBrand ? color : "#9ca3af"}
								label={`${entry.name} : ${pct(entry.share)}`}
							/>
						</li>
					))}
				</ul>
			</CardContent>
		</Card>
	);
}

function Sources({ data }: { data: SharedDashboardData }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Sources les plus citées", "Most Cited Sources")}</CardTitle>
				<CardDescription>
					{tl("Les sites sur lesquels les IA s’appuient.", "The sites AI assistants rely on.")}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{data.topDomains.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl("Aucune source citée sur la période.", "No cited sources in this period.")}
					</p>
				) : (
					<ol className="space-y-2 text-sm">
						{data.topDomains.map((domain) => (
							<li key={domain.domain} className="flex justify-between gap-4">
								<span className="truncate">{domain.domain}</span>
								<span className="text-muted-foreground">
									{tl(`${domain.citations} citations`, `${domain.citations} citations`)}
								</span>
							</li>
						))}
					</ol>
				)}
			</CardContent>
		</Card>
	);
}

const SENTIMENT_ROWS = [
	{ key: "positive", fr: "Positif", en: "Positive", color: "#047857" },
	{ key: "neutral", fr: "Neutre", en: "Neutral", color: "#6b7280" },
	{ key: "mixed", fr: "Nuancé", en: "Mixed", color: "#b45309" },
	{ key: "negative", fr: "Négatif", en: "Negative", color: "#b91c1c" },
] as const;

function Sentiment({ data }: { data: SharedDashboardData }) {
	const { assessed } = data.sentiment;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Ton des réponses", "Tone of Answers")}</CardTitle>
				<CardDescription>
					{tl(
						"Comment les IA parlent de la marque quand elles la citent.",
						"How AI assistants talk about the brand when they mention it.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{assessed === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl("Pas encore de réponse évaluée.", "No assessed answers yet.")}
					</p>
				) : (
					<ul className="space-y-3">
						{SENTIMENT_ROWS.map((row) => {
							const share = data.sentiment[row.key] / assessed;
							const label = tl(row.fr, row.en);
							return (
								<li key={row.key} className="space-y-1">
									<div className="flex justify-between text-sm">
										<span>{label}</span>
										<span className="font-semibold">{pct(share)}</span>
									</div>
									<Bar value={share} color={row.color} label={`${label} : ${pct(share)}`} />
								</li>
							);
						})}
					</ul>
				)}
			</CardContent>
		</Card>
	);
}

const QUOTE_LABELS: Record<SharedQuote["sentiment"], { fr: string; en: string }> = {
	positive: { fr: "Positif", en: "Positive" },
	mixed: { fr: "Nuancé", en: "Mixed" },
	negative: { fr: "Négatif", en: "Negative" },
};

function Quotes({ data }: { data: SharedDashboardData }) {
	if (data.quotes.length === 0) return null;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Extraits récents", "Recent Excerpts")}</CardTitle>
				<CardDescription>
					{tl("Ce que les IA ont dit de la marque.", "What AI assistants said about the brand.")}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{data.quotes.map((quote) => (
					<figure key={`${quote.createdAt}-${quote.model}`} className="rounded-lg border p-4">
						<blockquote className="text-sm">« {quote.passage} »</blockquote>
						<figcaption className="mt-2 text-xs text-muted-foreground">
							{quote.model} · {tl(QUOTE_LABELS[quote.sentiment].fr, QUOTE_LABELS[quote.sentiment].en)} ·{" "}
							{formatDate(quote.createdAt)}
							{quote.prompt && (
								<>
									{" "}
									· {tl("question :", "question:")} « {quote.prompt} »
								</>
							)}
						</figcaption>
					</figure>
				))}
			</CardContent>
		</Card>
	);
}

function Dashboard({ token, branding, data }: { token: string; branding: SharedBranding; data: SharedDashboardData }) {
	const color = safeColor(branding.color);
	const brandVoice = data.shareOfVoice.find((entry) => entry.isBrand);
	return (
		<>
			<div className="flex flex-wrap items-end justify-between gap-4">
				<div>
					<h1 className="text-3xl font-bold">{data.brandName}</h1>
					<p className="text-muted-foreground">
						{tl("Visibilité dans les réponses des IA", "Visibility in AI answers")} · {formatDate(data.from)} –{" "}
						{formatDate(data.to)}
					</p>
				</div>
				<PeriodPicker token={token} days={data.days} color={color} />
			</div>
			<dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				<Kpi
					label={tl("Visibilité", "Visibility")}
					value={pct(data.visibility)}
					detail={points(data.visibilityDelta)}
				/>
				<Kpi label={tl("Part de voix", "Share of Voice")} value={pct(brandVoice?.share ?? null)} />
				<Kpi
					label={tl("Position moyenne", "Average Position")}
					value={data.averagePosition === null ? "—" : data.averagePosition.toFixed(1)}
				/>
				<Kpi label={tl("Réponses analysées", "Answers Analyzed")} value={String(data.runs)} />
			</dl>
			<Trend data={data} color={color} brandName={data.brandName} />
			<div className="grid gap-6 lg:grid-cols-2">
				<Models data={data} color={color} />
				<ShareOfVoice data={data} color={color} />
				<Sources data={data} />
				<Sentiment data={data} />
			</div>
			<Quotes data={data} />
			<footer className="space-y-1 pb-4 text-center text-sm text-muted-foreground">
				<p>
					{tl(
						"Tableau de bord en lecture seule, mis à jour automatiquement.",
						"Read-only dashboard, updated automatically.",
					)}
				</p>
				{branding.contactEmail && (
					<p>
						{tl("Une question ?", "Questions?")}{" "}
						<a className="underline" href={`mailto:${branding.contactEmail}`}>
							{branding.contactEmail}
						</a>
					</p>
				)}
				{branding.poweredBy && <p>{tl("Mesuré avec Mentazia", "Measured with Mentazia")}</p>}
			</footer>
		</>
	);
}

function SharedDashboardPage() {
	const result = Route.useLoaderData();
	const { token } = Route.useParams();
	return (
		<div className="min-h-screen bg-muted/40">
			<Header branding={result.status === "ok" ? result.branding : null} />
			<main className="mx-auto max-w-5xl space-y-6 px-6 pb-16">
				{result.status === "ok" && <Dashboard token={token} branding={result.branding} data={result.data} />}
				{result.status === "not-found" && (
					<Message
						title={tl("Lien indisponible", "Link Unavailable")}
						body={tl(
							"Ce lien de partage n’existe pas, a expiré ou a été révoqué. Demandez un nouveau lien à la personne qui vous l’a envoyé.",
							"This share link doesn’t exist, has expired or was revoked. Ask the person who sent it for a new link.",
						)}
					/>
				)}
				{result.status === "rate-limited" && (
					<Message
						title={tl("Trop de requêtes", "Too Many Requests")}
						body={tl(
							"Ce lien a été ouvert trop souvent en peu de temps. Réessayez dans une minute.",
							"This link was opened too often in a short time. Try again in a minute.",
						)}
					/>
				)}
			</main>
		</div>
	);
}
