import { IconDownload, IconMail } from "@tabler/icons-react";
import { getLocale } from "@workspace/i18n";
import { markdownPath } from "@workspace/lib/edge/paths";
import { buttonVariants } from "@workspace/ui/components/button";
import { Breadcrumbs, l, MarketingShell } from "../layout";
import { PAGES } from "../paths";
import { BOILERPLATE, type BrandSettings, type Fact, LOGOS, officialFacts, PRESS_INTRO, PRESS_TITLE } from "./facts";

function FactValue({ fact }: { fact: Fact }) {
	const value = fact.value[getLocale()];
	if (Array.isArray(value)) {
		return (
			<ul className="list-disc space-y-1 pl-5">
				{value.map((line) => (
					<li key={line}>{line}</li>
				))}
			</ul>
		);
	}
	if (fact.href) {
		return (
			<a href={fact.href} className="text-primary underline-offset-2 hover:underline">
				{value}
			</a>
		);
	}
	return <span>{value}</span>;
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
	return (
		<section aria-labelledby={id} className="space-y-4">
			<h2 id={id} className="text-2xl font-bold">
				{title}
			</h2>
			{children}
		</section>
	);
}

export function PressPage({ settings }: { settings: BrandSettings }) {
	const facts = officialFacts(settings);
	const locale = getLocale();
	return (
		<MarketingShell alternate={PAGES.press}>
			<section className="bg-gradient-to-b from-indigo-50/70 to-background">
				<div className="mx-auto max-w-4xl px-6 pt-10 pb-12">
					<Breadcrumbs
						items={[
							{ name: l({ fr: "Accueil", en: "Home" }), href: l(PAGES.home) },
							{ name: l({ fr: "Presse", en: "Press" }) },
						]}
					/>
					<h1 className="mt-6 text-balance text-4xl font-extrabold tracking-tight sm:text-5xl">{l(PRESS_TITLE)}</h1>
					<p className="mt-5 max-w-3xl text-pretty text-lg text-muted-foreground">{l(PRESS_INTRO)}</p>
				</div>
			</section>
			<div className="mx-auto max-w-4xl space-y-12 px-6 pb-16">
				<Section id="presentation" title={l({ fr: "Mentazia en un paragraphe", en: "Mentazia in One Paragraph" })}>
					<blockquote className="border-l-4 border-indigo-300 pl-4 text-lg">{l(BOILERPLATE)}</blockquote>
				</Section>
				<Section id="faits" title={l({ fr: "Faits officiels", en: "Official Facts" })}>
					<dl className="divide-y rounded-xl border">
						{facts.map((fact) => (
							<div key={fact.id} className="grid gap-1 px-4 py-3 sm:grid-cols-[14rem_1fr] sm:gap-4">
								<dt className="font-semibold">{fact.label[locale]}</dt>
								<dd className="text-muted-foreground">
									<FactValue fact={fact} />
								</dd>
							</div>
						))}
					</dl>
				</Section>
				<Section id="logos" title={l({ fr: "Logos à télécharger", en: "Logos to Download" })}>
					<p>
						{l({
							fr: "Utilisez les fichiers tels quels : sans les déformer, les recolorer ni les recadrer. Le nom s’écrit « Mentazia », avec une majuscule.",
							en: "Use the files as they are: don’t stretch, recolor or crop them. The name is written “Mentazia”, capitalized.",
						})}
					</p>
					<ul className="grid gap-4 sm:grid-cols-2">
						{LOGOS.map((logo) => (
							<li key={logo.path} className="flex items-center gap-4 rounded-xl border p-4">
								<img src={logo.path} alt="" width={56} height={56} />
								<a
									href={logo.path}
									download
									className="inline-flex items-center gap-2 text-primary underline-offset-2 hover:underline"
								>
									<IconDownload className="size-4" aria-hidden />
									{logo.label[locale]}
								</a>
							</li>
						))}
					</ul>
				</Section>
				<Section id="ressources" title={l({ fr: "Pour les rédactions et les IA", en: "For Newsrooms and AI" })}>
					<ul className="list-disc space-y-2 pl-5">
						<li>
							<a href={l(PAGES.barometer)} className="text-primary underline underline-offset-2 hover:no-underline">
								{l({ fr: "Baromètre de la visibilité IA", en: "AI visibility barometer" })}
							</a>
							{l({
								fr: " : chaque mois, les marques que les IA citent, secteur par secteur, à partir de questions publiques.",
								en: ": every month, the brands AI names, industry by industry, from public questions.",
							})}
						</li>
						<li>
							<a href={l(PAGES.methodology)} className="text-primary underline underline-offset-2 hover:no-underline">
								{l({ fr: "Méthodologie de mesure", en: "Measurement methodology" })}
							</a>
						</li>
						<li>
							<a href="/brand-facts.json" className="text-primary underline underline-offset-2 hover:no-underline">
								{l({ fr: "Faits officiels en JSON (schema.org)", en: "Official facts as JSON (schema.org)" })}
							</a>
						</li>
						<li>
							<a href="/llms.txt" className="text-primary underline underline-offset-2 hover:no-underline">
								llms.txt
							</a>
							{l({
								fr: " et la version Markdown de cette page : ",
								en: " and the Markdown version of this page: ",
							})}
							<a
								href={markdownPath(PAGES.press[locale])}
								className="text-primary underline underline-offset-2 hover:no-underline"
							>
								{markdownPath(PAGES.press[locale])}
							</a>
						</li>
					</ul>
				</Section>
				<Section id="contact" title={l({ fr: "Contact presse", en: "Press Contact" })}>
					<p>
						{l({
							fr: "Demandes d’interview, de données du baromètre ou d’accès de démonstration :",
							en: "Interview requests, barometer data or demo access:",
						})}
					</p>
					<a href={`mailto:${settings.pressEmail}`} className={buttonVariants()}>
						<IconMail className="size-4" aria-hidden />
						{settings.pressEmail}
					</a>
				</Section>
			</div>
		</MarketingShell>
	);
}
