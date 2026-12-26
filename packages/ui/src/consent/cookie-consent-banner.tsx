import { tl } from "@workspace/i18n";
import { Switch } from "@workspace/ui/components/switch";
import {
	ACCEPT_ALL,
	CONSENT_OPEN_EVENT,
	type CookieConsent,
	REJECT_ALL,
	readConsent,
	resolveConsent,
	saveConsent,
} from "@workspace/ui/lib/cookie-consent";
import { useEffect, useState } from "react";

// A function, so each render reads the page's language.
const categories = (): { key: keyof CookieConsent; label: string; description: string }[] => [
	{
		key: "analytics",
		label: tl("Statistiques", "Analytics"),
		description: tl(
			"Comment les visiteurs trouvent et utilisent le produit. Nos statistiques principales fonctionnent sans cookies dans tous les cas.",
			"How visitors find and use the product. Our main analytics work without cookies either way.",
		),
	},
	{
		key: "marketing",
		label: tl("Publicité", "Advertising"),
		description: tl(
			"Savoir si nos publicités mènent réellement à quelque chose.",
			"Whether our ads actually lead anywhere.",
		),
	},
];

const buttonBase =
	"rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * Cookie consent banner.
 *
 * Only mounts client-side, so it never appears in the SSR HTML and can't shift
 * layout, and it carries no third-party CMP — the whole thing is this file plus
 * two booleans in localStorage.
 *
 * `consentRequired` decides whether it appears unprompted. Wherever consent
 * isn't required the banner stays hidden until something dispatches
 * CONSENT_OPEN_EVENT, which is what a "Cookie preferences" link does.
 */
export function CookieConsentBanner({ consentRequired, policyHref }: { consentRequired: boolean; policyHref: string }) {
	const [open, setOpen] = useState(false);
	const [choice, setChoice] = useState<CookieConsent>(REJECT_ALL);
	const [expanded, setExpanded] = useState(false);

	useEffect(() => {
		if (consentRequired && readConsent() === null) {
			setChoice(REJECT_ALL);
			setOpen(true);
		}

		const reopen = () => {
			setChoice(readConsent() ?? resolveConsent(null, consentRequired));
			setExpanded(true);
			setOpen(true);
		};
		window.addEventListener(CONSENT_OPEN_EVENT, reopen);
		return () => window.removeEventListener(CONSENT_OPEN_EVENT, reopen);
	}, [consentRequired]);

	if (!open) return null;

	function commit(consent: CookieConsent) {
		saveConsent(consent);
		setOpen(false);
		setExpanded(false);
	}

	return (
		<CookieConsentPanel
			policyHref={policyHref}
			expanded={expanded}
			choice={choice}
			onChoice={setChoice}
			onExpand={() => setExpanded(true)}
			onCommit={commit}
		/>
	);
}

interface CookieConsentPanelProps {
	policyHref: string;
	expanded: boolean;
	choice: CookieConsent;
	onChoice: (update: (previous: CookieConsent) => CookieConsent) => void;
	onExpand: () => void;
	onCommit: (consent: CookieConsent) => void;
}

/** What the banner shows once open. */
export function CookieConsentPanel({
	policyHref,
	expanded,
	choice,
	onChoice,
	onExpand,
	onCommit,
}: CookieConsentPanelProps) {
	return (
		<section
			aria-label={tl("Consentement aux cookies", "Cookie consent")}
			className="fixed inset-x-3 bottom-3 z-50 animate-in fade-in slide-in-from-bottom-2 duration-200 sm:inset-x-auto sm:bottom-4 sm:left-4 sm:max-w-sm"
		>
			<div className="rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg">
				<p className="text-[13px] leading-relaxed">
					{tl(
						"Nous aimerions utiliser des cookies de statistiques et de publicité pour savoir comment vous avez découvert Mentazia. Les cookies essentiels sont toujours actifs.",
						"We would like to use analytics and advertising cookies to learn how you found Mentazia. Essential cookies are always on.",
					)}{" "}
					<a href={policyHref} className="underline underline-offset-2 hover:text-primary">
						{tl("Politique de cookies", "Cookie Policy")}
					</a>
				</p>

				{expanded && (
					<ul className="mt-3 space-y-2.5 border-t pt-3">
						{categories().map((category) => (
							<li key={category.key} className="flex items-start gap-3">
								<Switch
									id={`consent-${category.key}`}
									checked={choice[category.key]}
									onCheckedChange={(checked) => onChoice((prev) => ({ ...prev, [category.key]: checked }))}
									className="mt-0.5"
								/>
								<label htmlFor={`consent-${category.key}`} className="text-[13px] leading-snug">
									<span className="font-medium">{category.label}</span>
									<span className="block text-muted-foreground">{category.description}</span>
								</label>
							</li>
						))}
					</ul>
				)}

				<div className="mt-3.5 flex items-center gap-2">
					<button
						type="button"
						onClick={() => onCommit(ACCEPT_ALL)}
						className={`${buttonBase} bg-primary text-primary-foreground hover:bg-primary/90`}
					>
						{tl("Accepter", "Accept")}
					</button>
					<button type="button" onClick={() => onCommit(REJECT_ALL)} className={`${buttonBase} border hover:bg-accent`}>
						{tl("Refuser", "Reject")}
					</button>
					{expanded ? (
						<button
							type="button"
							onClick={() => onCommit(choice)}
							className={`${buttonBase} ml-auto text-muted-foreground hover:text-foreground`}
						>
							{tl("Enregistrer mes choix", "Save My Choices")}
						</button>
					) : (
						<button
							type="button"
							onClick={onExpand}
							className={`${buttonBase} ml-auto text-muted-foreground hover:text-foreground`}
						>
							{tl("Choisir", "Customize")}
						</button>
					)}
				</div>
			</div>
		</section>
	);
}
