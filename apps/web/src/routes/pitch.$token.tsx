/**
 * A pitch audit shared by link: what AI assistants say about a prospect and its
 * competitors, in the agency's colors. The token is the only key and expires,
 * so the page is kept out of search engines and never sent on as a referrer.
 */

import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { marketFor, marketName } from "@workspace/lib/markets";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Logo } from "@/components/logo";
import { percent, shortDate } from "@/components/portfolio/format";
import { ShareBars } from "@/components/portfolio/share-bars";
import { MAX_PUBLIC_TOKEN_LENGTH } from "@/lib/share-periods";
import type { PitchReport } from "@/server/portfolio-core";
import { getPitchReportFn } from "@/server/portfolio-fn";
import type { SharedBranding } from "@/server/sharing";

// A "#rrggbb" color: accepts "#0f766e", rejects "red" or "#fff", which fall back to the default.
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const FALLBACK_COLOR = "#4338ca";

export const Route = createFileRoute("/pitch/$token")({
	loader: ({ params }) => getPitchReportFn({ data: { token: params.token.slice(0, MAX_PUBLIC_TOKEN_LENGTH) } }),
	head: ({ loaderData }) => ({
		meta: [
			{
				title:
					loaderData?.status === "ok"
						? tl(
								`${loaderData.report.name} · Audit de visibilité IA`,
								`${loaderData.report.name} · AI Visibility Audit`,
							)
						: tl("Audit de visibilité IA", "AI Visibility Audit"),
			},
			{ name: "robots", content: "noindex, nofollow, noarchive" },
			{ name: "referrer", content: "no-referrer" },
		],
	}),
	component: PitchPage,
});

function Header({ branding }: { branding: SharedBranding | null }) {
	return (
		<header className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-6 py-5">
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

function Headline({ report, color }: { report: PitchReport; color: string }) {
	const market = marketFor(report.country);
	const lead = report.shareOfVoice.find((row) => !row.isProspect);
	const own = report.shareOfVoice.find((row) => row.isProspect);
	return (
		<section className="space-y-4">
			<h1 className="text-3xl font-bold">{report.name}</h1>
			<p className="text-muted-foreground">
				{tl("Audit de visibilité dans les réponses des IA", "AI answer visibility audit")}
				{market ? tl(`, ${marketName(market, "fr")}`, `, ${marketName(market, "en")}`) : ""}
				{report.readAt ? tl(`, lu le ${shortDate(report.readAt)}`, `, read on ${shortDate(report.readAt)}`) : ""}
			</p>
			<div className="rounded-lg border-l-4 bg-background p-5" style={{ borderLeftColor: color }}>
				<p className="text-4xl font-bold tabular-nums">{percent(report.visibility)}</p>
				<p className="mt-1 text-muted-foreground">
					{tl(
						`des ${report.answers} réponses d’assistants IA citent ${report.name}.`,
						`of ${report.answers} AI assistant answers name ${report.name}.`,
					)}
					{lead && own && lead.share > own.share
						? tl(
								` ${lead.name} est cité plus souvent (${percent(lead.share)} de part de voix).`,
								` ${lead.name} is named more often (${percent(lead.share)} share of voice).`,
							)
						: ""}
				</p>
			</div>
		</section>
	);
}

function Report({ report, branding }: { report: PitchReport; branding: SharedBranding }) {
	const color = HEX_COLOR.test(branding.color) ? branding.color : FALLBACK_COLOR;
	return (
		<>
			<Headline report={report} color={color} />
			<div className="grid gap-6 lg:grid-cols-2">
				<Card>
					<CardHeader>
						<CardTitle>{tl("Part de voix", "Share of Voice")}</CardTitle>
						<CardDescription>
							{tl(
								"Parmi les réponses qui citent l’entreprise ou un concurrent, la part de chacun.",
								"Among answers naming the company or a competitor, each one's share.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent>
						<ShareBars
							rows={report.shareOfVoice.map((row) => ({ ...row, highlight: row.isProspect }))}
							accent={color}
						/>
					</CardContent>
				</Card>
				<Card>
					<CardHeader>
						<CardTitle>{tl("Par assistant IA", "By AI Assistant")}</CardTitle>
					</CardHeader>
					<CardContent>
						<ShareBars
							rows={report.models.map((row) => ({ name: row.label, share: row.visibility ?? 0, highlight: true }))}
							accent={color}
						/>
					</CardContent>
				</Card>
			</div>
			<Card>
				<CardHeader>
					<CardTitle>{tl("Questions posées", "Questions Asked")}</CardTitle>
					<CardDescription>
						{tl(
							"Les questions qu’un client poserait à une IA, et qui y est cité.",
							"Questions a customer would ask an AI, and who gets named.",
						)}
					</CardDescription>
				</CardHeader>
				<CardContent>
					<table className="w-full text-sm">
						<thead className="text-left text-muted-foreground">
							<tr>
								<th scope="col" className="py-2 pr-3 font-medium">
									{tl("Question", "Question")}
								</th>
								<th scope="col" className="py-2 pr-3 font-medium">
									{tl(`${report.name} cité`, `${report.name} named`)}
								</th>
								<th scope="col" className="py-2 font-medium">
									{tl("Concurrents cités", "Competitors Named")}
								</th>
							</tr>
						</thead>
						<tbody>
							{report.prompts.map((row) => (
								<tr key={row.prompt} className="border-t align-top">
									<td className="py-2 pr-3">{row.prompt}</td>
									<td className="py-2 pr-3 tabular-nums">
										{tl(`${row.mentioned} sur ${row.answers}`, `${row.mentioned} of ${row.answers}`)}
									</td>
									<td className="py-2">{row.competitors.length > 0 ? row.competitors.join(", ") : "—"}</td>
								</tr>
							))}
						</tbody>
					</table>
				</CardContent>
			</Card>
			{report.topDomains.length > 0 && (
				<Card>
					<CardHeader>
						<CardTitle>{tl("Sources citées par les IA", "Sources AI Assistants Cited")}</CardTitle>
					</CardHeader>
					<CardContent>
						<ol className="space-y-2 text-sm">
							{report.topDomains.map((domain) => (
								<li key={domain.domain} className="flex justify-between gap-4">
									<span className="truncate">{domain.domain}</span>
									<span className="text-muted-foreground">{domain.citations}</span>
								</li>
							))}
						</ol>
					</CardContent>
				</Card>
			)}
			<footer className="space-y-1 pb-4 text-center text-sm text-muted-foreground">
				<p>
					{tl(
						"Mesure ponctuelle : chaque question a été posée une fois à chaque assistant. Les réponses des IA varient d’un jour à l’autre ; un suivi régulier donne une tendance fiable.",
						"A one-off reading: each question was asked once of each assistant. AI answers vary from day to day; regular tracking gives a reliable trend.",
					)}
				</p>
				{report.expiresAt && (
					<p>
						{tl(
							`Ce lien expire le ${shortDate(report.expiresAt)}.`,
							`This link expires on ${shortDate(report.expiresAt)}.`,
						)}
					</p>
				)}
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

function PitchPage() {
	const result = Route.useLoaderData();
	return (
		<div className="min-h-screen bg-muted/40" lang={getLocale()}>
			<Header branding={result.status === "ok" ? result.branding : null} />
			<main className="mx-auto max-w-4xl space-y-6 px-6 pb-16">
				{result.status === "ok" && <Report report={result.report} branding={result.branding} />}
				{result.status === "not-found" && (
					<Message
						title={tl("Lien indisponible", "Link Unavailable")}
						body={tl(
							"Ce rapport n’existe pas, a expiré ou a été désactivé. Demandez un nouveau lien à l’agence qui vous l’a envoyé.",
							"This report doesn't exist, has expired or was disabled. Ask the agency that sent it for a new link.",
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
