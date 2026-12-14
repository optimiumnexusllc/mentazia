/**
 * The live "do AI assistants recommend you?" check: a prospect describes what
 * their customers look for, and sees what ChatGPT, Perplexity and others answer
 * right now. The sharpest way to show the problem Mentazia solves.
 */

import { IconArrowRight, IconLoader2, IconLock, IconMessageChatbot, IconSparkles } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { BRAND } from "@workspace/config/brand";
import { getLocale, tl } from "@workspace/i18n";
import type { AiCheckResult } from "@workspace/lib/ai-check";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AiCheckReport } from "@/components/ai-check/ai-check-report";
import { l, MarketingShell } from "@/marketing/layout";
import { APP_URL, PAGES } from "@/marketing/paths";
import { marketingHead, softwareLd } from "@/marketing/seo";
import { aiCheckAvailableFn, runPublicAiCheckFn } from "@/server/site-audit-fn";
import { type FormError, formError } from "./form-error";

export function aiCheckHead() {
	return marketingHead({
		path: PAGES.aiCheck,
		title: {
			fr: "Les IA recommandent-elles votre marque ? Test IA gratuit · Mentazia",
			en: "Does AI recommend your brand? Free AI check · Mentazia",
		},
		description: {
			fr: "Test gratuit en direct : posez la question de vos clients à ChatGPT, Perplexity et Gemini, et voyez si votre marque est recommandée ou si ce sont vos concurrents.",
			en: "Free live check: ask ChatGPT, Perplexity and Gemini your customers’ question and see whether they recommend your brand or your competitors.",
		},
		jsonLd: [softwareLd(getLocale())],
	});
}

const CHECK_FIELD_IDS: Record<string, string> = {
	brandName: "check-brand",
	website: "check-site",
	need: "check-need",
	email: "check-email",
};

export function AiCheckPage() {
	const [brandName, setBrandName] = useState("");
	const [website, setWebsite] = useState("");
	const [need, setNeed] = useState("");
	const [email, setEmail] = useState("");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<FormError | null>(null);
	const [result, setResult] = useState<AiCheckResult | null>(null);
	const invalid = (field: string) => error?.field === field || undefined;
	const describedBy = (field?: string) =>
		error && (field === undefined || error.field === field) ? "check-error" : undefined;
	const resultHeading = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		if (result) resultHeading.current?.focus();
	}, [result]);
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
			const next = formError(
				cause,
				tl("Le test a échoué. Réessayez dans un instant.", "The check failed. Try again in a moment."),
			);
			setError(next);
			if (next.field) document.getElementById(CHECK_FIELD_IDS[next.field] ?? "")?.focus();
		} finally {
			setPending(false);
		}
	};

	return (
		<MarketingShell alternate={PAGES.aiCheck}>
			<div className="bg-gradient-to-b from-indigo-50/70 to-background">
				<div className="mx-auto max-w-5xl px-6 pb-20">
					<section className="pt-10 pb-8 text-center">
						<p className="mb-4 inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs font-medium text-primary">
							<IconSparkles className="size-3.5" />
							{tl("Test gratuit en direct · moins d’une minute", "Free live check · under a minute")}
						</p>
						<h1 className="text-balance text-4xl font-bold tracking-tight sm:text-5xl">
							{tl("Les IA recommandent-elles votre marque ?", "Does AI recommend your brand?")}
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
							<form onSubmit={submit} aria-busy={pending} className="grid gap-4 sm:grid-cols-2">
								<div className="grid gap-1.5">
									<Label htmlFor="check-brand">{tl("Votre marque", "Your brand")}</Label>
									<Input
										id="check-brand"
										aria-invalid={invalid("brandName")}
										required
										autoComplete="organization"
										aria-describedby={describedBy()}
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
										aria-invalid={invalid("website")}
										aria-describedby={describedBy("website")}
										inputMode="url"
										autoComplete="url"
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
										aria-invalid={invalid("need")}
										required
										aria-describedby={describedBy()}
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
										aria-invalid={invalid("email")}
										type="email"
										required
										aria-describedby={describedBy()}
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
								<IconLock className="size-3.5 shrink-0" aria-hidden />
								{tl(
									"Nous vous enverrons vos résultats et quelques conseils GEO. Désinscription en un clic.",
									"We’ll send you your results and a few GEO tips. Unsubscribe in one click.",
								)}
							</p>
							<p role="status" className={pending ? "mt-3 text-sm text-muted-foreground" : "sr-only"}>
								{pending
									? tl(
											"Nous posons réellement la question à plusieurs assistants IA : comptez 20 à 45 secondes.",
											"We’re really asking several AI assistants: allow 20 to 45 seconds.",
										)
									: ""}
							</p>
							{available.data === false && (
								<p className="mt-3 text-sm text-muted-foreground">
									{tl(
										"Le test en direct est momentanément indisponible.",
										"The live check is temporarily unavailable.",
									)}
								</p>
							)}
							{error && (
								<p id="check-error" role="alert" className="mt-3 text-sm text-destructive">
									{error.message}
								</p>
							)}
						</CardContent>
					</Card>

					{result && (
						<section aria-labelledby="check-result" className="mt-10 space-y-6">
							<h2 id="check-result" ref={resultHeading} tabIndex={-1} className="sr-only">
								{tl("Résultat du test", "Check result")}
							</h2>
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
										<a href={l(PAGES.audit)} className={buttonVariants({ variant: "outline" })}>
											{tl("Auditer mon site", "Audit my site")}
										</a>
										<a href={`${APP_URL}/auth/register`} className={buttonVariants()}>
											{tl("Commencer le suivi", "Start tracking")}
											<IconArrowRight className="size-4" />
										</a>
									</div>
								</CardContent>
							</Card>
						</section>
					)}
				</div>
			</div>
		</MarketingShell>
	);
}
