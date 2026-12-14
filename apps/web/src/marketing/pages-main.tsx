import {
	IconArrowRight,
	IconChartBar,
	IconCheck,
	IconFileTypePdf,
	IconLanguage,
	IconLock,
	IconMessageChatbot,
	IconScale,
	IconSearch,
	IconShieldCheck,
	IconTargetArrow,
	IconUsers,
} from "@tabler/icons-react";
import { BRAND } from "@workspace/config/brand";
import { planPrice } from "@workspace/config/currency";
import { AGENCY_TOOLS_PLANS, PLAN_KEYS, PLANS } from "@workspace/config/plans";
import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import { CurrencyPicker, money, usePreferredCurrency } from "@/components/currency";
import type { PreferredCurrency } from "@/server/currency-fn";
import { type Faq, FEATURES, HOME_FAQ, INDUSTRIES } from "./content";
import { CtaBand, l, MarketingShell, quote } from "./layout";
import { APP_URL, industryPath, type Localized, PAGES } from "./paths";

const ENGINES = [
	"ChatGPT",
	"Google AI Mode",
	"AI Overviews",
	"Gemini",
	"Copilot",
	"Claude",
	"Perplexity",
	"Mistral",
	"DeepSeek",
	"Qwen",
	"Kimi",
	"Grok",
];

export function FaqList({ faqs }: { faqs: Faq[] }) {
	return (
		<div className="divide-y rounded-2xl border">
			{faqs.map((faq) => (
				<details key={faq.q.fr} className="group p-5">
					<summary className="cursor-pointer list-none font-medium marker:hidden">
						<span className="flex items-center justify-between gap-4">
							{l(faq.q)}
							<span aria-hidden className="text-muted-foreground transition group-open:rotate-45">
								+
							</span>
						</span>
					</summary>
					<p className="mt-3 text-muted-foreground">{l(faq.a)}</p>
				</details>
			))}
		</div>
	);
}

export function SectionTitle({ eyebrow, title, text }: { eyebrow?: string; title: string; text?: string }) {
	return (
		<div className="mx-auto max-w-3xl text-center">
			{eyebrow && <p className="text-sm font-semibold text-primary uppercase tracking-wide">{eyebrow}</p>}
			<h2 className="mt-2 text-balance text-3xl font-bold tracking-tight sm:text-4xl">{title}</h2>
			{text && <p className="mt-4 text-pretty text-lg text-muted-foreground">{text}</p>}
		</div>
	);
}

const legalUrl = (slug: string) => `${APP_URL}/legal/${slug}`;

/** Only facts that the methodology, privacy policy and plans already state; no clients or testimonials yet. */
function WhyMentazia() {
	const reasons = [
		{
			icon: IconScale,
			title: { fr: "Des mesures vérifiables", en: "Measures You Can Check" },
			text: {
				fr: "Vous voyez les réponses réelles des IA. Les questions qui citent déjà votre nom sont exclues des indicateurs, et chaque chiffre affiche sa marge d’incertitude.",
				en: "You see the real AI answers. Questions that already name you are left out of the metrics, and every figure shows its margin of error.",
			},
			link: { href: l(PAGES.methodology), label: l({ fr: "Lire la méthodologie", en: "Read the methodology" }) },
		},
		{
			icon: IconLanguage,
			title: { fr: "Pensé pour vos marchés", en: "Built for Your Markets" },
			text: {
				fr: "Interface en français et en anglais, prix en francs CFA, en euros ou en dollars, et questions posées dans le pays et la langue de vos clients, d’Abidjan à Montréal.",
				en: "French and English interface, prices in CFA francs, euros or dollars, and questions asked in your customers’ country and language, from Abidjan to Montreal.",
			},
			link: { href: l(PAGES.pricing), label: l({ fr: "Voir les tarifs", en: "See pricing" }) },
		},
		{
			icon: IconUsers,
			title: { fr: "Pour les marques et les agences", en: "For Brands and Agencies" },
			text: {
				fr: "Une marque seule ou un portefeuille de clients : rapports PDF à vos couleurs et tableau de bord client partagé à partir de l’offre Pro.",
				en: "One brand or a client portfolio: PDF reports in your colors and a shared client dashboard from the Pro plan up.",
			},
			link: { href: l(PAGES.features), label: l({ fr: "Voir les fonctionnalités", en: "See features" }) },
		},
		{
			icon: IconLock,
			title: { fr: "Vos données protégées", en: "Your Data Protected" },
			text: {
				fr: `Échanges chiffrés, secrets chiffrés au repos, sauvegardes quotidiennes. Paiement par Stripe : nous ne stockons jamais votre carte. Vos données ne sont jamais vendues. Édité par ${BRAND.legalEntity}.`,
				en: `Encrypted connections, secrets encrypted at rest, daily backups. Payment through Stripe: we never store your card. Your data is never sold. Published by ${BRAND.legalEntity}.`,
			},
			link: { href: legalUrl("privacy"), label: l({ fr: "Politique de confidentialité", en: "Privacy policy" }) },
		},
	];
	return (
		<section className="mx-auto max-w-6xl px-6 py-20">
			<SectionTitle
				eyebrow={l({ fr: "Pourquoi Mentazia", en: "Why Mentazia" })}
				title={l({ fr: "Des chiffres honnêtes, un plan concret", en: "Honest Numbers, a Concrete Plan" })}
			/>
			<ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
				{reasons.map((reason) => (
					<li key={reason.title.fr} className="flex flex-col rounded-2xl border p-6">
						<reason.icon className="size-7 text-primary" aria-hidden />
						<h3 className="mt-4 font-semibold">{l(reason.title)}</h3>
						<p className="mt-2 flex-1 text-sm text-muted-foreground">{l(reason.text)}</p>
						<a
							href={reason.link.href}
							className="mt-4 text-sm font-medium text-primary underline-offset-4 hover:underline"
						>
							{reason.link.label}
						</a>
					</li>
				))}
			</ul>
		</section>
	);
}

export function HomePage({ initialCurrency }: { initialCurrency?: PreferredCurrency }) {
	const { currency } = usePreferredCurrency(initialCurrency);
	const entryPrice = money(Math.min(...PLAN_KEYS.map((key) => planPrice(key, currency).monthly)), currency);
	const steps = [
		{
			icon: IconMessageChatbot,
			title: { fr: "1. Vos questions clés", en: "1. Your key questions" },
			text: {
				fr: "Choisissez les questions que vos clients posent aux IA. Mentazia les suggère à partir de votre site.",
				en: "Pick the questions your customers ask AI. Mentazia suggests them from your website.",
			},
		},
		{
			icon: IconChartBar,
			title: { fr: "2. Une mesure chaque jour", en: "2. A daily measure" },
			text: {
				fr: "Nous les posons chaque jour aux moteurs d’IA de votre choix et mesurons qui est recommandé, à quel rang, sur quel ton, avec quelles sources.",
				en: "We ask them daily to the AI engines you choose and measure who gets recommended, at what rank, in what tone, from which sources.",
			},
		},
		{
			icon: IconTargetArrow,
			title: { fr: "3. Un plan pour gagner", en: "3. A plan to win" },
			text: {
				fr: "Corrections techniques prêtes à copier, contenus à publier, sources où être présent : vous savez quoi faire lundi matin.",
				en: "Technical fixes ready to paste, content to publish, sources to be present on: you know what to do on Monday morning.",
			},
		},
	];
	return (
		<MarketingShell alternate={PAGES.home}>
			<section className="bg-gradient-to-b from-indigo-50/80 to-background">
				<div className="mx-auto max-w-6xl px-6 pt-16 pb-20 text-center sm:pt-24">
					<p className="mx-auto mb-5 inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs font-medium text-primary">
						<IconShieldCheck className="size-3.5" aria-hidden />
						{l({
							fr: "Pour les marques et les agences, en français et en anglais",
							en: "For brands and agencies, in French and English",
						})}
					</p>
					<h1 className="mx-auto max-w-4xl text-balance text-4xl font-extrabold tracking-tight sm:text-6xl">
						{l({ fr: "Soyez la marque que les IA recommandent", en: "Be the brand AI recommends" })}
					</h1>
					<p className="mx-auto mt-6 max-w-2xl text-pretty text-lg text-muted-foreground sm:text-xl">
						{l({
							fr: "Vos clients demandent conseil à ChatGPT, Gemini, Perplexity et Google AI. Mentazia mesure chaque jour si ces IA vous citent, face à vos concurrents, et vous dit quoi faire pour gagner leurs recommandations.",
							en: "Your customers ask ChatGPT, Gemini, Perplexity and Google AI for advice. Mentazia measures daily whether those AIs mention you versus your competitors, and tells you what to do to win their recommendations.",
						})}
					</p>
					<div className="mt-9 flex flex-wrap justify-center gap-3">
						<a
							href={l(PAGES.aiCheck)}
							className={cn(
								buttonVariants({ size: "lg" }),
								"h-auto max-w-full whitespace-normal py-2.5 text-center leading-snug",
							)}
						>
							{l({ fr: "Tester ma marque gratuitement", en: "Check My Brand for Free" })}
							<IconArrowRight className="size-4" aria-hidden />
						</a>
						<a href={l(PAGES.audit)} className={buttonVariants({ size: "lg", variant: "outline" })}>
							{l({ fr: "Auditer mon site gratuitement", en: "Audit My Site for Free" })}
						</a>
					</div>
					<p className="mt-4 text-sm text-muted-foreground">
						{l({ fr: "Sans compte · résultat en moins d’une minute", en: "No account · results in under a minute" })}
					</p>
					<p className="mt-2 text-sm text-muted-foreground">
						{l({
							fr: `Offre gratuite sans carte bancaire · offres payantes dès ${entryPrice} par mois, sans engagement · `,
							en: `Free plan, no credit card · paid plans from ${entryPrice} a month, no commitment · `,
						})}
						<a href={l(PAGES.pricing)} className="font-medium text-primary underline underline-offset-4">
							{l({ fr: "Voir les tarifs", en: "See pricing" })}
						</a>
					</p>
					<div className="mx-auto mt-14 max-w-4xl">
						<p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
							{l({ fr: "12 moteurs d’IA suivis", en: "12 AI engines tracked" })}
						</p>
						<ul className="mt-4 flex flex-wrap justify-center gap-2">
							{ENGINES.map((engine) => (
								<li key={engine} className="rounded-full border bg-background px-3 py-1 text-sm">
									{engine}
								</li>
							))}
						</ul>
					</div>
				</div>
			</section>

			<section className="mx-auto max-w-6xl px-6 py-20">
				<SectionTitle
					eyebrow={l({ fr: "Le nouveau bouche-à-oreille", en: "The new word of mouth" })}
					title={l({
						fr: "La recherche passe des liens aux réponses",
						en: "Search is moving from links to answers",
					})}
					text={l({
						fr: "Quand un assistant IA répond « voici les 5 meilleures options », il ne montre pas dix liens : il recommande quelques marques. Si la vôtre n’en fait pas partie, vous n’êtes même pas sur la liste.",
						en: "When an AI assistant answers “here are the 5 best options”, it doesn’t show ten links: it recommends a few brands. If yours isn’t one of them, you’re not even on the list.",
					})}
				/>
				<div className="mt-14 grid gap-6 md:grid-cols-3">
					{steps.map((step) => (
						<div key={step.title.fr} className="rounded-2xl border p-6">
							<step.icon className="size-7 text-primary" />
							<h3 className="mt-4 text-lg font-semibold">{l(step.title)}</h3>
							<p className="mt-2 text-muted-foreground">{l(step.text)}</p>
						</div>
					))}
				</div>
			</section>

			<WhyMentazia />

			<section className="bg-muted/40 py-20">
				<div className="mx-auto max-w-6xl px-6">
					<SectionTitle
						eyebrow={l({ fr: "Fonctionnalités", en: "Features" })}
						title={l({
							fr: "Tout pour être cité par l’IA, au même endroit",
							en: "Everything to get cited by AI, in one place",
						})}
					/>
					<div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
						{FEATURES.slice(0, 8).map((feature) => (
							<a
								key={feature.id}
								href={`${l(PAGES.features)}#${feature.id}`}
								className="rounded-2xl border bg-background p-5 transition hover:border-primary/40 hover:shadow-sm"
							>
								<h3 className="font-semibold">{l(feature.title)}</h3>
								<p className="mt-2 text-sm text-muted-foreground">{l(feature.text)}</p>
							</a>
						))}
					</div>
					<div className="mt-10 text-center">
						<a href={l(PAGES.features)} className={buttonVariants({ variant: "outline" })}>
							{l({ fr: "Voir toutes les fonctionnalités", en: "See all features" })}
						</a>
					</div>
				</div>
			</section>

			<section className="mx-auto max-w-6xl px-6 py-20">
				<SectionTitle
					eyebrow={l({ fr: "Par secteur", en: "By industry" })}
					title={l({ fr: "Ce que vos clients demandent aux IA", en: "What your customers ask AI" })}
				/>
				<div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
					{INDUSTRIES.map((industry) => (
						<a
							key={industry.slug.fr}
							href={l(industryPath(industry.slug))}
							className="rounded-xl border p-4 transition hover:border-primary/40"
						>
							<p className="font-medium">{l(industry.name)}</p>
							<p className="mt-1 text-xs text-muted-foreground">{quote(l(industry.questions[0]))}</p>
						</a>
					))}
				</div>
			</section>

			<section className="mx-auto max-w-3xl px-6 py-10">
				<h2 className="mb-6 text-center text-3xl font-bold">
					{l({ fr: "Questions fréquentes", en: "Frequently asked questions" })}
				</h2>
				<FaqList faqs={HOME_FAQ} />
			</section>

			<CtaBand
				title={l({
					fr: "Découvrez en 30 secondes qui l’IA recommande à votre place",
					en: "See in 30 seconds who AI recommends instead of you",
				})}
				text={l({
					fr: "Posez la question de vos clients à ChatGPT, Perplexity et Gemini, en direct et gratuitement.",
					en: "Ask ChatGPT, Perplexity and Gemini your customers’ question, live and for free.",
				})}
			/>
		</MarketingShell>
	);
}

export function FeaturesPage() {
	const icons = [
		IconChartBar,
		IconTargetArrow,
		IconMessageChatbot,
		IconSearch,
		IconShieldCheck,
		IconTargetArrow,
		IconChartBar,
		IconMessageChatbot,
		IconFileTypePdf,
		IconShieldCheck,
		IconSearch,
		IconCheck,
	];
	return (
		<MarketingShell alternate={PAGES.features}>
			<section className="mx-auto max-w-6xl px-6 pt-16 pb-10 text-center">
				<h1 className="text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">
					{l({ fr: "Les fonctionnalités de Mentazia", en: "Mentazia features" })}
				</h1>
				<p className="mx-auto mt-5 max-w-2xl text-lg text-muted-foreground">
					{l({
						fr: "Mesurer votre visibilité dans les IA, comprendre pourquoi, et la faire progresser : chaque outil sert l’un de ces trois objectifs.",
						en: "Measure your visibility in AI, understand why, and grow it: every tool serves one of those three goals.",
					})}
				</p>
			</section>
			<section className="mx-auto grid max-w-6xl gap-6 px-6 pb-10 md:grid-cols-2">
				{FEATURES.map((feature, index) => {
					const Icon = icons[index % icons.length];
					return (
						<article id={feature.id} key={feature.id} className="scroll-mt-24 rounded-2xl border p-7">
							<Icon className="size-7 text-primary" />
							<h2 className="mt-4 text-xl font-semibold">{l(feature.title)}</h2>
							<p className="mt-2 text-muted-foreground">{l(feature.text)}</p>
						</article>
					);
				})}
			</section>
			<CtaBand
				title={l({ fr: "Commencez par le test gratuit", en: "Start with the free check" })}
				text={l({
					fr: "Voyez en direct si les IA vous recommandent, puis suivez votre progression chaque jour.",
					en: "See live whether AI recommends you, then track your progress every day.",
				})}
			/>
		</MarketingShell>
	);
}

export const PRICING_FAQ: Faq[] = [
	{
		q: { fr: "Puis-je changer d’offre à tout moment ?", en: "Can I change plans at any time?" },
		a: {
			fr: "Oui. Le changement prend effet immédiatement et la différence est calculée au prorata par Stripe.",
			en: "Yes. The change applies immediately and Stripe prorates the difference.",
		},
	},
	{
		q: { fr: "Y a-t-il un engagement ?", en: "Is there a commitment?" },
		a: {
			fr: "Non. L’abonnement mensuel se résilie en un clic. L’abonnement annuel offre deux mois.",
			en: "No. The monthly plan cancels in one click. The annual plan gives you two months free.",
		},
	},
	{
		q: { fr: "Proposez-vous une offre pour les agences ?", en: "Do you offer a plan for agencies?" },
		a: {
			fr: "Les offres Pro et Business incluent la marque blanche. Pour plus de marques ou un tarif revendeur, écrivez-nous.",
			en: "The Pro and Business plans include white-label. For more brands or reseller pricing, write to us.",
		},
	},
	{
		q: { fr: "Quels moyens de paiement acceptez-vous ?", en: "Which payment methods do you accept?" },
		a: {
			fr: "Les cartes bancaires via Stripe. Pour un paiement par virement ou mobile money, contactez-nous.",
			en: "Cards through Stripe. For bank transfer or mobile money, contact us.",
		},
	},
];

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

function planFeatures(key: (typeof PLAN_KEYS)[number]): string[] {
	const plan = PLANS[key];
	const t = (fr: string, en: string) => l({ fr, en });
	const engines =
		plan.platformMenu.length === 1
			? "ChatGPT"
			: t(
					`${plan.platformPicks} moteurs d’IA au choix parmi ${plan.platformMenu.length}`,
					`${plan.platformPicks} AI engines of your choice out of ${plan.platformMenu.length}`,
				);
	const lines = [
		t(plural(plan.maxBrands, "marque"), plural(plan.maxBrands, "brand")),
		t(`${plan.maxPrompts} questions suivies`, `${plan.maxPrompts} tracked questions`),
		engines,
		t(`${plural(plan.standardRunsPerDay, "mesure")} par jour`, `${plural(plan.standardRunsPerDay, "run")} per day`),
	];
	if (plan.premiumIncluded > 0) {
		lines.push(
			t(
				`${plan.premiumIncluded} suivis premium avec recherche web`,
				`${plan.premiumIncluded} premium web-search slots`,
			),
		);
	}
	lines.push(
		t("Audit technique, référencement, exactitude, bilan du lundi", "Site audit, search, accuracy, Monday report"),
	);
	if (AGENCY_TOOLS_PLANS.has(key)) {
		lines.push(
			t(
				"Marque blanche : rapports PDF automatiques, tableau de bord client partagé, flux Google Sheets",
				"White label: automatic PDF reports, shared client dashboard, Google Sheets feed",
			),
		);
	}
	return lines;
}

const PLAN_AUDIENCES: Record<(typeof PLAN_KEYS)[number], Localized> = {
	starter: { fr: "Une marque, suivie sur ChatGPT", en: "One brand, tracked on ChatGPT" },
	basic: { fr: "Une marque, suivie sur plusieurs IA", en: "One brand across several AI engines" },
	pro: { fr: "Marques ambitieuses et petites agences", en: "Ambitious brands and small agencies" },
	business: { fr: "Groupes multimarques et agences", en: "Multi-brand groups and agencies" },
	agency: { fr: "Agences avec un portefeuille de clients", en: "Agencies with a client portfolio" },
};

const PLAN_BADGES: Partial<Record<(typeof PLAN_KEYS)[number], Localized>> = {
	pro: { fr: "Recommandé", en: "Recommended" },
	agency: { fr: "Pour les agences", en: "For agencies" },
};

export function PricingPage({ initialCurrency }: { initialCurrency?: PreferredCurrency }) {
	const { currency, choose } = usePreferredCurrency(initialCurrency);
	return (
		<MarketingShell alternate={PAGES.pricing}>
			<section className="mx-auto max-w-6xl px-6 pt-16 pb-10 text-center">
				<h1 className="text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">
					{l({ fr: "Tarifs", en: "Pricing" })}
				</h1>
				<p className="mx-auto mt-5 max-w-2xl text-lg text-muted-foreground">
					{l({
						fr: "Commencez gratuitement, sans carte bancaire. Les offres payantes sont sans engagement, avec deux mois offerts en annuel. Le test IA et l’audit GEO restent gratuits.",
						en: "Start for free, with no credit card. Paid plans have no commitment, with two months free on annual billing. The AI check and GEO audit stay free.",
					})}
				</p>
				<p className="mt-4 text-sm">
					<a href="#offre-gratuite" className="font-medium text-primary underline underline-offset-4">
						{l({ fr: "Voir l’offre gratuite", en: "See the free plan" })}
					</a>
				</p>
				<div className="mt-6 flex flex-col items-center gap-2">
					<CurrencyPicker value={currency} onChange={choose} />
					<p className="text-xs text-muted-foreground">
						{l({
							fr: "Devise détectée selon votre pays, modifiable.",
							en: "Currency detected from your country; you can change it.",
						})}
					</p>
				</div>
			</section>
			<section className="mx-auto grid max-w-7xl gap-5 px-6 pb-8 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
				{PLAN_KEYS.map((key) => {
					const plan = PLANS[key];
					const price = planPrice(key, currency);
					const featured = key === "pro";
					const badge = PLAN_BADGES[key];
					return (
						<div
							key={key}
							className={cn(
								"flex flex-col rounded-2xl border p-6",
								featured && "border-primary shadow-lg ring-1 ring-primary",
							)}
						>
							{badge && (
								<p
									className={cn(
										"mb-2 w-fit rounded-full px-2.5 py-0.5 text-xs font-medium",
										featured ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
									)}
								>
									{l(badge)}
								</p>
							)}
							<h2 className="text-xl font-bold">{plan.name}</h2>
							<p className="mt-1 text-sm text-muted-foreground">{l(PLAN_AUDIENCES[key])}</p>
							<p className="mt-3 flex flex-wrap items-baseline gap-x-1.5">
								<span
									className={cn(
										"font-extrabold whitespace-nowrap",
										money(price.monthly, currency).length > 10 ? "text-2xl" : "text-3xl",
									)}
								>
									{money(price.monthly, currency)}
								</span>
								<span className="whitespace-nowrap text-muted-foreground">/ {l({ fr: "mois", en: "month" })}</span>
							</p>
							<p className="mt-1 text-xs text-muted-foreground">
								{l({
									fr: `ou ${money(price.annual, currency)} par an`,
									en: `or ${money(price.annual, currency)} per year`,
								})}
							</p>
							<ul className="mt-6 flex-1 space-y-2 text-sm">
								{planFeatures(key).map((line) => (
									<li key={line} className="flex gap-2">
										<IconCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
										{line}
									</li>
								))}
							</ul>
							<a
								href={`${APP_URL}/auth/register`}
								className={cn(buttonVariants({ variant: featured ? "default" : "outline" }), "mt-6")}
							>
								{l({ fr: "Choisir", en: "Choose" })} {plan.name}
							</a>
						</div>
					);
				})}
			</section>
			<section id="offre-gratuite" className="mx-auto max-w-7xl scroll-mt-24 px-6 pb-12">
				<div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-dashed p-6 sm:flex-row sm:items-center">
					<div>
						<h2 className="text-lg font-bold">{l({ fr: "Commencer gratuitement", en: "Start for free" })}</h2>
						<p className="mt-1 text-sm text-muted-foreground">
							{l({
								fr: `1 marque, ${PLANS.free.maxPrompts} questions suivies sur ChatGPT, un relevé par semaine. Sans carte bancaire.`,
								en: `1 brand, ${PLANS.free.maxPrompts} questions tracked on ChatGPT, one reading a week. No credit card.`,
							})}
						</p>
					</div>
					<a href={`${APP_URL}/auth/register`} className={cn(buttonVariants({ variant: "outline" }), "shrink-0")}>
						{l({ fr: "Créer un compte gratuit", en: "Create a free account" })}
					</a>
				</div>
			</section>
			<ul className="mx-auto flex max-w-5xl flex-wrap justify-center gap-x-6 gap-y-2 px-6 pb-8 text-sm">
				{[
					{
						fr: "Créez votre compte, puis activez l’offre choisie dans l’application",
						en: "Create your account, then activate the plan in the app",
					},
					{
						fr: "Paiement par carte via Stripe : nous ne stockons jamais votre carte",
						en: "Card payment through Stripe: we never store your card",
					},
					{
						fr: "Résiliation en un clic depuis le portail de facturation",
						en: "Cancel in one click from the billing portal",
					},
					{ fr: "Virement ou mobile money sur demande", en: "Bank transfer or mobile money on request" },
				].map((fact) => (
					<li key={fact.fr} className="flex items-center gap-1.5">
						<IconCheck className="size-4 shrink-0 text-primary" aria-hidden />
						{l(fact)}
					</li>
				))}
			</ul>
			<p className="mx-auto max-w-3xl px-6 text-center text-sm text-muted-foreground">
				{l({
					fr: "Prix hors taxes éventuelles, payés dans la devise affichée. Les prix en francs CFA sont adaptés au marché local. Besoin de plus de marques, d’un tarif revendeur ou d’un paiement par mobile money ? Écrivez à ",
					en: "Prices exclude any applicable taxes and are charged in the currency shown. CFA franc prices are set for the local market. Need more brands, reseller pricing or mobile money payment? Write to ",
				})}
				<a href={`mailto:${BRAND.supportEmail}`} className="font-medium text-primary underline underline-offset-4">
					{BRAND.supportEmail}
				</a>
				. {l({ fr: "Vous préférez être accompagné ? ", en: "Prefer hands-on help? " })}
				<a href={l(PAGES.services)} className="font-medium text-primary underline underline-offset-4">
					{l({ fr: "Découvrir l’Accompagnement GEO", en: "Explore GEO services" })}
				</a>
			</p>
			<section className="mx-auto max-w-3xl px-6 py-14">
				<h2 className="mb-6 text-center text-2xl font-bold">
					{l({ fr: "Questions sur les tarifs", en: "Pricing questions" })}
				</h2>
				<FaqList faqs={PRICING_FAQ} />
			</section>
		</MarketingShell>
	);
}
