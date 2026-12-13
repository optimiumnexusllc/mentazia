import { afterEach, describe, expect, it, vi } from "vitest";

const olostepClient = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("olostep", () => ({
	default: class {
		batches = { create: olostepClient.create };
		retrieve = vi.fn().mockResolvedValue({ json_content: { answer: "Oui.", sources: [] } });
	},
}));

import { olostep } from "./olostep";

function batchReturning() {
	olostepClient.create.mockResolvedValue({
		waitTillDone: vi.fn().mockResolvedValue(undefined),
		items: async function* () {
			yield { retrieve_id: "r1" };
		},
	});
}

afterEach(() => {
	vi.clearAllMocks();
});

describe("olostep localization", () => {
	it("runs the batch from the market's country and asks Google in its language", async () => {
		batchReturning();

		const result = await olostep.run("google-ai-mode", "meilleure banque", {
			webSearch: true,
			locale: { country: "CM", language: "fr" },
		});

		const [[item], options] = olostepClient.create.mock.calls[0];
		expect(options).toMatchObject({ country: "CM" });
		expect(new URL(item.url).searchParams.get("gl")).toBe("cm");
		expect(new URL(item.url).searchParams.get("hl")).toBe("fr");
		expect(result.localization?.method).toBe("native");
	});

	it("sends no country without a market", async () => {
		batchReturning();

		const result = await olostep.run("chatgpt", "best bank", { webSearch: true });

		expect(olostepClient.create.mock.calls[0][1]).not.toHaveProperty("country");
		expect(result.localization).toBeUndefined();
	});
});
