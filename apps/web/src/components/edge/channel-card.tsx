/** The Mentazia Edge channel on the "Appliqué sur votre site" page: its state, and where to set it up. */

import { IconCloudBolt } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { tl } from "@workspace/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import type { ApplyChannelsView } from "@/server/apply-fn";
import { edgeStateLabel, platformLabel } from "./labels";

export function EdgeChannelCard({ channels, org, brand }: { channels: ApplyChannelsView; org: string; brand: string }) {
	const edge = channels.edge;
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconCloudBolt className="size-5" aria-hidden />
					{tl("Mentazia Edge (tout site, depuis le CDN)", "Mentazia Edge (Any Site, from the CDN)")}
				</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Un intercepteur sur Cloudflare, Vercel, Netlify, Fastly ou votre serveur applique les données structurées, FAQ, titres, llms.txt, robots.txt et redirections du Kit, sur Shopify, Wix, Webflow ou un site sur mesure.",
						"An interceptor on Cloudflare, Vercel, Netlify, Fastly or your server applies the Kit’s structured data, FAQ, titles, llms.txt, robots.txt and redirects, on Shopify, Wix, Webflow or a custom site.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-2 text-sm">
				<p role="status" className="font-medium">
					{edgeStateLabel(edge.state)}
					{edge.platform ? ` · ${platformLabel(edge.platform)}` : ""}
				</p>
				<Link to="/app/org/$org/brand/$brand/edge" params={{ org, brand }} className="underline underline-offset-4">
					{tl("Ouvrir Edge IA", "Open Edge AI")}
				</Link>
			</CardContent>
		</Card>
	);
}
