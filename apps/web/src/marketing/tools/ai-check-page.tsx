/**
 * The live "do AI assistants recommend you?" check: a prospect describes what
 * their customers look for, and sees what ChatGPT, Perplexity and others answer
 * right now. The sharpest way to show the problem Mentazia solves.
 */

import { IconArrowRight, IconLock, IconMessageChatbot, IconSparkles } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { AiCheckResult } from "@workspace/lib/ai-check";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { AiCheckReport } from "@/components/ai-check/ai-check-report";
import { ENGINE_COUNT } from "@/marketing/engines";
import { l, MarketingShell } from "@/marketing/layout";
import { APP_URL, PAGES } from "@/marketing/paths";
import type { PublicToolView } from "@/server/public-tools-fn";
import { CaptchaField } from "./captcha-field";
import { ExpiredNotice } from "./expired-notice";
import { fieldValue } from "./form-error";

/**
 * The form posts to this page; the server asks the AIs and sends the visitor back here with the outcome
 * (server/public-tools.ts), so it works with no JavaScript. The site script only shows that it is working.
 */
export function AiCheckPage({
	available = true,
	outcome = null,
	captchaSiteKey = null,
}: {
	available?: boolean;
	outcome?: PublicToolView<AiCheckResult> | null;
	captchaSiteKey?: string | null;
}) {
	const error = outcome?.error;
	const result = outcome?.result;
	const value = (name: string) => fieldValue(outcome?.values, name);
	const invalid = (field: string) => error?.field === field || undefined;
	const describedBy = (field?: string) =>
		error && (field === undefined || error.field === field) ? "check-error" : undefined;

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
							<form
								method="post"
								action={`${l(PAGES.aiCheck)}#check-error`}
								data-pending
								className="grid gap-4 sm:grid-cols-2"
							>
								<div className="grid gap-1.5">
									<Label htmlFor="check-brand">{tl("Votre marque", "Your brand")}</Label>
									<Input
										id="check-brand"
										name="brandName"
										aria-invalid={invalid("brandName")}
										required
										autoComplete="organization"
										aria-describedby={describedBy()}
										minLength={2}
										maxLength={80}
										placeholder={tl("Banque Atlantique", "Acme")}
										defaultValue={value("brandName")}
									/>
								</div>
								<div className="grid gap-1.5">
									<Label htmlFor="check-site">{tl("Votre site (facultatif)", "Your website (optional)")}</Label>
									<Input
										id="check-site"
										name="website"
										aria-invalid={invalid("website")}
										aria-describedby={describedBy("website")}
										inputMode="url"
										autoComplete="url"
										maxLength={200}
										placeholder="exemple.com"
										defaultValue={value("website")}
									/>
								</div>
								<div className="grid gap-1.5 sm:col-span-2">
									<Label htmlFor="check-need">
										{tl("Que cherchent vos clients ?", "What do your customers look for?")}
									</Label>
									<Input
										id="check-need"
										name="need"
										aria-invalid={invalid("need")}
										required
										aria-describedby={describedBy()}
										minLength={3}
										maxLength={160}
										placeholder={tl("banque en ligne à Abidjan", "CRM for small marketing agencies")}
										defaultValue={value("need")}
									/>
								</div>
								<div className="grid gap-1.5">
									<Label htmlFor="check-email">{tl("Votre e-mail", "Your email")}</Label>
									<Input
										id="check-email"
										name="email"
										aria-invalid={invalid("email")}
										type="email"
										required
										aria-describedby={describedBy()}
										autoComplete="email"
										placeholder={tl("vous@entreprise.com", "you@company.com")}
										defaultValue={value("email")}
									/>
								</div>
								<Button
									type="submit"
									disabled={!available}
									className="self-end"
									data-pending-label={tl("Les IA répondent…", "AIs are answering…")}
								>
									<IconMessageChatbot />
									{tl("Interroger les IA", "Ask the AIs")}
								</Button>
								<CaptchaField siteKey={captchaSiteKey} />
								<p
									role="status"
									className="text-sm text-muted-foreground empty:hidden sm:col-span-2"
									data-pending-status={tl(
										"Nous posons réellement la question à plusieurs assistants IA : comptez 20 à 45 secondes.",
										"We’re really asking several AI assistants: allow 20 to 45 seconds.",
									)}
								/>
							</form>
							<p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
								<IconLock className="size-3.5 shrink-0" aria-hidden />
								{tl(
									"Nous vous enverrons vos résultats et quelques conseils GEO. Désinscription en un clic.",
									"We’ll send you your results and a few GEO tips. Unsubscribe in one click.",
								)}
							</p>
							{!available && (
								<p className="mt-3 text-sm text-muted-foreground">
									{tl(
										"Le test en direct est momentanément indisponible.",
										"The live check is temporarily unavailable.",
									)}
								</p>
							)}
							{outcome?.expired && <ExpiredNotice className="mt-3" />}
							{error && (
								<p id="check-error" role="alert" tabIndex={-1} className="mt-3 text-sm text-destructive">
									{error.message}
								</p>
							)}
						</CardContent>
					</Card>

					{result && (
						<section aria-labelledby="check-result" className="mt-10 space-y-6">
							<h2 id="check-result" tabIndex={-1} className="sr-only">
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
												`Mentazia mesure votre visibilité dans les IA de votre offre, parmi ${ENGINE_COUNT}, montre quelles sources elles citent et vous dit quoi publier pour passer devant vos concurrents.`,
												`Mentazia measures your visibility in the AI engines of your plan, among ${ENGINE_COUNT}, shows which sources they cite and tells you what to publish to get ahead of competitors.`,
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
