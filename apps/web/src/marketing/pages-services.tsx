/** The "How it works" and "GEO services" pages of the public site. */

import {
	IconArrowRight,
	IconBan,
	IconBuildingSkyscraper,
	IconChartLine,
	IconCheck,
	IconClipboardCheck,
	IconFileText,
	IconHistory,
	IconLock,
	IconNews,
	IconRocket,
	IconSearch,
	IconSettings,
	IconShieldCheck,
	IconSpeakerphone,
	IconStethoscope,
	IconTargetArrow,
	IconTool,
	IconUserCheck,
	IconWorldWww,
} from "@tabler/icons-react";
import type { ServiceOfferId } from "@workspace/config/geo-services";
import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { OfferCards } from "@/components/geo-services/request-panel";
import type { PreferredCurrency } from "@/server/currency-fn";
import { Breadcrumbs, CtaBand, l, MarketingShell } from "./layout";
import { FaqList, SectionTitle } from "./pages-main";
import { APP_URL, PAGES } from "./paths";
import {
	AI_SIGNALS,
	HOW_FAQ,
	HOW_INTRO,
	HOW_STEPS,
	HOW_TIMELINE,
	HOW_TITLE,
	SERVICE_ENTERPRISE,
	SERVICE_NEVER,
	SERVICE_PILLARS,
	SERVICE_PROCESS,
	SERVICES_FAQ,
	SERVICES_INTRO,
	SERVICES_TITLE,
} from "./services-content";
import { ServicesQuoteForm } from "./tools/services-quote-form";

const home = () => ({ name: l({ fr: "Accueil", en: "Home" }), href: l(PAGES.home) });

function Hero({
	title,
	text,
	crumb,
	children,
}: {
	title: string;
	text: string;
	crumb: string;
	children?: React.ReactNode;
}) {
	return (
		<section className="bg-gradient-to-b from-indigo-50/70 to-background">
			<div className="mx-auto max-w-5xl px-6 pt-10 pb-14">
				<Breadcrumbs items={[home(), { name: crumb }]} />
				<h1 className="mt-6 text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">{title}</h1>
				<p className="mt-5 max-w-3xl text-pretty text-lg text-muted-foreground">{text}</p>
				{children && <div className="mt-8 flex flex-wrap gap-3">{children}</div>}
			</div>
		</section>
	);
}

const SIGNAL_ICONS = [IconWorldWww, IconNews, IconFileText, IconShieldCheck];
const STEP_ICONS = [IconSettings, IconChartLine, IconStethoscope, IconTool, IconClipboardCheck];

export function HowItWorksPage() {
	return (
		<MarketingShell alternate={PAGES.howItWorks}>
			<Hero title={l(HOW_TITLE)} text={l(HOW_INTRO)} crumb={l({ fr: "Comment ça marche", en: "How it works" })}>
				<a href={l(PAGES.aiCheck)} className={buttonVariants({ size: "lg" })}>
					{l({ fr: "Voir où j’en suis, gratuitement", en: "See where I stand, for free" })}
					<IconArrowRight className="size-4" />
				</a>
				<a href={l(PAGES.services)} className={buttonVariants({ size: "lg", variant: "outline" })}>
					{l({ fr: "Le faire faire par nos experts", en: "Have our experts do it" })}
				</a>
			</Hero>

			<section className="mx-auto max-w-6xl px-6 py-16">
				<SectionTitle
					eyebrow={l({ fr: "Le principe", en: "The principle" })}
					title={l({
						fr: "Comment les IA choisissent les marques qu’elles recommandent",
						en: "How AI picks the brands it recommends",
					})}
					text={l({
						fr: "Quatre signaux comptent plus que tout le reste. Mentazia mesure chacun d’eux.",
						en: "Four signals matter more than anything else. Mentazia measures each of them.",
					})}
				/>
				<div className="mt-10 grid gap-5 sm:grid-cols-2">
					{AI_SIGNALS.map((signal, index) => {
						const Icon = SIGNAL_ICONS[index] ?? IconCheck;
						return (
							<div key={signal.title.en} className="rounded-2xl border bg-card p-6">
								<Icon className="size-8 text-primary" aria-hidden />
								<h3 className="mt-3 text-lg font-semibold">{l(signal.title)}</h3>
								<p className="mt-2 text-muted-foreground">{l(signal.text)}</p>
							</div>
						);
					})}
				</div>
			</section>

			<section className="bg-muted/40 py-16">
				<div className="mx-auto max-w-6xl px-6">
					<SectionTitle
						eyebrow={l({ fr: "La méthode", en: "The method" })}
						title={l({ fr: "5 étapes, de la mesure aux résultats", en: "5 steps, from measurement to results" })}
					/>
					<ol className="mt-12 space-y-6">
						{HOW_STEPS.map((step, index) => {
							const Icon = STEP_ICONS[index] ?? IconCheck;
							return (
								<li key={step.id} id={step.id} className="scroll-mt-24 rounded-2xl border bg-card p-6 sm:p-8">
									<div className="flex flex-wrap items-start gap-4">
										<span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
											<Icon className="size-6" aria-hidden />
										</span>
										<div className="min-w-0 flex-1">
											<p className="text-sm font-semibold text-primary">
												{l({ fr: "Étape", en: "Step" })} {index + 1} · {l(step.when)}
											</p>
											<h3 className="mt-1 text-2xl font-bold">{l(step.title)}</h3>
											<p className="mt-2 text-muted-foreground">{l(step.summary)}</p>
										</div>
									</div>
									<div className="mt-6 grid gap-4 md:grid-cols-2">
										<div className="rounded-xl bg-indigo-50/70 p-5">
											<p className="text-sm font-semibold text-indigo-900">
												{l({ fr: "Ce que fait Mentazia", en: "What Mentazia does" })}
											</p>
											<ul className="mt-3 space-y-2 text-sm">
												{step.mentazia.map((item) => (
													<li key={item.en} className="flex gap-2">
														<IconCheck className="mt-0.5 size-4 shrink-0 text-indigo-600" aria-hidden />
														{l(item)}
													</li>
												))}
											</ul>
										</div>
										<div className="rounded-xl bg-amber-50/70 p-5">
											<p className="text-sm font-semibold text-amber-900">
												{l({ fr: "Ce que vous faites (ou nos experts)", en: "What you do (or our experts)" })}
											</p>
											<ul className="mt-3 space-y-2 text-sm">
												{step.you.map((item) => (
													<li key={item.en} className="flex gap-2">
														<IconUserCheck className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
														{l(item)}
													</li>
												))}
											</ul>
										</div>
									</div>
								</li>
							);
						})}
					</ol>
				</div>
			</section>

			<section className="mx-auto max-w-5xl px-6 py-16">
				<SectionTitle
					eyebrow={l({ fr: "Les délais", en: "Timing" })}
					title={l({ fr: "Combien de temps avant d’être recommandé ?", en: "How long before you get recommended?" })}
					text={l({
						fr: "Des ordres de grandeur, pas des promesses : chaque secteur et chaque marché va à son rythme. Mentazia vous montre où vous en êtes chaque semaine.",
						en: "Orders of magnitude, not promises: every industry and market moves at its own pace. Mentazia shows where you stand every week.",
					})}
				/>
				<ol className="relative mt-12 space-y-8 border-l-2 border-indigo-200 pl-8">
					{HOW_TIMELINE.map((item) => (
						<li key={item.when.en} className="relative">
							<span
								className="absolute top-1 -left-[41px] size-4 rounded-full border-4 border-background bg-primary"
								aria-hidden
							/>
							<p className="text-sm font-semibold text-primary">{l(item.when)}</p>
							<p className="mt-1 text-lg">{l(item.what)}</p>
						</li>
					))}
				</ol>
			</section>

			<section className="bg-muted/40 py-16">
				<div className="mx-auto max-w-6xl px-6">
					<SectionTitle
						title={l({ fr: "Faites-le vous-même, ou confiez-le-nous", en: "Do it yourself, or hand it to us" })}
					/>
					<div className="mt-10 grid gap-6 md:grid-cols-2">
						<div className="rounded-2xl border bg-card p-8">
							<IconSearch className="size-8 text-primary" aria-hidden />
							<h3 className="mt-3 text-xl font-bold">
								{l({ fr: "La plateforme Mentazia", en: "The Mentazia platform" })}
							</h3>
							<p className="mt-2 text-muted-foreground">
								{l({
									fr: "Mesure, diagnostic, plan d’action, corrections techniques et rapports. Votre équipe marketing applique le plan.",
									en: "Measurement, diagnosis, action plan, technical fixes and reports. Your marketing team applies the plan.",
								})}
							</p>
							<a href={l(PAGES.pricing)} className={cn(buttonVariants({ variant: "outline" }), "mt-6")}>
								{l({ fr: "Voir les tarifs", en: "See pricing" })}
							</a>
						</div>
						<div className="rounded-2xl border-2 border-primary bg-card p-8">
							<IconRocket className="size-8 text-primary" aria-hidden />
							<h3 className="mt-3 text-xl font-bold">
								{l({ fr: "La plateforme + l’accompagnement GEO", en: "The platform + GEO services" })}
							</h3>
							<p className="mt-2 text-muted-foreground">
								{l({
									fr: "Nos experts rédigent vos pages, gèrent les relations presse et créent vos fiches sur les sites que les IA citent. Vous validez, nous publions, Mentazia mesure.",
									en: "Our experts write your pages, run press relations and create your listings on the sites AI cites. You approve, we publish, Mentazia measures.",
								})}
							</p>
							<a href={l(PAGES.services)} className={cn(buttonVariants(), "mt-6")}>
								{l({ fr: "Découvrir l’accompagnement", en: "Discover GEO services" })}
								<IconArrowRight className="size-4" />
							</a>
						</div>
					</div>
				</div>
			</section>

			<section className="mx-auto max-w-4xl px-6 py-16">
				<h2 className="mb-6 text-3xl font-bold">
					{l({ fr: "Questions fréquentes", en: "Frequently asked questions" })}
				</h2>
				<FaqList faqs={HOW_FAQ} />
			</section>

			<CtaBand
				title={l({ fr: "Commencez par savoir où vous en êtes", en: "Start by knowing where you stand" })}
				text={l({
					fr: "Le test IA gratuit pose une question de vos clients à jusqu’à trois IA, en direct, et vous montre qui elles recommandent.",
					en: "The free AI check asks up to three AI assistants a customer question, live, and shows who they recommend.",
				})}
			/>
		</MarketingShell>
	);
}

const PILLAR_ICONS = [IconFileText, IconSpeakerphone, IconTargetArrow, IconTool];
const ENTERPRISE_ICONS = [IconUserCheck, IconHistory, IconBuildingSkyscraper, IconLock];

export function GeoServicesPage({ initialCurrency }: { initialCurrency?: PreferredCurrency }) {
	const [offer, setOffer] = useState<ServiceOfferId>("growth");
	const pick = (next: ServiceOfferId) => {
		setOffer(next);
		document.getElementById("devis")?.scrollIntoView({ behavior: "smooth", block: "start" });
	};
	return (
		<MarketingShell alternate={PAGES.services}>
			<Hero
				title={l(SERVICES_TITLE)}
				text={l(SERVICES_INTRO)}
				crumb={l({ fr: "Accompagnement GEO", en: "GEO services" })}
			>
				<a href="#devis" className={buttonVariants({ size: "lg" })}>
					{l({ fr: "Demander mon diagnostic offert", en: "Ask for my free diagnosis" })}
					<IconArrowRight className="size-4" />
				</a>
				<a href={l(PAGES.howItWorks)} className={buttonVariants({ size: "lg", variant: "outline" })}>
					{l({ fr: "Comment ça marche", en: "How it works" })}
				</a>
			</Hero>

			<section className="mx-auto max-w-6xl px-6 py-16">
				<SectionTitle
					eyebrow={l({ fr: "Ce que nous faisons", en: "What we do" })}
					title={l({
						fr: "Tout ce qui fait qu’une IA vous recommande",
						en: "Everything that makes AI recommend you",
					})}
					text={l({
						fr: "Chaque livrable est choisi à partir de vos données Mentazia : les questions où vous êtes absent et les sites que les IA citent pour vos concurrents.",
						en: "Every deliverable is chosen from your Mentazia data: the questions where you are missing and the sites AI cites for your competitors.",
					})}
				/>
				<div className="mt-10 grid gap-5 md:grid-cols-2">
					{SERVICE_PILLARS.map((pillar, index) => {
						const Icon = PILLAR_ICONS[index] ?? IconCheck;
						return (
							<div key={pillar.title.en} className="rounded-2xl border bg-card p-6">
								<Icon className="size-8 text-primary" aria-hidden />
								<h3 className="mt-3 text-xl font-semibold">{l(pillar.title)}</h3>
								<p className="mt-2 text-muted-foreground">{l(pillar.text)}</p>
								<ul className="mt-4 space-y-1.5 text-sm">
									{pillar.points.map((point) => (
										<li key={point.en} className="flex gap-2">
											<IconCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
											{l(point)}
										</li>
									))}
								</ul>
							</div>
						);
					})}
				</div>
			</section>

			<section className="bg-muted/40 py-16">
				<div className="mx-auto max-w-6xl px-6">
					<SectionTitle
						eyebrow={l({ fr: "Le déroulé", en: "The process" })}
						title={l({ fr: "Vous gardez la main à chaque étape", en: "You stay in control at every step" })}
					/>
					<ol className="mt-12 grid gap-4 md:grid-cols-5">
						{SERVICE_PROCESS.map((step, index) => (
							<li key={step.title.en} className="rounded-2xl border bg-card p-5">
								<span className="flex size-8 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
									{index + 1}
								</span>
								<h3 className="mt-3 font-semibold">{l(step.title)}</h3>
								<p className="mt-1.5 text-sm text-muted-foreground">{l(step.text)}</p>
							</li>
						))}
					</ol>
				</div>
			</section>

			<section className="mx-auto max-w-6xl px-6 py-16">
				<SectionTitle
					eyebrow={l({ fr: "Les offres", en: "Offers" })}
					title={l({ fr: "Un accompagnement à votre mesure", en: "Services sized for you" })}
				/>
				<div className="mt-10">
					<OfferCards
						selected={offer}
						onSelect={pick}
						initialCurrency={initialCurrency}
						cta={l({ fr: "Demander cette offre", en: "Ask for this offer" })}
					/>
				</div>
			</section>

			<section className="bg-indigo-950 py-16 text-white">
				<div className="mx-auto max-w-6xl px-6">
					<div className="mx-auto max-w-3xl text-center">
						<p className="text-sm font-semibold tracking-wide text-amber-300 uppercase">
							{l({ fr: "Pour les grandes entreprises", en: "For large companies" })}
						</p>
						<h2 className="mt-2 text-balance text-3xl font-bold sm:text-4xl">
							{l({ fr: "Conçu pour les exigences des entreprises", en: "Built for enterprise requirements" })}
						</h2>
					</div>
					<div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
						{SERVICE_ENTERPRISE.map((item, index) => {
							const Icon = ENTERPRISE_ICONS[index] ?? IconCheck;
							return (
								<div key={item.title.en} className="rounded-2xl bg-white/5 p-6 ring-1 ring-white/10">
									<Icon className="size-7 text-amber-300" aria-hidden />
									<h3 className="mt-3 font-semibold">{l(item.title)}</h3>
									<p className="mt-2 text-sm text-indigo-100">{l(item.text)}</p>
								</div>
							);
						})}
					</div>
					<div className="mx-auto mt-10 max-w-3xl rounded-2xl bg-white/5 p-6 ring-1 ring-white/10">
						<p className="flex items-center gap-2 font-semibold">
							<IconBan className="size-5 text-rose-300" aria-hidden />
							{l({ fr: "Ce que nous ne faisons jamais", en: "What we never do" })}
						</p>
						<ul className="mt-3 grid gap-2 text-sm text-indigo-100 sm:grid-cols-2">
							{SERVICE_NEVER.map((item) => (
								<li key={item.en}>· {l(item)}</li>
							))}
						</ul>
						<p className="mt-3 text-sm text-indigo-200">
							{l({
								fr: "Ces pratiques exposent votre marque à des sanctions et ne trompent pas longtemps les IA. Notre méthode s’en passe.",
								en: "These practices expose your brand to penalties and don’t fool AI for long. Our method does without them.",
							})}
						</p>
					</div>
				</div>
			</section>

			<section id="devis" className="mx-auto max-w-4xl scroll-mt-20 px-6 py-16">
				<SectionTitle
					title={l({ fr: "Recevez votre diagnostic et votre proposition", en: "Get your diagnosis and proposal" })}
					text={l({
						fr: "Gratuit, sans engagement, réponse sous 1 jour ouvré. Déjà client ? Faites votre demande depuis votre marque, menu « Accompagnement GEO ».",
						en: "Free, no commitment, answer within 1 business day. Already a customer? Ask from your brand, “GEO services” menu.",
					})}
				/>
				<div className="mt-10">
					<ServicesQuoteForm offer={offer} onOfferChange={setOffer} />
				</div>
				<p className="mt-4 text-center text-sm text-muted-foreground">
					{l({ fr: "Déjà client ?", en: "Already a customer?" })}{" "}
					<a href={`${APP_URL}/app`} className="font-medium text-primary underline underline-offset-4">
						{l({ fr: "Ouvrir Mentazia", en: "Open Mentazia" })}
					</a>
				</p>
			</section>

			<section className="mx-auto max-w-4xl px-6 pb-16">
				<h2 className="mb-6 text-3xl font-bold">
					{l({ fr: "Questions fréquentes", en: "Frequently asked questions" })}
				</h2>
				<FaqList faqs={SERVICES_FAQ} />
			</section>
		</MarketingShell>
	);
}
