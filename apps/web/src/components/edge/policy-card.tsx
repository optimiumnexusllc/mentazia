/** Why serving a Markdown version to AI is not cloaking, and the rules Mentazia Edge keeps to stay so. */

import { IconExternalLink } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { GOOGLE_CLOAKING_URL, GOOGLE_DYNAMIC_RENDERING_URL } from "./labels";

function ExternalLink({ href, children }: { href: string; children: string }) {
	return (
		<a
			href={href}
			target="_blank"
			rel="noopener noreferrer"
			className="inline-flex items-center gap-1 underline underline-offset-4"
		>
			{children}
			<IconExternalLink className="size-3.5" aria-hidden />
			<span className="sr-only">{tl("(nouvel onglet)", "(new tab)")}</span>
		</a>
	);
}

export function EdgePolicyCard() {
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					{tl("Même information pour tous : notre règle", "Same Information for Everyone: Our Rule")}
				</CardTitle>
			</CardHeader>
			<CardContent className="space-y-3 text-sm">
				<p className="max-w-3xl">
					{tl(
						"Montrer aux robots un contenu différent de celui des visiteurs, pour tromper, c’est du « cloaking », sanctionné par Google. Mentazia Edge ne le fait pas :",
						"Showing crawlers different content from what visitors see, to mislead, is “cloaking”, penalized by Google. Mentazia Edge does not do it:",
					)}
				</p>
				<ul className="max-w-3xl list-disc space-y-1 pl-5">
					<li>
						{tl(
							"la version IA reprend le texte de la page, mis en forme, plus vos faits officiels et vos réponses FAQ validées ; rien n’est inventé ni réécrit ;",
							"the AI version is the page’s text, formatted, plus your official facts and approved FAQ answers; nothing is invented or rewritten;",
						)}
					</li>
					<li>
						{tl(
							"elle est publique : la page la signale (lien « text/markdown ») et tout le monde peut la lire à l’adresse /<page>.md ;",
							"it is public: the page points to it (a “text/markdown” link) and anyone can read it at /<page>.md;",
						)}
					</li>
					<li>
						{tl(
							"les données structurées, titres et FAQ ajoutés le sont pour tous les visiteurs, et la FAQ est visible sur la page ;",
							"added structured data, titles and FAQs are there for every visitor, and the FAQ is visible on the page;",
						)}
					</li>
					<li>
						{tl(
							"Googlebot, Bingbot et les navigateurs pilotés par une IA reçoivent la page normale ; rien n’est servi avant votre validation.",
							"Googlebot, Bingbot and AI-driven browsers get the normal page; nothing is served before you approve it.",
						)}
					</li>
				</ul>
				<p className="max-w-3xl text-muted-foreground">
					{tl("Consignes de Google : ", "Google’s guidelines: ")}
					<ExternalLink href={GOOGLE_CLOAKING_URL}>{tl("cloaking", "cloaking")}</ExternalLink>
					{" · "}
					<ExternalLink href={GOOGLE_DYNAMIC_RENDERING_URL}>
						{tl("rendu dynamique (contenu similaire)", "dynamic rendering (similar content)")}
					</ExternalLink>
				</p>
			</CardContent>
		</Card>
	);
}
