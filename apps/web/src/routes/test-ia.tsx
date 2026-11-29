/**
 * The live "do AI assistants recommend you?" check: a prospect describes what
 * their customers look for, and sees what ChatGPT, Perplexity and others answer
 * right now. The sharpest way to show the problem Mentazia solves.
 */

import { IconArrowRight, IconLoader2, IconLock, IconMessageChatbot, IconSparkles } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BRAND } from "@workspace/config/brand";
import { tl } from "@workspace/i18n";
import type { AiCheckResult } from "@workspace/lib/ai-check";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { type FormEvent, useState } from "react";
import { AiCheckReport } from "@/components/ai-check/ai-check-report";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Logo } from "@/components/logo";
import { pageHead } from "@/lib/route-head";
import { aiCheckAvailableFn, runPublicAiCheckFn } from "@/server/site-audit-fn";

export const Route = createFileRoute("/test-ia")({
	head: (args) => ({
		...pageHead({
			title: "ChatGPT recommande-t-il votre marque ?",
			description:
				"Test gratuit en direct : posez la question de vos clients à ChatGPT, Perplexity et Gemini, et voyez si votre marque est recommandée ou si ce sont vos concurrents.",
		})(args),
		links: [{ rel: "canonical", href: `${BRAND.appUrl}/test-ia` }],
	}),
	component: AiCheckPage,
});

function AiCheckPage() {
	const [brandName, setBrandName] = useState("");
	const [website, setWebsite] = useState("");
	const [need, setNeed] = useState("");
	const [email, setEmail] = useState("");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [result, setResult] = useState<AiCheckResult | null>(null);
	const available = useQuery({
		queryKey: ["ai-check-available"],
		queryFn: () => aiCheckAvailableFn(),
		staleTime: 60_000,
	});

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setPending(true);
		setError(null);
		setResult(null);
		try {
			setResult(await runPublicAiCheckFn({ data: { brandName, website, need, email } }));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : tl("Le test a échoué.", "The check failed."));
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
					<Link to="/audit" className="hidden text-muted-foreground hover:text-foreground sm:inline">
						{tl("Audit technique", "Site audit")}
					</Link>
					<Link to="/auth/register" className={buttonVariants({ size: "sm" })}>
						{tl("Créer un compte", "Create account")}
					</Link>
				</nav>
			</header>

			<main className="mx-auto max-w-5xl px-6 pb-20">
				<section className="pt-10 pb-8 text-center">
					<p className="mb-4 inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs font-medium text-primary">
						<IconSparkles className="size-3.5" />
						{tl("Test gratuit en direct · moins d’une minute", "Free live check · under a minute")}
					</p>
					<h1 className="text-balance text-4xl font-bold tracking-tight sm:text-5xl">
						{tl("ChatGPT recommande-t-il votre marque ?", "Does ChatGPT recommend your brand?")}
					</h1>
					<p className="mx-auto mt-4 max-w-2xl text-pretty text-lg text-muted-foreground">
						{tl(
							"Vos clients demandent désormais conseil aux IA. Posez-leur la question à leur place et voyez, en direct, qui elles recommandent : vous, ou vos concurrents.",
							"Your customers now ask AI for advice. Ask it their question and see, live, who it recommends: you, or your competitors.",
						)}
					</p>
				</section>

				<Card className="mx-auto max-w-3xl shadow-lg">
					<CardContent className="pt-6">
						<form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
							<div className="grid gap-1.5">
								<Label htmlFor="check-brand">{tl("Votre marque", "Your brand")}</Label>
								<Input
									id="check-brand"
									required
									minLength={2}
									maxLength={80}
									placeholder={tl("Banque Atlantique", "Acme")}
									value={brandName}
									onChange={(event) => setBrandName(event.target.value)}
								/>
							</div>
							<div className="grid gap-1.5">
								<Label htmlFor="check-site">{tl("Votre site (facultatif)", "Your website (optional)")}</Label>
								<Input
									id="check-site"
									inputMode="url"
									maxLength={200}
									placeholder="exemple.com"
									value={website}
									onChange={(event) => setWebsite(event.target.value)}
								/>
							</div>
							<div className="grid gap-1.5 sm:col-span-2">
								<Label htmlFor="check-need">
									{tl("Que cherchent vos clients ?", "What do your customers look for?")}
								</Label>
								<Input
									id="check-need"
									required
									minLength={3}
									maxLength={160}
									placeholder={tl("banque en ligne à Abidjan", "CRM for small marketing agencies")}
									value={need}
									onChange={(event) => setNeed(event.target.value)}
								/>
							</div>
							<div className="grid gap-1.5">
								<Label htmlFor="check-email">{tl("Votre e-mail", "Your email")}</Label>
								<Input
									id="check-email"
									type="email"
									required
									autoComplete="email"
									placeholder={tl("vous@entreprise.com", "you@company.com")}
									value={email}
									onChange={(event) => setEmail(event.target.value)}
								/>
							</div>
							<Button type="submit" disabled={pending || available.data === false} className="self-end">
								{pending ? <IconLoader2 className="animate-spin" /> : <IconMessageChatbot />}
								{pending ? tl("Les IA répondent…", "AIs are answering…") : tl("Interroger les IA", "Ask the AIs")}
							</Button>
						</form>
						<p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
							<IconLock className="size-3.5" />
							{tl(
								"Nous vous enverrons vos résultats et quelques conseils GEO. Désinscription en un clic.",
								"We’ll send you your results and a few GEO tips. Unsubscribe in one click.",
							)}
						</p>
						{pending && (
							<p className="mt-3 text-sm text-muted-foreground">
								{tl(
									"Nous posons réellement la question à plusieurs assistants IA : comptez 20 à 45 secondes.",
									"We’re really asking several AI assistants: allow 20 to 45 seconds.",
								)}
							</p>
						)}
						{available.data === false && (
							<p className="mt-3 text-sm text-muted-foreground">
								{tl("Le test en direct est momentanément indisponible.", "The live check is temporarily unavailable.")}
							</p>
						)}
						{error && (
							<p role="alert" className="mt-3 text-sm text-destructive">
								{error}
							</p>
						)}
					</CardContent>
				</Card>

				{result && (
					<section className="mt-10 space-y-6">
						<AiCheckReport result={result} />
						<Card className="border-primary/30 bg-primary/5">
							<CardContent className="flex flex-wrap items-center justify-between gap-4 py-6">
								<div className="max-w-xl">
									<p className="font-semibold">
										{tl("Suivez et gagnez ces réponses chaque jour", "Track and win these answers every day")}
									</p>
									<p className="text-sm text-muted-foreground">
										{tl(
											"Mentazia mesure votre visibilité sur 10+ IA, montre quelles sources elles citent et vous dit quoi publier pour passer devant vos concurrents.",
											"Mentazia measures your visibility on 10+ AIs, shows which sources they cite and tells you what to publish to get ahead of competitors.",
										)}
									</p>
								</div>
								<div className="flex flex-wrap gap-2">
									<Link to="/audit" className={buttonVariants({ variant: "outline" })}>
										{tl("Auditer mon site", "Audit my site")}
									</Link>
									<Link to="/auth/register" className={buttonVariants()}>
										{tl("Commencer le suivi", "Start tracking")}
										<IconArrowRight className="size-4" />
									</Link>
								</div>
							</CardContent>
						</Card>
					</section>
				)}
			</main>

			<footer className="border-t py-6 text-center text-xs text-muted-foreground">
				© {new Date().getFullYear()} {BRAND.legalEntity} · Mentazia
			</footer>
		</div>
	);
}
