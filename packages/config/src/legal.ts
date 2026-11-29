/** Shared by the product and the marketing site so the two can't drift apart on a policy URL. */
import { BRAND } from "./brand";
import type { DeploymentMode } from "./types";

// The legal pages are served by the app itself, so they exist before any marketing site.
const LEGAL_SITE_URL = BRAND.appUrl;

interface LegalDocument {
	slug: string;
	title: string;
}

export const LEGAL_DOCUMENTS: readonly LegalDocument[] = [
	{ slug: "terms", title: "Conditions d’utilisation" },
	{ slug: "privacy", title: "Politique de confidentialité" },
	{ slug: "cookies", title: "Politique de cookies" },
	{ slug: "subprocessors", title: "Sous-traitants" },
	{ slug: "acceptable-use", title: "Usage acceptable" },
];

export function legalUrl(slug: string): string {
	return `${LEGAL_SITE_URL}/legal/${slug}`;
}

/** Whitelabel deployments run under someone else's agreements, not ours. */
export function showsLegalLinks(mode: DeploymentMode | undefined): boolean {
	return mode === "cloud" || mode === "demo" || mode === "local";
}

/** Self-hosted deployments are governed by whoever runs them, so only ours ask for cookie consent. */
export function isElmoHosted(mode: DeploymentMode | undefined): boolean {
	return mode === "cloud" || mode === "demo";
}
