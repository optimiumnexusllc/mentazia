import { IconMail, IconScale, IconWorld } from "@tabler/icons-react";
import { useRouteContext } from "@tanstack/react-router";
import { BRAND } from "@workspace/config/brand";
import { isElmoHosted, LEGAL_DOCUMENTS, legalUrl, showsLegalLinks } from "@workspace/config/legal";
import type { ClientConfig } from "@workspace/config/types";
import { tl } from "@workspace/i18n";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@workspace/ui/components/tooltip";
import { openCookiePreferences } from "@workspace/ui/lib/cookie-consent";

export function NavAppInfo() {
	const context = useRouteContext({ strict: false }) as { clientConfig?: ClientConfig };
	const mode = context.clientConfig?.mode;

	// Whitelabel deployments hide the version/website/github links.
	if (mode === "whitelabel") return null;

	const linkClass =
		"text-muted-foreground hover:text-foreground inline-flex size-7 items-center justify-center rounded-md transition-colors";

	return (
		<div className="mx-2 mt-1 flex items-center gap-2 border-t border-sidebar-border/60 px-1 pt-2">
			<span className="flex-1 text-xs font-medium text-muted-foreground">v{__APP_VERSION__}</span>
			<div className="flex items-center gap-1">
				<Tooltip>
					<TooltipTrigger
						render={
							<a
								href={BRAND.siteUrl}
								target="_blank"
								className={linkClass}
								rel="noopener"
								aria-label={tl(`Site ${BRAND.name} (nouvel onglet)`, `${BRAND.name} website (new tab)`)}
							/>
						}
					>
						<IconWorld className="size-4" />
					</TooltipTrigger>
					<TooltipContent>{BRAND.siteUrl.replace(/^https?:\/\/(www\.)?/, "")}</TooltipContent>
				</Tooltip>
				{showsLegalLinks(mode) && (
					<DropdownMenu>
						<DropdownMenuTrigger className={linkClass} aria-label="Mentions légales" title="Mentions légales">
							<IconScale className="size-4" />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="start" side="top" className="w-48">
							{LEGAL_DOCUMENTS.map((document) => (
								<DropdownMenuItem
									key={document.slug}
									render={<a href={legalUrl(document.slug)} target="_blank" rel="noreferrer" />}
								>
									{document.title}
								</DropdownMenuItem>
							))}
							{/* Only Elmo-hosted deployments gate anything on consent, so only they have a choice to revisit. */}
							{isElmoHosted(mode) && (
								<>
									<DropdownMenuSeparator />
									<DropdownMenuItem onClick={openCookiePreferences}>Préférences cookies</DropdownMenuItem>
								</>
							)}
						</DropdownMenuContent>
					</DropdownMenu>
				)}
				<Tooltip>
					<TooltipTrigger
						render={
							<a
								href={`mailto:${BRAND.supportEmail}`}
								className={linkClass}
								aria-label={tl("Nous contacter par e-mail", "Email us")}
							/>
						}
					>
						<IconMail className="size-4" />
					</TooltipTrigger>
					<TooltipContent>Nous contacter</TooltipContent>
				</Tooltip>
			</div>
		</div>
	);
}
