import { IconCheck, IconCopy, IconWand } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { SiteAuditResult } from "@workspace/lib/site-audit";
import { type AuditFix, generateFixes } from "@workspace/lib/site-audit/fixes";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { useState } from "react";

function fixTitle(fix: AuditFix): string {
	if (fix.kind === "robots-txt") return tl("Règles robots.txt", "robots.txt rules");
	if (fix.kind === "llms-txt") return tl("Fichier llms.txt", "llms.txt file");
	return tl("Données structurées Organization", "Organization structured data");
}

function fixHowTo(fix: AuditFix): string {
	if (fix.kind === "robots-txt") {
		return tl(
			"Ajoutez ces lignes en haut du fichier robots.txt à la racine du site (créez-le s’il n’existe pas).",
			"Add these lines at the top of the robots.txt file at the site root (create it if it doesn’t exist).",
		);
	}
	if (fix.kind === "llms-txt") {
		return tl(
			"Publiez ce fichier à l’adresse /llms.txt, puis complétez-le avec vos pages produits, tarifs et FAQ.",
			"Publish this file at /llms.txt, then add your product, pricing and FAQ pages.",
		);
	}
	return tl(
		"Collez ce bloc dans la balise <head> de la page d’accueil et remplacez l’adresse du logo et les profils sociaux (sameAs).",
		"Paste this block into the homepage’s <head> and replace the logo URL and social profiles (sameAs).",
	);
}

function CopyButton({ value }: { value: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<Button
			type="button"
			variant="outline"
			size="sm"
			onClick={async () => {
				await navigator.clipboard.writeText(value);
				setCopied(true);
				setTimeout(() => setCopied(false), 2000);
			}}
		>
			{copied ? <IconCheck /> : <IconCopy />}
			{copied ? tl("Copié", "Copied") : tl("Copier", "Copy")}
		</Button>
	);
}

/** For pages served without React: the public site's script copies the text and confirms. */
function PlainCopyButton({ target }: { target: string }) {
	return (
		<Button type="button" variant="outline" size="sm" data-copy-target={target}>
			<IconCopy />
			<span data-copy-label data-done={tl("Copié", "Copied")}>
				{tl("Copier", "Copy")}
			</span>
		</Button>
	);
}

/**
 * The audit's findings as files to paste, so a failing score comes with its fix.
 * `plainCopy`: copy buttons that work without React (the public site's pages).
 */
export function FixesCard({ result, plainCopy = false }: { result: SiteAuditResult; plainCopy?: boolean }) {
	const fixes = generateFixes(result);
	if (fixes.length === 0) return null;
	return (
		<Card className="border-primary/30">
			<CardHeader>
				<CardTitle role="heading" aria-level={3} className="flex items-center gap-2">
					<IconWand className="size-5 text-primary" />
					{tl("Corrections prêtes à copier", "Ready-to-paste fixes")}
				</CardTitle>
				<CardDescription>
					{tl(
						"Générées à partir de votre site : copiez-les, publiez-les, puis relancez l’audit pour voir votre score monter.",
						"Generated from your site: copy them, publish them, then run the audit again to watch your score rise.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-6">
				{fixes.map((fix) => (
					<div key={fix.kind} className="space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div>
								<p className="font-medium">
									{fixTitle(fix)} <span className="font-mono text-xs text-muted-foreground">{fix.target}</span>
								</p>
								<p className="text-sm text-muted-foreground">{fixHowTo(fix)}</p>
							</div>
							{plainCopy ? <PlainCopyButton target={`fix-${fix.kind}`} /> : <CopyButton value={fix.content} />}
						</div>
						<pre className="max-h-72 overflow-auto rounded-lg border bg-muted/50 p-4 text-xs leading-relaxed">
							<code id={`fix-${fix.kind}`}>{fix.content}</code>
						</pre>
					</div>
				))}
			</CardContent>
		</Card>
	);
}
