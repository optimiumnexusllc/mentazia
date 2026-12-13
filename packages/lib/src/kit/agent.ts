/**
 * Hands a page skeleton to the content agent (within the monthly allowance) and
 * turns its draft back into a kit page, with the FAQ and HowTo markup its text
 * supports.
 */

import { parseFaq } from "../content/markdown";
import type { SuggestionInput } from "../content/service";
import type { AssetDraft } from "./assets";
import type { KitPayloads } from "./contract";
import { buildFaqPage, buildHowTo, type JsonLd } from "./jsonld";
import { slugify } from "./pages";

type Agent = NonNullable<AssetDraft["agent"]>;

export function suggestionFor(
	asset: { id: string; title: string; target: string | null },
	agent: Agent | undefined,
	reason: string,
): SuggestionInput {
	return {
		key: `kit-${asset.id}`,
		kind: agent?.kind ?? "answer",
		title: asset.title,
		reason,
		questions: agent?.questions.length ? agent.questions : [asset.title],
		promptIds: agent?.promptIds ?? [],
		competitors: agent?.competitors ?? [],
		targetUrl: asset.target,
	};
}

const META_MAX = 320;

export function pageFromDraft(
	draft: { title: string; metaDescription: string; markdown: string },
	previous?: KitPayloads["page"],
): KitPayloads["page"] {
	const faq = parseFaq(draft.markdown);
	const howTo = buildHowTo(draft.title, draft.markdown);
	const jsonld: JsonLd[] = [...(faq.length ? [buildFaqPage(faq).json] : []), ...(howTo ? [howTo.json] : [])];
	return {
		title: draft.title,
		slug: previous?.slug ?? slugify(draft.title),
		markdown: draft.markdown,
		...(draft.metaDescription ? { metaDescription: draft.metaDescription.slice(0, META_MAX) } : {}),
		...(jsonld.length ? { jsonld } : {}),
		postType: previous?.postType ?? "page",
	};
}
