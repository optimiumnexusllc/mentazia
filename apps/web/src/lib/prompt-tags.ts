import { getEffectiveBrandedStatus } from "@workspace/lib/tag-utils";

export interface TaggablePrompt {
	tags: string[] | null;
	systemTags: string[] | null;
}

export function isBrandedPrompt(p: TaggablePrompt): boolean {
	return getEffectiveBrandedStatus(p.systemTags || [], p.tags || []).isBranded;
}

/** The automatic tags are stored as English identifiers; people read these names. */
const SYSTEM_TAG_LABELS: Record<string, string> = { branded: "Avec la marque", unbranded: "Sans la marque" };

export function tagLabel(tag: string): string {
	return SYSTEM_TAG_LABELS[tag] ?? tag;
}
