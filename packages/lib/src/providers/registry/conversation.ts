import { localeInstruction } from "../localization";
import type { ConversationInput, ConversationResult, ConversationTurn, ProviderOptions } from "../types";

export interface ChatMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

/** The persona note and, for a market, the neutral location note, as one system message. */
export function conversationSystem(input: ConversationInput, options?: ProviderOptions): string | undefined {
	const parts = [input.system?.trim(), options?.locale ? localeInstruction(options.locale) : undefined].filter(
		(part): part is string => Boolean(part),
	);
	return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/** Asks each turn in order, carrying the answers so far, the way a person continues a chat. */
export async function converseTurns(
	input: ConversationInput,
	options: ProviderOptions | undefined,
	ask: (messages: ChatMessage[]) => Promise<ConversationTurn>,
	modelVersion?: string,
): Promise<ConversationResult> {
	const system = conversationSystem(input, options);
	const start: ChatMessage[] = system ? [{ role: "system", content: system }] : [];
	const done = await input.turns.reduce<Promise<{ messages: ChatMessage[]; turns: ConversationTurn[] }>>(
		async (previous, question) => {
			const { messages, turns } = await previous;
			const asked: ChatMessage[] = [...messages, { role: "user", content: question }];
			const turn = await ask(asked);
			return { messages: [...asked, { role: "assistant", content: turn.text }], turns: [...turns, turn] };
		},
		Promise.resolve({ messages: start, turns: [] }),
	);
	return { turns: done.turns, modelVersion };
}

export function urlSources(sources: readonly { sourceType: string }[]): { url: string; title?: string }[] {
	return sources
		.filter((source): source is typeof source & { url: string; title?: string } => source.sourceType === "url")
		.map((source) => ({ url: source.url, ...(source.title ? { title: source.title } : {}) }));
}
