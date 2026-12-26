import { tl } from "@workspace/i18n";
import {
	CATEGORY_CONFIG,
	CITATION_CATEGORIES,
	CITATION_PAGE_TYPES,
	type CitationCategory,
	type CitationPageType,
	PAGE_TYPE_CONFIG,
} from "@workspace/lib/citations/domain-categories";

const CATEGORY_LABELS: Record<CitationCategory, () => string> = {
	brand: () => tl("Marque", "Brand"),
	competitor: () => tl("Concurrent", "Competitor"),
	editorial: () => tl("Éditorial", "Editorial"),
	reviews: () => tl("Avis", "Reviews"),
	ecommerce: () => tl("E-commerce", "Ecommerce"),
	social: () => tl("Réseaux sociaux", "Social"),
	developer: () => tl("Développeurs", "Developer"),
	pr: () => tl("Relations presse", "PR"),
	reference: () => tl("Référence", "Reference"),
	institutional: () => tl("Institutionnel", "Institutional"),
	other: () => tl("Autre", "Other"),
};

const PAGE_TYPE_LABELS: Record<CitationPageType, () => string> = {
	homepage: () => tl("Page d’accueil", "Homepage"),
	article: () => tl("Article", "Article"),
	listicle: () => tl("Liste", "Listicle"),
	howto: () => tl("Guide", "Guide"),
	comparison: () => tl("Comparatif", "Comparison"),
	review: () => tl("Avis", "Review"),
	forum: () => tl("Forum", "Forum"),
	video: () => tl("Vidéo", "Video"),
	doc: () => tl("Documentation", "Docs"),
	product: () => tl("Boutique", "Storefront"),
	info: () => tl("Information", "Info"),
	search: () => tl("Recherche", "Search"),
	shopping: () => tl("Achats", "Shopping"),
	other: () => tl("Autre", "Other"),
};

export const getCategoryLabel = (category: string) => CATEGORY_LABELS[category as CitationCategory]?.() ?? category;

export const getPageTypeLabel = (pageType: string) => PAGE_TYPE_LABELS[pageType as CitationPageType]?.() ?? pageType;

export const getCategoryColorClass = (category: string) =>
	CATEGORY_CONFIG[category as CitationCategory]?.badgeClass ?? "bg-gray-500/90 text-white";

export const formatUrlForDisplay = (url: string) => {
	let displayUrl = url.replace(/^https?:\/\//, "");
	displayUrl = displayUrl.replace(/^www\./, "");
	displayUrl = displayUrl.replace(/#:~:text=[^&]*/, "");
	if (displayUrl.endsWith("#")) displayUrl = displayUrl.slice(0, -1);
	const maxLength = 80;
	if (displayUrl.length > maxLength) {
		displayUrl = `${displayUrl.substring(0, maxLength)}...`;
	}
	return displayUrl;
};

const ENGLISH_PERIODS: Record<number, string> = {
	7: "week",
	14: "2 weeks",
	30: "month",
	60: "2 months",
	90: "3 months",
};

/** The period as it slots into a sentence: "les 30 derniers jours", "the last month". */
export function formatPeriodLabel(days: number): string {
	if (days === 1) return tl("les dernières 24 heures", "the last 24 hours");
	return tl(`les ${days} derniers jours`, `the last ${ENGLISH_PERIODS[days] ?? `${days} days`}`);
}

export const extractFilenameFromUrl = (url: string) => {
	try {
		const urlObj = new URL(url);
		const segments = urlObj.pathname.split("/").filter(Boolean);
		if (segments.length === 0) return urlObj.hostname.replace(/^www\./, "");
		return segments[segments.length - 1];
	} catch {
		return url;
	}
};

/** Built on each call: a server renders pages for readers of both languages. */
export const categoryMeta = (): Record<string, { label: string; color: string }> =>
	Object.fromEntries(
		CITATION_CATEGORIES.map((c) => [c, { label: getCategoryLabel(c), color: CATEGORY_CONFIG[c].chartColor }]),
	);
export const pageTypeMeta = (): Record<string, { label: string; color: string }> =>
	Object.fromEntries(
		CITATION_PAGE_TYPES.map((p) => [p, { label: getPageTypeLabel(p), color: PAGE_TYPE_CONFIG[p].chartColor }]),
	);

export const attributionDotClass = (a: "brand" | "competitor" | "other") =>
	a === "brand" ? "bg-emerald-500" : a === "competitor" ? "bg-red-500" : "bg-gray-400";

export function UnderlineTabs<T extends string>({
	tabs,
	activeKey,
	onSelect,
}: {
	tabs: readonly { key: T; label: string }[];
	activeKey: T;
	onSelect: (key: T) => void;
}) {
	return (
		<nav className="-mb-px flex gap-4 overflow-x-auto border-b border-border" aria-label="Onglets">
			{tabs.map(({ key, label }) => (
				<button
					key={key}
					type="button"
					onClick={() => onSelect(key)}
					className={`shrink-0 cursor-pointer whitespace-nowrap pb-2.5 text-xs font-medium transition-colors border-b-2 ${
						activeKey === key
							? "border-foreground text-foreground"
							: "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
					}`}
				>
					{label}
				</button>
			))}
		</nav>
	);
}
