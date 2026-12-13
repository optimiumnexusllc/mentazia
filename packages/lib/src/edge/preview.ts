/** What applying a kit element through Mentazia Edge changes, in words, for the apply preview. */

import { tl } from "@workspace/i18n";
import type { ValidAsset } from "../apply/validate";
import type { EdgeFeatures } from "./interceptors";
import { pathOfUrl } from "./paths";

export interface EdgeChangeLine {
	readonly label: string;
	readonly before: string | null;
	readonly after: string | null;
}

const JSON_INDENT = 2;

/** The interceptor feature a kind needs. */
export const EDGE_FEATURE_OF: Readonly<Partial<Record<ValidAsset["kind"], keyof EdgeFeatures>>> = {
	jsonld: "jsonld",
	"local-business": "jsonld",
	faq: "faq",
	meta: "meta",
	"page-update": "meta",
	"llms-txt": "llms",
	"robots-rules": "robots",
	redirect: "redirect",
};

function pageLabel(url: string | null | undefined): string {
	return url ? pathOfUrl(url) : tl("toutes les pages", "every page");
}

type Describer<K extends ValidAsset["kind"]> = (asset: Extract<ValidAsset, { kind: K }>) => EdgeChangeLine[];

const DESCRIBERS: { readonly [K in ValidAsset["kind"]]?: Describer<K> } = {
	jsonld: (asset) => [
		{
			label: tl(
				`JSON-LD ajouté par l’intercepteur (${pageLabel(asset.payload.scope === "page" ? asset.payload.url : null)})`,
				`JSON-LD added by the interceptor (${pageLabel(asset.payload.scope === "page" ? asset.payload.url : null)})`,
			),
			before: null,
			after: JSON.stringify(asset.payload.json, null, JSON_INDENT),
		},
	],
	"local-business": (asset) => [
		{
			label: tl("JSON-LD de l’établissement (page d’accueil)", "Local business JSON-LD (home page)"),
			before: null,
			after: JSON.stringify(asset.payload.json, null, JSON_INDENT),
		},
	],
	faq: (asset) => [
		{
			label: tl(
				`FAQ visible ajoutée en fin de contenu, avec son balisage (${pageLabel(asset.payload.url ?? "/")})`,
				`Visible FAQ added after the content, with its markup (${pageLabel(asset.payload.url ?? "/")})`,
			),
			before: null,
			after: asset.payload.items.map((item) => `${item.question}\n${item.answer}`).join("\n\n"),
		},
	],
	meta: (asset) => [
		...(asset.payload.title ? [{ label: tl("Titre", "Title"), before: null, after: asset.payload.title }] : []),
		...(asset.payload.description
			? [{ label: tl("Description", "Description"), before: null, after: asset.payload.description }]
			: []),
	],
	"page-update": (asset) => [
		...(asset.payload.title ? [{ label: tl("Titre", "Title"), before: null, after: asset.payload.title }] : []),
		...(asset.payload.metaDescription
			? [{ label: tl("Description", "Description"), before: null, after: asset.payload.metaDescription }]
			: []),
	],
	"llms-txt": (asset) => [{ label: "/llms.txt", before: null, after: asset.payload.content }],
	"robots-rules": (asset) => [
		{
			label: tl(
				"robots.txt : règles ajoutées pour les robots qu’il ne nomme pas déjà",
				"robots.txt: rules added for crawlers it does not already name",
			),
			before: null,
			after: [
				...asset.payload.allow.map((agent) => `User-agent: ${agent}\nAllow: /`),
				...asset.payload.disallow.map((agent) => `User-agent: ${agent}\nDisallow: /`),
			].join("\n\n"),
		},
	],
	redirect: (asset) => [
		{
			label: tl("Redirection", "Redirect"),
			before: asset.payload.from,
			after: `${asset.payload.to} (${asset.payload.status})`,
		},
	],
};

export function edgeChangeLines(asset: ValidAsset): EdgeChangeLine[] {
	// Each describer reads only its own kind; the Record keeps them paired.
	const describe = DESCRIBERS[asset.kind] as Describer<ValidAsset["kind"]> | undefined;
	return describe ? describe(asset as never) : [];
}
