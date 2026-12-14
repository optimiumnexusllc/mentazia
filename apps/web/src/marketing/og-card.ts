/**
 * The share card of a public page: the brand, the page's section, its title
 * and description, on the frame of @workspace/og. Built with createElement so
 * the JSX runtime's translation never rewrites the text the page chose.
 */

import { BRAND } from "@workspace/config/brand";
import { OgFrame, OgLabel } from "@workspace/og/render";
import { createElement as h, type ReactNode } from "react";
import { isMarketingPath, localeOfPath, PAGES, type PageKey } from "./paths";

const SECTION_LABELS: Partial<Record<PageKey, { fr: string; en: string }>> = {
	features: { fr: "Fonctionnalités", en: "Features" },
	pricing: { fr: "Tarifs", en: "Pricing" },
	guide: { fr: "Guide", en: "Guide" },
	industries: { fr: "Secteurs", en: "Industries" },
	locations: { fr: "Villes", en: "Locations" },
	glossary: { fr: "Glossaire", en: "Glossary" },
	about: { fr: "À propos", en: "About" },
	howItWorks: { fr: "Méthode", en: "Method" },
	services: { fr: "Accompagnement", en: "Services" },
	audit: { fr: "Outil gratuit", en: "Free tool" },
	aiCheck: { fr: "Outil gratuit", en: "Free tool" },
	methodology: { fr: "Méthodologie", en: "Methodology" },
	caseStudies: { fr: "Études de cas", en: "Case studies" },
	barometer: { fr: "Baromètre", en: "Barometer" },
};

const TITLE_LIMIT = 110;
const DESCRIPTION_LIMIT = 220;
const INK = "#09090b";
const MUTED = "#52525b";

/** Headline size by length, so short and long titles both fill the card in at most three lines. */
const TITLE_SIZES: Array<{ upTo: number; size: number }> = [
	{ upTo: 30, size: 84 },
	{ upTo: 55, size: 68 },
	{ upTo: 80, size: 58 },
	{ upTo: Number.POSITIVE_INFINITY, size: 50 },
];

const STYLE = {
	brand: { display: "flex", alignItems: "center" },
	icon: { marginRight: 18, borderRadius: 12 },
	iconSize: 56,
	name: { fontSize: 40, fontWeight: 500, letterSpacing: -0.5, color: INK },
	header: { display: "flex", alignItems: "center", justifyContent: "space-between", height: 60 },
	body: { display: "flex", flexDirection: "column", justifyContent: "center", flex: 1 },
	title: { fontWeight: 500, lineHeight: 1.08, color: INK, lineClamp: 3, textWrap: "balance" },
	titleTracking: -0.03,
	description: { marginTop: 24, maxWidth: 980, fontSize: 28, lineHeight: 1.4, color: MUTED, lineClamp: 3 },
} as const;

// A leading "www.": matches "www." in "www.mentazia.com", nothing in "app.mentazia.com".
const WWW = /^www\./;

/** The section a path belongs to (its own page or the page it sits under), for the card's label. */
export function sectionLabel(path: string): string | undefined {
	const locale = localeOfPath(path);
	const entries = Object.entries(PAGES) as Array<[PageKey, { fr: string; en: string }]>;
	const match = entries
		.filter(([, page]) => page[locale] !== "/" && page[locale] !== "/en")
		.find(([, page]) => path === page[locale] || path.startsWith(`${page[locale]}/`));
	return match ? SECTION_LABELS[match[0]]?.[locale] : undefined;
}

export interface OgCardInput {
	path: string;
	title?: string | null;
	description?: string | null;
	/** The square brand icon as a data: URI. */
	iconDataUri?: string;
}

export function ogCard({ path, title, description, iconDataUri }: OgCardInput): ReactNode {
	const heading = (title || BRAND.name).slice(0, TITLE_LIMIT);
	const text = (description || BRAND.description).slice(0, DESCRIPTION_LIMIT);
	const label = sectionLabel(path);
	const size = TITLE_SIZES.find((step) => heading.length <= step.upTo)?.size ?? STYLE.iconSize;
	const brand = h(
		"div",
		{ style: STYLE.brand },
		iconDataUri
			? h("img", { src: iconDataUri, alt: "", width: STYLE.iconSize, height: STYLE.iconSize, style: STYLE.icon })
			: null,
		h("div", { style: STYLE.name }, BRAND.name),
	);
	const children = [
		h("div", { key: "header", style: STYLE.header }, brand, label ? h(OgLabel, null, label) : null),
		h(
			"div",
			{ key: "body", style: STYLE.body },
			h("div", { style: { ...STYLE.title, fontSize: size, letterSpacing: size * STYLE.titleTracking } }, heading),
			h("div", { style: STYLE.description }, text),
		),
	];
	return h(OgFrame, {
		accentColors: [BRAND.color, BRAND.accent],
		footer: new URL(BRAND.siteUrl).host.replace(WWW, ""),
		children,
	});
}

const CARD_EXTENSION = ".png";

/** /og/<page path>.png is the share card of a public page; /og/index.png is the home page's. */
export function cardPath(splat: string | undefined): string | null {
	if (!splat?.endsWith(CARD_EXTENSION)) return null;
	const name = splat.slice(0, -CARD_EXTENSION.length);
	const path = name === "index" ? "/" : `/${name}`;
	return name && isMarketingPath(path) ? path : null;
}
