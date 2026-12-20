/**
 * Bounds on what an authenticated write may store. Without them only the
 * proxy's body limit stops a member from saving megabytes that every page and
 * model prompt then reads back.
 */
import {
	MAX_DOMAIN_CHARS,
	MAX_LIST_ITEMS,
	MAX_NAME_CHARS,
	MAX_PROMPT_CHARS,
	MAX_TAG_CHARS,
	MAX_TAGS_PER_PROMPT,
	MAX_URL_CHARS,
} from "@workspace/lib/constants";
import { z } from "zod";

export const nameText = () => z.string().max(MAX_NAME_CHARS, `Names are limited to ${MAX_NAME_CHARS} characters`);
export const urlText = () => z.string().max(MAX_URL_CHARS, `Addresses are limited to ${MAX_URL_CHARS} characters`);
export const domainText = () =>
	z.string().max(MAX_DOMAIN_CHARS, `Domains are limited to ${MAX_DOMAIN_CHARS} characters`);
export const boundedList = <T extends z.ZodTypeAny>(item: T) =>
	z.array(item).max(MAX_LIST_ITEMS, `Lists are limited to ${MAX_LIST_ITEMS} entries`);

/** A tracked prompt, as a person would type it. */
export const promptText = () =>
	z
		.string()
		.trim()
		.min(1, "value must be a non-empty string")
		.max(MAX_PROMPT_CHARS, `A prompt is limited to ${MAX_PROMPT_CHARS} characters`);

export const promptTags = () =>
	z
		.array(z.string().max(MAX_TAG_CHARS, `Tags are limited to ${MAX_TAG_CHARS} characters`))
		.max(MAX_TAGS_PER_PROMPT, `A prompt may have at most ${MAX_TAGS_PER_PROMPT} tags`);

/** Kit pages are whole articles; anything past this is not one. */
export const MAX_KIT_PAYLOAD_CHARS = 256_000;
