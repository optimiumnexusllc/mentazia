/** The proof pages of the public site: published case studies and how Mentazia measures. */

import { getLocale } from "@workspace/i18n";
import type { PublicBarometer } from "@workspace/lib/proof/barometer/store";
import { formatDay, wilsonInterval } from "@workspace/lib/proof/case-study";
import { buttonVariants } from "@workspace/ui/components/button";
import { useId } from "react";
import { CaseStudyPeriods, CaseStudyView } from "@/components/proof/case-study-view";
import type { PublicStudyView } from "@/server/case-studies-public-fn";
import { API_ENGINE_IDS, INTERFACE_ENGINE_IDS, listEngines } from "./engines";
import { Breadcrumbs, CtaBand, l, MarketingShell } from "./layout";
import { caseStudyPath, PAGES } from "./paths";

const home = () => ({ name: l({ fr: "Accueil", en: "Home" }), href: l(PAGES.home) });
const locale = () => (getLocale() === "en" ? "en" : "fr");

export function CaseStudiesPage({ studies }: { studies: PublicStudyView[] }) {
	const current = locale();
	return (
		<MarketingShell alternate={PAGES.caseStudies}>
			<section className="mx-auto max-w-4xl px-6 pt-10 pb-8">
				<Breadcrumbs items={[home(), { name: l({ fr: "Études de cas", en: "Case studies" }) }]} />
				<h1 className="mt-6 text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">
					{l({ fr: "Études de cas, chiffres à l’appui", en: "Case studies, with the figures" })}
				</h1>
				<p className="mt-5 max-w-3xl text-pretty text-lg text-muted-foreground">
					{l({
						fr: "Chaque étude compare la visibilité d’une marque dans les réponses des IA avant et après son plan d’action, avec les vrais relevés, leur marge d’incertitude et les dates. Elle n’est publiée qu’avec l’accord écrit de la marque, sous son nom ou de façon anonyme.",
						en: "Each study compares a brand’s visibility in AI answers before and after its action plan, with the real readings, their margin of uncertainty and the dates. It is published only with the brand’s written consent, under its name or anonymously.",
					})}
				</p>
			</section>
			<section className="mx-auto max-w-4xl px-6 pb-12">
				{studies.length === 0 ? (
					<div className="rounded-2xl border border-dashed p-8">
						<p className="text-lg font-semibold">
							{l({ fr: "Pas encore d’étude publiée.", en: "No study published yet." })}
						</p>
						<p className="mt-2 text-muted-foreground">
							{l({
								fr: "Mentazia est jeune : nous publierons les premiers résultats dès que des marques suivies auront assez de recul et nous auront donné leur accord. En attendant, notre méthode de mesure est publique, et vous pouvez tester votre marque gratuitement.",
								en: "Mentazia is young: we will publish the first results as soon as tracked brands have enough hindsight and have given their consent. Meanwhile our measurement method is public, and you can test your brand for free.",
							})}
						</p>
						<div className="mt-5 flex flex-wrap gap-3">
							<a href={l(PAGES.methodology)} className={buttonVariants({ variant: "outline" })}>
								{l({ fr: "Lire la méthodologie", en: "Read the methodology" })}
							</a>
							<a href={l(PAGES.aiCheck)} className={buttonVariants()}>
								{l({ fr: "Tester ma marque", en: "Test my brand" })}
							</a>
						</div>
					</div>
				) : (
					<ul className="divide-y border-y">
						{studies.map((study) => (
							<li key={study.slug} className="py-6">
								<a href={l(caseStudyPath(study.slug))} className="group block">
									<p className="text-sm text-muted-foreground">{study.displayName}</p>
									<p className="mt-1 text-xl font-semibold group-hover:underline">{study.data.headline[current]}</p>
									<p className="mt-2 text-sm text-muted-foreground">
										{l({ fr: "Après : ", en: "After: " })}
										{formatDay(study.data.periods.after.from, current)} –{" "}
										{formatDay(study.data.periods.after.to, current)}
									</p>
								</a>
							</li>
						))}
					</ul>
				)}
			</section>
		</MarketingShell>
	);
}

export function CaseStudyPage({ study }: { study: PublicStudyView }) {
	const current = locale();
	const data = study.data;
	return (
		<MarketingShell alternate={caseStudyPath(study.slug)}>
			<article className="mx-auto max-w-4xl px-6 pt-10 pb-12">
				<Breadcrumbs
					items={[
						home(),
						{ name: l({ fr: "Études de cas", en: "Case studies" }), href: l(PAGES.caseStudies) },
						{ name: study.displayName },
					]}
				/>
				<p className="mt-8 text-sm text-muted-foreground">
					{study.displayName}
					{data.naming === "anonymized"
						? l({ fr: " (marque anonymisée à sa demande)", en: " (brand anonymized at its request)" })
						: ""}
					{data.website && /^https?:\/\//i.test(data.website) ? (
						<>
							{" "}
							<a href={data.website} rel="nofollow noopener" className="underline">
								{data.website.replace(/^https?:\/\//, "")}
							</a>
						</>
					) : null}
				</p>
				<h1 className="mt-2 text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">
					{data.headline[current]}
				</h1>
				<div className="mt-8 border-y py-5">
					<CaseStudyPeriods data={data} locale={current} />
				</div>
				<div className="mt-10">
					<CaseStudyView data={data} locale={current} />
				</div>
				<div className="mt-10 flex flex-wrap gap-3">
					<a
						className={buttonVariants({ variant: "outline" })}
						href={`/api/case-studies/public/${study.slug}?lang=${current}`}
					>
						{l({ fr: "Télécharger en PDF", en: "Download as PDF" })}
					</a>
					<a className={buttonVariants({ variant: "outline" })} href={l(PAGES.methodology)}>
						{l({ fr: "Comment ces chiffres sont mesurés", en: "How these figures are measured" })}
					</a>
				</div>
			</article>
			<CtaBand
				title={l({ fr: "Et votre marque, que disent les IA ?", en: "And your brand, what do AI say?" })}
				text={l({
					fr: "Mesurez votre visibilité dans ChatGPT, Gemini, Google et les autres en quelques minutes.",
					en: "Measure your visibility in ChatGPT, Gemini, Google and the others in minutes.",
				})}
			/>
		</MarketingShell>
	);
}

type Text = { fr: string; en: string };

interface MethodSection {
	id: string;
	title: Text;
	paragraphs: Text[];
}

const METHOD_UPDATED = "2026-12-13";

const METHOD: MethodSection[] = [
	{
		id: "mesures",
		title: { fr: "Ce que nous mesurons", en: "What we measure" },
		paragraphs: [
			{
				fr: "Chaque marque suit une liste de questions que ses clients posent aux IA (« quelle banque en ligne choisir à Dakar ? »). Pour chacune, Mentazia relève la réponse complète de chaque moteur suivi et y repère la marque, ses concurrents, l’ordre dans lequel ils sont cités, le ton employé et les sources mises en lien.",
				en: "Each brand tracks a list of questions its customers ask AI (“which online bank should I pick in Dakar?”). For each, Mentazia reads every tracked engine’s full answer and finds in it the brand, its competitors, the order they are named in, the tone used and the linked sources.",
			},
			{
				fr: "La visibilité est la part des réponses qui citent la marque. La part de voix compare ses mentions à celles des concurrents suivis. Les questions qui nomment déjà la marque sont exclues des indicateurs : l’IA la citerait forcément, ce qui gonflerait les chiffres.",
				en: "Visibility is the share of answers that mention the brand. Share of voice compares its mentions with those of the tracked competitors. Questions that already name the brand are left out of the indicators: the AI would mention it anyway, which would inflate the figures.",
			},
		],
	},
	{
		id: "moteurs",
		title: { fr: "Moteurs et façon de les lire", en: "Engines and how they are read" },
		paragraphs: [
			{
				fr: `${listEngines(INTERFACE_ENGINE_IDS, "fr")} sont lus sur leur interface publique, comme un internaute les voit, sources et cartes produits comprises, par des fournisseurs spécialisés (Cloro, DataForSEO et d’autres selon l’instance). ${listEngines(API_ENGINE_IDS, "fr")} sont appelés par API (directement ou par un intermédiaire comme OpenRouter) et indiqués comme tels : leur réponse peut différer de celle de l’application grand public.`,
				en: `${listEngines(INTERFACE_ENGINE_IDS, "en")} are read on their public interface, as a user sees them, sources and product cards included, through specialist providers (Cloro, DataForSEO and others depending on the instance). ${listEngines(API_ENGINE_IDS, "en")} are called through an API (directly or through an intermediary such as OpenRouter) and labelled as such: their answer may differ from the consumer app’s.`,
			},
			{
				fr: "Chaque réponse enregistrée garde le moteur, le fournisseur, la version du modèle quand elle est connue, la date, le pays et la langue du relevé. Chaque question est posée dans une conversation neuve, sans compte ni historique, pour éviter toute personnalisation.",
				en: "Each stored answer keeps the engine, the provider, the model version when known, the date, and the country and language it was read in. Each question is asked in a fresh conversation, with no account or history, to avoid any personalization.",
			},
		],
	},
	{
		id: "frequence",
		title: { fr: "Fréquence et échantillon", en: "Frequency and sample" },
		paragraphs: [
			{
				fr: "Selon l’offre, chaque question est relevée une fois par semaine (offre gratuite), une fois par jour ou quatre fois par jour, sur chaque moteur choisi. Plus il y a de relevés, plus l’incertitude baisse : c’est pourquoi nous indiquons toujours le nombre de réponses derrière un chiffre.",
				en: "Depending on the plan, each question is read once a week (free plan), once a day or four times a day, on each chosen engine. The more readings, the lower the uncertainty: this is why we always state how many answers stand behind a figure.",
			},
		],
	},
	{
		id: "localisation",
		title: { fr: "Pays et langue", en: "Country and language" },
		paragraphs: [
			{
				fr: "Les IA ne répondent pas pareil à Abidjan, Dakar ou Paris. Chaque marque choisit le pays et la langue de ses relevés (230 pays, 93 langues). Quand un fournisseur sait cibler ce pays, la réponse est lue sur place ; sinon la question porte une consigne neutre de pays, ou la réponse est marquée « sans localisation ». Ce marquage est visible dans le tableau de bord.",
				en: "AI do not answer the same in Abidjan, Dakar or Paris. Each brand picks the country and language of its readings (230 countries, 93 languages). When a provider can target that country, the answer is read there; otherwise the question carries a neutral country note, or the answer is marked “not localized”. That mark is visible in the dashboard.",
			},
		],
	},
	{
		id: "variance",
		title: { fr: "Variance des réponses et intervalle de confiance", en: "Answer variance and confidence interval" },
		paragraphs: [
			{
				fr: "Posez deux fois la même question à une IA : la réponse change. Une visibilité de 30 % mesurée sur 20 réponses n’a donc pas la même valeur que sur 400. Nous calculons un intervalle de confiance à 95 % (méthode de Wilson) : la plage dans laquelle se situe très probablement la vraie visibilité. Essayez ci-dessous.",
				en: "Ask an AI the same question twice: the answer changes. A 30% visibility measured on 20 answers is therefore not worth the same as on 400. We compute a 95% confidence interval (Wilson method): the range the true visibility most likely sits in. Try it below.",
			},
			{
				fr: "Pour dire qu’une visibilité a vraiment changé, nous comparons les deux périodes question par question (test apparié au seuil de 95 %), car les réponses à une même question se ressemblent. Nous ne parlons de progrès que si l’écart dépasse cette marge. Une étude n’est publiable qu’avec au moins 60 réponses par période et 5 questions suivies sur les deux périodes, sur les mêmes moteurs avant et après.",
				en: "To say a visibility really changed, we compare the two periods question by question (paired test at the 95% level), since answers to the same question are alike. We speak of progress only when the change exceeds that margin. A study can only be published with at least 60 answers per period and 5 questions tracked in both periods, on the same engines before and after.",
			},
		],
	},
	{
		id: "detection",
		title: { fr: "Repérage des marques", en: "Finding brands in answers" },
		paragraphs: [
			{
				fr: "La marque est repérée par son nom, ses variantes déclarées et son site, puis un modèle de lecture dédié vérifie qu’il s’agit bien d’elle (et pas d’un homonyme) et juge le ton. Les réponses restent consultables une à une : chacun peut vérifier ce qui a été compté.",
				en: "The brand is found by its name, its declared variants and its site, then a dedicated reading model checks that it really is the brand (not a namesake) and judges the tone. Answers remain viewable one by one: anyone can check what was counted.",
			},
		],
	},
	{
		id: "robots",
		title: { fr: "Vérification des robots IA", en: "Verifying AI crawlers" },
		paragraphs: [
			{
				fr: "Un robot qui se présente comme GPTBot n’en est pas forcément un. Nous retenons la meilleure preuve publiée par son éditeur : la signature cryptographique de la requête (Web Bot Auth), sinon ses adresses IP officielles, sinon une double recherche DNS. Les imitations sont comptées à part et exclues des totaux. Les listes d’adresses et annuaires de clés sont relus chaque jour, et leur format est contrôlé.",
				en: "A crawler presenting itself as GPTBot is not necessarily one. We keep the best proof its publisher offers: the request’s cryptographic signature (Web Bot Auth), else its official IP addresses, else a double DNS lookup. Impersonators are counted apart and left out of totals. Address lists and key directories are re-read daily and their format is checked.",
			},
		],
	},
	{
		id: "fiabilite",
		title: { fr: "Fiabilité des sources", en: "Source reliability" },
		paragraphs: [
			{
				fr: "Chaque service externe (fournisseurs IA, Google Search Console et Analytics, Bing, DataForSEO, listes de robots) est testé chaque jour en lecture seule, et sa réponse est comparée au format attendu. Si un fournisseur change son format ou tombe en panne, l’équipe est prévenue avant que les chiffres ne soient faussés.",
				en: "Each external service (AI providers, Google Search Console and Analytics, Bing, DataForSEO, crawler lists) is tested daily read-only, and its answer is compared with the expected format. If a provider changes its format or goes down, the team is warned before figures are skewed.",
			},
		],
	},
	{
		id: "limites",
		title: { fr: "Limites", en: "Limits" },
		paragraphs: [
			{
				fr: "Nos relevés décrivent ce que voit un internaute anonyme, pas un utilisateur connecté avec son historique. Les fournisseurs ne couvrent pas tous les pays sur tous les moteurs. Les relevés d’un même jour ne sont pas totalement indépendants (mêmes questions), l’intervalle affiché est donc une approximation. Le trafic venu des IA est un minimum : beaucoup d’applications ne transmettent pas leur origine. Un avant/après montre une évolution, pas une causalité certaine : d’autres facteurs (saison, actualité, mise à jour d’un modèle) peuvent jouer, et nous le disons.",
				en: "Our readings describe what an anonymous user sees, not a signed-in user with a history. Providers do not cover every country on every engine. Readings of a same day are not fully independent (same questions), so the interval shown is an approximation. Traffic from AI is a floor: many apps do not pass on their origin. A before/after shows a change, not certain causation: other factors (season, news, a model update) can play, and we say so.",
			},
		],
	},
];

const PERCENT = 100;

// A placeholder in a calculator sentence: matches "{answers}" → (answers); rejects "{ pas une clé }".
// https://regex101.com/?flavor=javascript&regex=%5C%7B%28%5Cw%2B%29%5C%7D&flags=g&testString=%7Bmentioned%7D%20r%C3%A9ponses%20sur%20%7Banswers%7D%0A%7B%20pas%20une%20cl%C3%A9%20%7D
const PLACEHOLDER = /\{(\w+)\}/g;

/** A sentence with numbers the site script refills as the sliders move (it reads the template it carries). */
function CalcText({
	as: Tag = "p",
	template,
	values,
	className,
}: {
	as?: "p" | "caption" | "span";
	template: string;
	values: Record<string, string>;
	className?: string;
}) {
	return (
		<Tag className={className} data-calc-text={template}>
			{template.replace(PLACEHOLDER, (whole, key: string) => values[key] ?? whole)}
		</Tag>
	);
}

const START_ANSWERS = 40;
const START_RATE = 30;
const LADDER = [20, 60, 120, 400, 1200];

/**
 * Drag the number of answers and the rate observed: the 95% range around it narrows as answers accumulate.
 * Rendered for the starting values; site-script.js recomputes it as the sliders move (no React on the page).
 */
function UncertaintyExplorer() {
	const current = locale();
	const answersId = useId();
	const rateId = useId();
	const answers = START_ANSWERS;
	const rate = START_RATE;
	const suffix = current === "fr" ? " %" : "%";
	const mentioned = Math.round((rate / PERCENT) * answers);
	const interval = wilsonInterval(mentioned, answers) ?? { low: 0, high: 0 };
	const pct = (value: number) => `${Math.round(value * PERCENT)}${suffix}`;
	const values: Record<string, string> = {
		mentioned: String(mentioned),
		answers: String(answers),
		measured: pct(mentioned / answers),
		low: pct(interval.low),
		high: pct(interval.high),
		rate: pct(rate / PERCENT),
	};
	const ladder = LADDER.map((n) => ({ n, interval: wilsonInterval(Math.round((rate / PERCENT) * n), n) }));
	return (
		<div className="rounded-2xl border bg-white p-6 shadow-sm" data-calc="wilson" data-percent-suffix={suffix}>
			<CalcText
				className="text-lg font-semibold"
				values={values}
				template={l({
					fr: "{mentioned} réponses sur {answers} citent la marque",
					en: "{mentioned} answers out of {answers} mention the brand",
				})}
			/>
			<CalcText
				className="mt-1 text-muted-foreground"
				values={values}
				template={l({
					fr: "Visibilité mesurée {measured} ; la vraie valeur est très probablement entre {low} et {high}.",
					en: "Measured visibility {measured}; the true value most likely lies between {low} and {high}.",
				})}
			/>
			<div className="relative mt-5 h-6 rounded-sm bg-slate-100" aria-hidden>
				<span
					data-calc-band
					className="absolute inset-y-1 rounded-sm bg-indigo-200 transition-all motion-reduce:transition-none"
					style={{ left: `${interval.low * PERCENT}%`, width: `${(interval.high - interval.low) * PERCENT}%` }}
				/>
				<span
					data-calc-marker
					className="absolute top-0 h-6 w-1 -translate-x-1/2 rounded-sm bg-indigo-700"
					style={{ left: `${(mentioned / answers) * PERCENT}%` }}
				/>
			</div>
			<div className="mt-1 flex justify-between text-xs text-muted-foreground" aria-hidden>
				<span>0</span>
				<span>{pct(1)}</span>
			</div>
			<div className="mt-6 grid gap-5 sm:grid-cols-2">
				<label htmlFor={answersId} className="space-y-2 text-sm">
					<span className="font-medium">{l({ fr: "Nombre de réponses relevées", en: "Answers read" })}</span>
					<input
						id={answersId}
						type="range"
						min={10}
						max={1200}
						step={10}
						defaultValue={answers}
						data-calc-input="answers"
						className="w-full accent-indigo-700"
					/>
					<CalcText
						as="span"
						className="block tabular-nums text-muted-foreground"
						values={values}
						template="{answers}"
					/>
				</label>
				<label htmlFor={rateId} className="space-y-2 text-sm">
					<span className="font-medium">{l({ fr: "Visibilité observée", en: "Observed visibility" })}</span>
					<input
						id={rateId}
						type="range"
						min={0}
						max={100}
						defaultValue={rate}
						data-calc-input="rate"
						className="w-full accent-indigo-700"
					/>
					<CalcText as="span" className="block tabular-nums text-muted-foreground" values={values} template="{rate}" />
				</label>
			</div>
			<table className="mt-6 w-full text-left text-sm tabular-nums">
				<CalcText
					as="caption"
					className="mb-2 text-left text-muted-foreground"
					values={values}
					template={l({
						fr: "Pour la même visibilité de {rate}, la marge selon le nombre de réponses :",
						en: "For the same {rate} visibility, the margin by number of answers:",
					})}
				/>
				<thead>
					<tr className="border-b text-muted-foreground">
						<th className="py-1.5 font-medium">{l({ fr: "Réponses", en: "Answers" })}</th>
						<th className="py-1.5 font-medium">{l({ fr: "Intervalle à 95 %", en: "95% interval" })}</th>
					</tr>
				</thead>
				<tbody>
					{ladder.map((row) => (
						<tr key={row.n} className="border-b last:border-0">
							<td className="py-1.5">{row.n}</td>
							<td className="py-1.5" data-calc-row={row.n}>
								{row.interval ? `${pct(row.interval.low)} – ${pct(row.interval.high)}` : "—"}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

export function MethodologyPage() {
	const current = locale();
	return (
		<MarketingShell alternate={PAGES.methodology}>
			<section className="mx-auto max-w-4xl px-6 pt-10 pb-10">
				<Breadcrumbs items={[home(), { name: l({ fr: "Méthodologie", en: "Methodology" }) }]} />
				<h1 className="mt-6 text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">
					{l({ fr: "Comment Mentazia mesure", en: "How Mentazia measures" })}
				</h1>
				<p className="mt-5 max-w-3xl text-pretty text-lg text-muted-foreground">
					{l({
						fr: "Une mesure de visibilité dans les IA ne vaut que si l’on sait d’où elle vient et quelle est sa marge d’erreur. Voici, sans jargon, ce que nous relevons, comment, et ce que nos chiffres ne disent pas.",
						en: "A visibility measure in AI is only worth something if you know where it comes from and how wide its margin of error is. Here, without jargon, is what we read, how, and what our figures do not say.",
					})}
				</p>
				<p className="mt-4 text-sm text-muted-foreground">
					{l({ fr: "Mis à jour le ", en: "Updated on " })}
					<time dateTime={METHOD_UPDATED}>{formatDay(METHOD_UPDATED, current)}</time>
				</p>
			</section>
			<div className="mx-auto grid max-w-6xl gap-10 px-6 pb-12 lg:grid-cols-[220px_1fr]">
				<aside className="hidden lg:block">
					<nav className="sticky top-24 space-y-2 text-sm" aria-label={l({ fr: "Sommaire", en: "Contents" })}>
						{METHOD.map((section) => (
							<a key={section.id} href={`#${section.id}`} className="block text-muted-foreground hover:text-foreground">
								{l(section.title)}
							</a>
						))}
					</nav>
				</aside>
				<article className="max-w-3xl space-y-12">
					{METHOD.map((section) => (
						<section key={section.id} id={section.id} className="scroll-mt-24 space-y-4">
							<h2 className="text-2xl font-bold">{l(section.title)}</h2>
							{section.paragraphs.map((paragraph) => (
								<p key={paragraph.fr} className="text-lg leading-relaxed text-foreground/90">
									{l(paragraph)}
								</p>
							))}
							{section.id === "variance" ? <UncertaintyExplorer /> : null}
						</section>
					))}
					<p className="text-sm text-muted-foreground">
						{l({ fr: "Des résultats publiés selon cette méthode : ", en: "Results published with this method: " })}
						<a href={l(PAGES.caseStudies)} className="underline">
							{l({ fr: "études de cas", en: "case studies" })}
						</a>
						.
					</p>
				</article>
			</div>
			<CtaBand
				title={l({ fr: "Voyez la méthode à l’œuvre sur votre marque", en: "See the method at work on your brand" })}
				text={l({
					fr: "Le test IA gratuit relève ce que ChatGPT, Gemini et Google répondent sur votre secteur.",
					en: "The free AI check reads what ChatGPT, Gemini and Google answer about your industry.",
				})}
			/>
		</MarketingShell>
	);
}

function countryName(code: string, current: "fr" | "en"): string {
	try {
		return new Intl.DisplayNames([current], { type: "region" }).of(code) ?? code;
	} catch {
		return code;
	}
}

function monthLabel(month: string, current: "fr" | "en"): string {
	return new Intl.DateTimeFormat(current === "fr" ? "fr-FR" : "en-US", {
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	}).format(new Date(`${month}-01T00:00:00Z`));
}

function BarometerPanel({ panel }: { panel: PublicBarometer }) {
	const current = locale();
	const snapshot = panel.snapshot;
	const pct = (value: number) => `${Math.round(value * 100)}${current === "fr" ? " %" : "%"}`;
	const max = Math.max(0.05, ...snapshot.brands.map((brand) => brand.interval.high));
	const at = (value: number) => `${(value / max) * 100}%`;
	return (
		<section id={panel.slug} className="scroll-mt-24 border-t py-10">
			<h2 className="text-2xl font-bold">
				{snapshot.sector[current]} · {countryName(snapshot.country, current)}
			</h2>
			<p className="mt-2 text-sm text-muted-foreground">
				{l({
					fr: `${monthLabel(snapshot.month, current)} : ${snapshot.answers} réponses à ${snapshot.prompts} questions publiques, sur ${snapshot.engines.length} moteur(s).`,
					en: `${monthLabel(snapshot.month, current)}: ${snapshot.answers} answers to ${snapshot.prompts} public questions, on ${snapshot.engines.length} engine(s).`,
				})}
				{snapshot.unlocalized > 0
					? l({
							fr: ` Dont ${snapshot.unlocalized} lues sans localisation dans ce pays.`,
							en: ` Of which ${snapshot.unlocalized} read without localization in this country.`,
						})
					: ""}
			</p>
			<ol className="mt-6 space-y-4">
				{snapshot.brands.map((brand, index) => (
					<li key={brand.name} className="grid gap-2 sm:grid-cols-[14rem_1fr_7rem] sm:items-center sm:gap-6">
						<p className="font-medium">
							<span className="mr-2 tabular-nums text-muted-foreground">{index + 1}.</span>
							{brand.name}
						</p>
						<div className="relative h-5 rounded-sm bg-slate-100" aria-hidden>
							<span
								className="absolute inset-y-1 rounded-sm bg-indigo-200"
								style={{
									left: at(brand.interval.low),
									width: `calc(${at(brand.interval.high)} - ${at(brand.interval.low)})`,
								}}
							/>
							<span
								className="absolute top-0 h-5 w-1 -translate-x-1/2 rounded-sm bg-indigo-700"
								style={{ left: at(brand.visibility) }}
							/>
						</div>
						<p className="text-sm tabular-nums">
							<span className="font-semibold">{pct(brand.visibility)}</span>{" "}
							<span className="text-muted-foreground">
								({pct(brand.interval.low)}–{pct(brand.interval.high)})
							</span>
						</p>
					</li>
				))}
			</ol>
			<p className="mt-4 text-xs text-muted-foreground">
				{l({
					fr: "Part des réponses qui citent la marque ; entre parenthèses et en bande, l’intervalle de confiance à 95 %. Deux marques dont les bandes se chevauchent ne se distinguent pas avec certitude.",
					en: "Share of answers naming the brand; in brackets and as a band, the 95% confidence interval. Two brands whose bands overlap cannot be told apart with confidence.",
				})}
			</p>
			{panel.history.length > 1 ? (
				<details className="mt-4 text-sm">
					<summary className="cursor-pointer text-muted-foreground">
						{l({ fr: "Mois précédents", en: "Previous months" })}
					</summary>
					<table className="mt-2 w-full text-left text-xs tabular-nums">
						<thead>
							<tr className="text-muted-foreground">
								<th className="py-1 font-medium">{l({ fr: "Mois", en: "Month" })}</th>
								<th className="py-1 font-medium">{l({ fr: "Réponses", en: "Answers" })}</th>
								<th className="py-1 font-medium">{l({ fr: "Marques en tête", en: "Leading brands" })}</th>
							</tr>
						</thead>
						<tbody>
							{panel.history.map((month) => (
								<tr key={month.month} className="border-t">
									<td className="py-1">{monthLabel(month.month, current)}</td>
									<td className="py-1">{month.answers}</td>
									<td className="py-1">
										{month.leaders.map((leader) => `${leader.name} ${pct(leader.visibility)}`).join(", ")}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</details>
			) : null}
		</section>
	);
}

export function BarometerPage({ barometer }: { barometer: { enabled: boolean; panels: PublicBarometer[] } }) {
	const { enabled, panels } = barometer;
	return (
		<MarketingShell alternate={PAGES.barometer}>
			<section className="mx-auto max-w-4xl px-6 pt-10 pb-6">
				<Breadcrumbs items={[home(), { name: l({ fr: "Baromètre IA", en: "AI barometer" }) }]} />
				<h1 className="mt-6 text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">
					{l({ fr: "Baromètre de la visibilité IA", en: "AI visibility barometer" })}
				</h1>
				<p className="mt-5 max-w-3xl text-pretty text-lg text-muted-foreground">
					{l(
						enabled
							? {
									fr: "Chaque mois, nous posons les mêmes questions publiques aux IA, secteur par secteur et pays par pays, en commençant par l’Afrique francophone, et nous comptons les marques qu’elles citent. Ces relevés sont faits pour ce baromètre : aucune donnée de nos clients n’y entre.",
									en: "Every month we ask AI the same public questions, sector by sector and country by country, starting with French-speaking Africa, and count the brands they name. These readings are made for this barometer: none of our customers’ data goes in.",
								}
							: {
									fr: "Le baromètre posera chaque mois les mêmes questions publiques aux IA, secteur par secteur et pays par pays, en commençant par l’Afrique francophone, et comptera les marques qu’elles citent. Ces relevés seront faits pour lui seul : aucune donnée de nos clients n’y entrera.",
									en: "The barometer will ask AI the same public questions every month, sector by sector and country by country, starting with French-speaking Africa, and count the brands they name. These readings will be made for it alone: none of our customers’ data will go in.",
								},
					)}
				</p>
				{panels.length > 1 ? (
					<nav className="mt-6 flex flex-wrap gap-2 text-sm" aria-label={l({ fr: "Secteurs", en: "Sectors" })}>
						{panels.map((panel) => (
							<a key={panel.slug} href={`#${panel.slug}`} className="rounded-full border px-3 py-1 hover:bg-muted">
								{panel.snapshot.sector[locale()]} · {panel.snapshot.country}
							</a>
						))}
					</nav>
				) : null}
			</section>
			<div className="mx-auto max-w-4xl px-6 pb-12">
				{panels.length === 0 ? (
					<p className="rounded-2xl border border-dashed p-8 text-muted-foreground">
						{l(
							enabled
								? {
										fr: "Le premier baromètre sera publié dès qu’un mois de relevés réunira assez de réponses.",
										en: "The first barometer will be published as soon as a month of readings has enough answers.",
									}
								: {
										fr: "Le baromètre est en préparation : les relevés n’ont pas encore commencé.",
										en: "The barometer is in preparation: readings have not started yet.",
									},
						)}
					</p>
				) : (
					panels.map((panel) => <BarometerPanel key={panel.slug} panel={panel} />)
				)}
				<p className="mt-8 text-sm text-muted-foreground">
					<a href={`${l(PAGES.methodology)}#variance`} className="underline">
						{l({ fr: "Méthodologie et marge d’incertitude", en: "Methodology and margin of uncertainty" })}
					</a>
				</p>
			</div>
		</MarketingShell>
	);
}
