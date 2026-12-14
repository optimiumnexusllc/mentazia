/**
 * Free public GEO audit: the acquisition page. A visitor enters a site and an
 * email, sees the technical score at once, and is invited to create an account to
 * track whether AI assistants actually recommend them. Each run is saved as a lead.
 */

import { IconArrowRight, IconLoader2, IconLock, IconRobot, IconSparkles } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { cn } from "@workspace/ui/lib/utils";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { SiteAuditReport } from "@/components/site-audit/site-audit-report";
import { l, MarketingShell } from "@/marketing/layout";
import { APP_URL, PAGES } from "@/marketing/paths";
import { runPublicSiteAuditFn } from "@/server/site-audit-fn";
import { AUDIT_FAQ } from "./audit-faq";
import { type FormError, formError } from "./form-error";

export function PublicAuditPage() {
	const [url, setUrl] = useState("");
	const [email, setEmail] = useState("");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<FormError | null>(null);
	const [result, setResult] = useState<SiteAuditResult | null>(null);
	const resultHeading = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		if (result) resultHeading.current?.focus();
	}, [result]);

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setPending(true);
		setError(null);
		try {
			setResult(await runPublicSiteAuditFn({ data: { url, email } }));
		} catch (cause) {
			const next = formError(
				cause,
				tl("L’audit a échoué. Réessayez dans un instant.", "The audit failed. Try again in a moment."),
			);
			setError(next);
			if (next.field) document.getElementById(next.field === "email" ? "audit-email" : "audit-url")?.focus();
		} finally {
			setPending(false);
		}
	};

	return (
		<MarketingShell alternate={PAGES.audit}>
			<div className="bg-gradient-to-b from-indigo-50/70 to-background">
				<div className="mx-auto max-w-4xl px-6 pb-20">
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
							<form
								onSubmit={submit}
								aria-busy={pending}
								className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
							>
								<div className="grid gap-1.5">
									<Label htmlFor="audit-url">{tl("Votre site", "Your website")}</Label>
									<Input
										id="audit-url"
										required
										aria-describedby={error ? "audit-error" : undefined}
										aria-invalid={error?.field === "url" || undefined}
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
										aria-describedby={error ? "audit-error" : undefined}
										aria-invalid={error?.field === "email" || undefined}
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
								<IconLock className="size-3.5 shrink-0" aria-hidden />
								{tl(
									"Nous vous enverrons votre rapport et quelques conseils GEO. Désinscription en un clic.",
									"We’ll send you your report and a few GEO tips. Unsubscribe in one click.",
								)}
							</p>
							<p role="status" className="sr-only">
								{pending ? tl("Audit en cours, 30 secondes environ.", "Audit running, about 30 seconds.") : ""}
							</p>
							{error && (
								<p id="audit-error" role="alert" className="mt-3 text-sm text-destructive">
									{error.message}
								</p>
							)}
						</CardContent>
					</Card>

					<p className="mx-auto mt-4 max-w-2xl text-center text-sm">
						<a
							href={l(PAGES.aiCheck)}
							className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
						>
							{tl(
								"Nouveau : les IA recommandent-elles votre marque ? Testez en direct",
								"New: does AI recommend your brand? Check it live",
							)}
							<IconArrowRight className="size-4" />
						</a>
					</p>

					{result && (
						<section aria-labelledby="audit-result" className="mt-10 space-y-6">
							<h2
								id="audit-result"
								ref={resultHeading}
								tabIndex={-1}
								className="text-2xl font-bold tracking-tight outline-none"
							>
								{tl("Résultat de l’audit", "Audit result")}
							</h2>
							<SiteAuditReport result={result} />
							<NextStep />
						</section>
					)}

					{!result && <WhatWeCheck />}

					<Faq />
				</div>
			</div>
		</MarketingShell>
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
				<a href={`${APP_URL}/auth/register`} className={cn(buttonVariants(), "shrink-0")}>
					{tl("Suivre ma visibilité IA", "Track my AI visibility")}
					<IconArrowRight />
				</a>
			</CardContent>
		</Card>
	);
}

function Faq() {
	return (
		<section className="mt-16">
			<h2 className="text-2xl font-bold tracking-tight">{tl("Questions fréquentes", "Frequently asked questions")}</h2>
			<div className="mt-6 divide-y rounded-xl border bg-background">
				{AUDIT_FAQ.map((faq) => ({ question: l(faq.q), answer: l(faq.a) })).map((item) => (
					<details key={item.question} className="group p-5">
						<summary className="cursor-pointer list-none font-medium">
							<span aria-hidden className="mr-2 inline-block text-primary transition-transform group-open:rotate-90">
								›
							</span>
							{item.question}
						</summary>
						<p className="mt-3 text-sm leading-relaxed text-muted-foreground">{item.answer}</p>
					</details>
				))}
			</div>
		</section>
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
		<section aria-labelledby="audit-checks" className="mt-12">
			<h2 id="audit-checks" className="text-2xl font-bold tracking-tight">
				{tl("Ce que l’audit vérifie", "What the Audit Checks")}
			</h2>
			<div className="mt-6 grid gap-4 sm:grid-cols-3">
				{items.map(([title, text]) => (
					<div key={title} className="rounded-xl border bg-background p-5">
						<h3 className="font-semibold">{title}</h3>
						<p className="mt-1 text-sm text-muted-foreground">{text}</p>
					</div>
				))}
			</div>
		</section>
	);
}
