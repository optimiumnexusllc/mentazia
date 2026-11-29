/**
 * The pitch shown beside the sign-in and sign-up forms in local and cloud mode.
 *
 * Sign-in is the highest-intent page either deployment has, so it carries the
 * argument for the product rather than just a card on an empty background: what
 * the product does, which engines it reaches, and — for a self-hosted instance — that
 * a managed option exists.
 *
 * Demo and whitelabel deliberately never see this. A demo visitor has already
 * decided to look, and a whitelabel tenant is not ours to sell to.
 */

import { IconCheck, IconEye, IconSparkles } from "@tabler/icons-react";
import { BRAND } from "@workspace/config/brand";
import { platformTierMembers } from "@workspace/config/plans";
import { cloudPricingUrl, demoSiteUrl, marketingUrl, type ReferralSource } from "@workspace/config/referrals";
import { ModelIcon } from "@workspace/ui/brand/model-icon";
import { buttonVariants } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "@/components/language-switcher";

const ENGINES = [...platformTierMembers("scraped"), ...platformTierMembers("api")];

interface Pitch {
	headline: string;
	bullets: string[];
}

const CLOUD_PITCH: Pitch = {
	headline: BRAND.tagline,
	bullets: [
		"Voyez si ChatGPT, Gemini et Google AI recommandent votre marque",
		"Comparez-vous à vos concurrents, prompt par prompt",
		"Découvrez les sources que les IA citent, et où vous manquez",
		"Recevez un plan d’action concret pour gagner des citations",
	],
};

const SELF_HOSTED_PITCH: Pitch = {
	headline: BRAND.tagline,
	bullets: [
		"Suivez votre visibilité sur tous les grands moteurs IA",
		"Prompts, marques et utilisateurs illimités",
		"Méthode transparente : chaque réponse brute est consultable",
		"Vos données restent sur votre serveur",
	],
};

type SalesPanelVariant = "cloud" | "self-hosted";

export function SalesPanel({ variant, source }: { variant: SalesPanelVariant; source: ReferralSource }) {
	const pitch = variant === "cloud" ? CLOUD_PITCH : SELF_HOSTED_PITCH;

	return (
		<div className="flex flex-1 flex-col justify-between gap-8">
			<h2 className="text-3xl font-semibold leading-[1.1] tracking-tight text-balance">{pitch.headline}</h2>

			<ul className="space-y-2.5">
				{pitch.bullets.map((bullet) => (
					<li key={bullet} className="flex items-start gap-2.5 text-sm">
						<IconCheck className="mt-0.5 size-4 shrink-0 text-primary" />
						<span>{bullet}</span>
					</li>
				))}
			</ul>

			<Proof />

			<EngineStrip />

			{variant === "cloud" && <OfferCard question="Envie de voir avant de vous inscrire ?" offer={demoOffer(source)} />}
		</div>
	);
}

/** States how the score is computed, since buyers' first doubt about this category is the numbers themselves. */
function Proof() {
	return (
		<figure className="rounded-lg border bg-card p-5">
			<div className="flex items-center gap-2 text-sm font-semibold">
				<IconSparkles className="size-4 text-primary" />
				Des chiffres que vous pouvez vérifier
			</div>
			<p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
				Chaque score renvoie aux réponses réelles des IA et aux sources qu’elles citent. Aucune boîte noire : vous voyez
				exactement ce que vos clients voient.
			</p>
		</figure>
	);
}

function EngineStrip() {
	return (
		<div>
			<p className="font-mono text-[10px] uppercase leading-none tracking-[0.2em] text-muted-foreground">
				Moteurs suivis
			</p>
			<ul className="mt-3 flex flex-wrap gap-1.5">
				{ENGINES.map((engine) => (
					<li
						key={engine.model}
						className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-[11px] leading-none"
					>
						<ModelIcon iconId={engine.iconId} className="size-3 shrink-0 text-muted-foreground" />
						{engine.label}
					</li>
				))}
			</ul>
		</div>
	);
}

interface Offer {
	label: string;
	href: string;
	icon: typeof IconEye;
	newTab?: boolean;
}

const demoOffer = (source: ReferralSource): Offer => ({
	label: "Voir la démo",
	href: demoSiteUrl(source),
	icon: IconEye,
	newTab: true,
});

function OfferCard({ question, offer }: { question: string; offer: Offer }) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border bg-card p-5">
			<h3 className="text-sm font-semibold">{question}</h3>
			<a
				href={offer.href}
				className={cn(
					buttonVariants({ variant: "ghost", size: "sm" }),
					"bg-accent text-accent-foreground hover:underline",
				)}
				{...(offer.newTab ? { target: "_blank", rel: "noopener" } : {})}
			>
				<offer.icon className="size-4" />
				{offer.label}
			</a>
		</div>
	);
}

export function SalesFooterLinks({ source }: { source: ReferralSource }): ReactNode {
	const linkClass = "hover:text-foreground";
	return (
		<p className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
			<a href={marketingUrl("/", source)} className={linkClass}>
				{BRAND.siteUrl.replace(/^https?:\/\/(www\.)?/, "")}
			</a>
			<a href={cloudPricingUrl(source)} className={linkClass}>
				Tarifs
			</a>
			<a href={`mailto:${BRAND.supportEmail}`} className={linkClass}>
				Contact
			</a>
			<span>
				© {new Date().getFullYear()} {BRAND.legalEntity}
			</span>
			<LanguageSwitcher className="ml-auto" />
		</p>
	);
}
