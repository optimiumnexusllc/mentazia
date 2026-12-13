import { tl } from "@workspace/i18n";
import type { getKitFn } from "@/server/kit-fn";

export type KitView = Awaited<ReturnType<typeof getKitFn>>;
export type ReadyKit = Extract<KitView, { ready: true }>;
export type KitItem = ReadyKit["items"][number];
export type KitAsset = ReadyKit["assets"][number];

type Payload = Record<string, unknown>;

function parse(asset: KitAsset): Payload {
	return JSON.parse(asset.payload) as Payload;
}

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

const INDENT = 2;
const json = (value: unknown) => JSON.stringify(value, null, INDENT);

/** A JSON-LD block as it goes in the page; `<` escaped so no value can close the script element. */
function scriptOf(value: unknown): string {
	return `<script type="application/ld+json">\n${json(value).split("<").join("\\u003c")}\n</script>`;
}

/** What "Copy" puts on the clipboard and what the editor edits, by kind. */
const TEXT_OF: Record<string, (payload: Payload) => string> = {
	file: (payload) => text(payload.content),
	"llms-txt": (payload) => text(payload.content),
	page: (payload) => text(payload.markdown),
	"page-update": (payload) => [text(payload.notes), text(payload.appendMarkdown)].filter(Boolean).join("\n\n"),
	jsonld: (payload) => scriptOf(payload.json),
	"local-business": (payload) => scriptOf(payload.json),
	faq: (payload) =>
		(Array.isArray(payload.items) ? (payload.items as { question: string; answer: string }[]) : [])
			.map((item) => `### ${item.question}\n\n${item.answer}`)
			.join("\n\n"),
	meta: (payload) => [text(payload.title), text(payload.description)].filter(Boolean).join("\n"),
	"robots-rules": (payload) =>
		(Array.isArray(payload.allow) ? (payload.allow as string[]) : [])
			.map((agent) => `User-agent: ${agent}\nAllow: /`)
			.join("\n\n"),
};

export function assetText(asset: KitAsset): string {
	const payload = parse(asset);
	return (TEXT_OF[asset.kind] ?? json)(payload);
}

const EXTENSIONS: Record<string, string> = {
	page: "md",
	"page-update": "md",
	faq: "md",
	jsonld: "html",
	"local-business": "html",
	"llms-txt": "txt",
	"robots-rules": "txt",
	meta: "txt",
};

const COMBINING_START = 0x0300;
const COMBINING_END = 0x036f;

export function assetFileName(asset: KitAsset): string {
	const payload = parse(asset);
	if (asset.kind === "file") return text(payload.filename) || "kit.txt";
	if (asset.kind === "llms-txt") return "llms.txt";
	const slug = asset.title
		.normalize("NFD")
		.toLowerCase()
		.split("")
		.filter((char) => {
			const code = char.codePointAt(0) ?? 0;
			return code < COMBINING_START || code > COMBINING_END;
		})
		.map((char) => ("abcdefghijklmnopqrstuvwxyz0123456789".includes(char) ? char : "-"))
		.join("")
		.split("-")
		.filter(Boolean)
		.join("-");
	return `${slug || "asset"}.${EXTENSIONS[asset.kind] ?? "json"}`;
}

/** Kinds edited as plain text: the rest are edited as the contract's JSON. */
const TEXT_FIELDS: Record<string, string> = { file: "content", "llms-txt": "content", page: "markdown" };

export function editableText(asset: KitAsset): { field: string | null; value: string } {
	const payload = parse(asset);
	const field = TEXT_FIELDS[asset.kind] ?? null;
	return field ? { field, value: text(payload[field]) } : { field: null, value: json(payload) };
}

export function editedPayload(asset: KitAsset, field: string | null, value: string): Payload {
	if (field) return { ...parse(asset), [field]: value };
	return JSON.parse(value) as Payload;
}

export function kindLabel(kind: string): string {
	const labels: Record<string, () => string> = {
		jsonld: () => tl("Données structurées", "Structured Data"),
		"local-business": () => tl("Données structurées locales", "Local Structured Data"),
		faq: () => tl("Bloc FAQ", "FAQ Block"),
		page: () => tl("Nouvelle page", "New Page"),
		"page-update": () => tl("Mise à jour de page", "Page Update"),
		meta: () => tl("Titre et description", "Title and Description"),
		"llms-txt": () => "llms.txt",
		"robots-rules": () => "robots.txt",
		redirect: () => tl("Redirection", "Redirect"),
		"product-feed": () => tl("Flux produits", "Product Feed"),
		file: () => tl("Document", "Document"),
	};
	return labels[kind]?.() ?? kind;
}

export function horizonLabel(horizon: number): string {
	return tl(`Sous ${horizon} jours`, `Within ${horizon} Days`);
}
