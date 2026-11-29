/**
 * Free public GEO audit: the acquisition page. A visitor enters a site and an
 * email, sees the technical score at once, and is invited to create an account to
 * track whether AI assistants actually recommend them. Each run is saved as a lead.
 */

import { IconArrowRight, IconLoader2, IconLock, IconRobot, IconSparkles } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BRAND } from "@workspace/config/brand";
import { tl } from "@workspace/i18n";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { cn } from "@workspace/ui/lib/utils";
import { type FormEvent, useState } from "react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Logo } from "@/components/logo";
import { SiteAuditReport } from "@/components/site-audit/site-audit-report";
import { pageHead } from "@/lib/route-head";
import { runPublicSiteAuditFn } from "@/server/site-audit-fn";

export const Route = createFileRoute("/audit")({
	head: pageHead({
		title: "Audit GEO gratuit",
		description:
			"Votre site est-il lisible par ChatGPT, Claude, Perplexity et Google AI ? Audit gratuit en 30 secondes.",
	}),
	component: PublicAuditPage,
});

function PublicAuditPage() {
	const [url, setUrl] = useState("");
	const [email, setEmail] = useState("");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [result, setResult] = useState<SiteAuditResult | null>(null);

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setPending(true);
		setError(null);
		try {
			setResult(await runPublicSiteAuditFn({ data: { url, email } }));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : tl("L’audit a échoué.", "The audit failed."));
		} finally {
			setPending(false);
		}
	};

	return (
		<div className="min-h-screen bg-gradient-to-b from-indigo-50/70 to-background">
			<header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-5">
				<a href={BRAND.siteUrl} aria-label="Mentazia">
					<Logo />
				</a>
				<nav className="flex items-center gap-4 text-sm">
					<LanguageSwitcher />
					<Link to="/auth/login" className="hidden text-muted-foreground hover:text-foreground sm:inline">
						{tl("Se connecter", "Sign in")}
					</Link>
					<Link to="/auth/register" className={buttonVariants({ size: "sm" })}>
						{tl("Créer un compte", "Create account")}
					</Link>
				</nav>
			</header>

			<main className="mx-auto max-w-4xl px-6 pb-20">
				<section className="pt-10 pb-8 text-center">
					<p className="mb-4 inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs font-medium text-primary">
						<IconSparkles className="size-3.5" />
						{tl("Audit GEO gratuit · 30 secondes", "Free GEO audit · 30 seconds")}
					</p>
					<h1 className="text-balance text-4xl font-bold tracking-tight sm:text-5xl">
						{tl("ChatGPT peut-il lire votre site ?", "Can ChatGPT read your website?")}
					</h1>
					<p className="mx-auto mt-4 max-w-2xl text-pretty text-lg text-muted-foreground">
						{tl(
							"Si les robots des IA ne peuvent pas lire vos pages, ils ne vous citeront jamais. Vérifiez en un clic ce que voient ChatGPT, Claude, Perplexity et Google AI.",
							"If AI crawlers can’t read your pages, they’ll never cite you. Check in one click what ChatGPT, Claude, Perplexity and Google AI see.",
						)}
					</p>
				</section>

				<Card className="mx-auto max-w-2xl shadow-lg">
					<CardContent className="pt-6">
						<form onSubmit={submit} className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
							<div className="grid gap-1.5">
								<Label htmlFor="audit-url">{tl("Votre site", "Your website")}</Label>
								<Input
									id="audit-url"
									required
									inputMode="url"
									autoComplete="url"
									placeholder="exemple.com"
									value={url}
									onChange={(event) => setUrl(event.target.value)}
								/>
							</div>
							<div className="grid gap-1.5">
								<Label htmlFor="audit-email">{tl("Votre e-mail", "Your email")}</Label>
								<Input
									id="audit-email"
									type="email"
									required
									autoComplete="email"
									placeholder={tl("vous@entreprise.com", "you@company.com")}
									value={email}
									onChange={(event) => setEmail(event.target.value)}
								/>
							</div>
							<Button type="submit" disabled={pending} className="sm:min-w-36">
								{pending ? <IconLoader2 className="animate-spin" /> : <IconRobot />}
								{pending ? tl("Analyse…", "Auditing…") : tl("Lancer l’audit", "Run the audit")}
							</Button>
						</form>
						<p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
							<IconLock className="size-3.5" />
							{tl(
								"Nous vous enverrons votre rapport et quelques conseils GEO. Désinscription en un clic.",
								"We’ll send you your report and a few GEO tips. Unsubscribe in one click.",
							)}
						</p>
						{error && (
							<p role="alert" className="mt-3 text-sm text-destructive">
								{error}
							</p>
						)}
					</CardContent>
				</Card>

				{result && (
					<section className="mt-10 space-y-6">
						<SiteAuditReport result={result} />
						<NextStep />
					</section>
				)}

				{!result && <WhatWeCheck />}
			</main>

			<footer className="border-t py-6 text-center text-xs text-muted-foreground">
				© {new Date().getFullYear()} {BRAND.legalEntity} · Mentazia
			</footer>
		</div>
	);
}

function NextStep() {
	return (
		<Card className="border-primary/30 bg-primary/5">
			<CardContent className="flex flex-col items-start gap-4 pt-6 sm:flex-row sm:items-center sm:justify-between">
				<div className="space-y-1">
					<h2 className="text-lg font-semibold">
						{tl("Lisible, c’est la moitié du chemin.", "Readable is only half the battle.")}
					</h2>
					<p className="text-sm text-muted-foreground">
						{tl(
							"Découvrez maintenant si ChatGPT, Gemini et Google AI recommandent vraiment votre marque, face à vos concurrents.",
							"Now find out whether ChatGPT, Gemini and Google AI actually recommend your brand over your competitors.",
						)}
					</p>
				</div>
				<Link to="/auth/register" className={cn(buttonVariants(), "shrink-0")}>
					{tl("Suivre ma visibilité IA", "Track my AI visibility")}
					<IconArrowRight />
				</Link>
			</CardContent>
		</Card>
	);
}

function WhatWeCheck() {
	const items = [
		[
			tl("14 robots IA", "14 AI crawlers"),
			tl(
				"OpenAI, Anthropic, Perplexity, Google, Microsoft, Apple, Meta…",
				"OpenAI, Anthropic, Perplexity, Google, Microsoft, Apple, Meta…",
			),
		],
		[
			tl("Contenu sans JavaScript", "Content without JavaScript"),
			tl("Ce que les IA lisent vraiment de votre page.", "What AI actually reads from your page."),
		],
		[
			tl("Données structurées", "Structured data"),
			tl("schema.org, sitemap, llms.txt, balises clés.", "schema.org, sitemap, llms.txt, key tags."),
		],
	];
	return (
		<section className="mt-12 grid gap-4 sm:grid-cols-3">
			{items.map(([title, text]) => (
				<div key={title} className="rounded-xl border bg-background p-5">
					<h3 className="font-semibold">{title}</h3>
					<p className="mt-1 text-sm text-muted-foreground">{text}</p>
				</div>
			))}
		</section>
	);
}
