/**
 * The WordPress plugin offer on the site-audit page: download, the three steps
 * and the brand ID to paste. The plugin applies the robots.txt, llms.txt,
 * structured-data and Markdown-version fixes by itself, so a WordPress site needs no manual copy.
 */

import { IconBrandWordpress, IconDownload } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { CopyField } from "@/components/copy-button";

export const WORDPRESS_PLUGIN_URL = "/downloads/mentazia-geo.zip";

export function WordPressCard({ brandId, org }: { brandId: string; org: string }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconBrandWordpress className="size-5" aria-hidden />
					{tl("Appliquer automatiquement avec WordPress", "Apply automatically with WordPress")}
				</CardTitle>
				<CardDescription>
					{tl(
						"L’extension Mentazia GEO ouvre robots.txt aux robots des IA, publie llms.txt, ajoute les données structurées et une version Markdown de chaque page pour les IA (le même texte, sans menus ni scripts), sans toucher au code. Elle affiche aussi votre score dans WordPress.",
						"The Mentazia GEO plugin opens robots.txt to AI crawlers, publishes llms.txt, adds structured data and a Markdown version of each page for AI (the same text, without menus or scripts), with no code to edit. It also shows your score in WordPress.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<ol className="list-decimal space-y-1.5 pl-5 text-sm">
					<li>
						{tl(
							"Dans WordPress : Extensions → Ajouter → Téléverser, choisissez le fichier puis Activer.",
							"In WordPress: Plugins → Add New → Upload, choose the file, then Activate.",
						)}
					</li>
					<li>
						{tl(
							"Réglages → Mentazia GEO : tout est actif par défaut, ajoutez vos profils officiels.",
							"Settings → Mentazia GEO: everything is on by default; add your official profiles.",
						)}
					</li>
					<li>
						{tl("Facultatif : collez une ", "Optional: paste an ")}
						<Link to="/app/org/$org/settings/api-keys" params={{ org }} className="underline underline-offset-4">
							{tl("clé API", "API key")}
						</Link>
						{tl(
							" (permission lecture) et l’ID ci-dessous pour synchroniser l’audit chaque jour.",
							" (read permission) and the ID below to sync the audit every day.",
						)}
					</li>
				</ol>
				<div className="flex flex-col gap-3 sm:flex-row sm:items-center">
					<Button render={<a href={WORDPRESS_PLUGIN_URL} download />} nativeButton={false}>
						<IconDownload />
						{tl("Télécharger l’extension", "Download the plugin")}
					</Button>
					<CopyField value={brandId} label={tl("ID de la marque", "Brand ID")} className="sm:max-w-sm" />
				</div>
			</CardContent>
		</Card>
	);
}
